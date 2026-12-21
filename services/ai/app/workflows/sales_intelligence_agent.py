from typing import Any, TypedDict
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from app.services.agent_safety import (
    build_bounded_prompt,
    redact_pii_python,
    try_ollama_structured_json,
    wrap_untrusted_text,
)
from app.services.ollama_client import OllamaClient
from app.workflows.multi_agent_schemas import GroundedPropertyMatch, SalesIntelligenceResponse
from app.workflows.property_extractor import match_available_properties


class _SalesIntelLlmSummary(BaseModel):
    summary: str = Field(..., min_length=1, max_length=1000)
    next_best_actions: list[str] = Field(default_factory=list, max_length=5)


class SalesIntelState(TypedDict):
    company_id: str
    actor_user_id: str
    actor_role: str
    idempotency_key: str
    allow_ollama: bool
    model_name: str | None
    lead: dict[str, Any]
    recent_activities: list[dict[str, Any]]
    recent_communications: list[dict[str, Any]]
    available_properties: list[dict[str, Any]]
    result: dict[str, Any]


def _enforce_scope_and_extract_node(state: SalesIntelState) -> SalesIntelState:
    lead = state["lead"]
    if state["actor_role"] == "SALES_REP" and lead.get("assigned_to_user_id") != state["actor_user_id"]:
        raise PermissionError("SALES_REP cannot access sales intelligence for an unassigned lead.")
    return state


async def _analyze_lead_intelligence_node(
    state: SalesIntelState,
    ollama_client: OllamaClient | None = None,
) -> SalesIntelState:
    lead = state["lead"]
    company_id = state["company_id"]
    avail = [
        p
        for p in state.get("available_properties", [])
        if p.get("status") == "AVAILABLE" and p.get("company_id") in (None, company_id)
    ]
    matched = match_available_properties(lead, {}, avail, limit=3)
    rec_models = [
        GroundedPropertyMatch(
            property_id=str(p["id"]),
            title=str(p["title"]),
            location=str(p["location"]),
            property_type=str(p["property_type"]),
            bhk=p.get("bhk"),
            price=float(p["price"]) if p.get("price") is not None else None,
            status="AVAILABLE",
            match_score=80,
            match_reasons=["Verified AVAILABLE tenant inventory match"],
        )
        for p in matched
    ]

    gaps: list[str] = []
    if lead.get("budget_max") is None and lead.get("budget_min") is None:
        gaps.append("Missing budget ceiling")
    if not lead.get("preferred_location"):
        gaps.append("Missing preferred location")
    if not lead.get("preferred_bhk") and not lead.get("preferred_property_type"):
        gaps.append("Missing property type / BHK preference")
    if not lead.get("purchase_timeline"):
        gaps.append("Missing purchase timeline")

    # Scan authorized communications for objection keywords cleanly
    objection_keywords = {
        "price_concern": ("expensive", "high price", "budget stretch", "too costly", "discount"),
        "location_concern": ("far", "commute", "traffic", "other area"),
        "timing_delay": ("next year", "later", "wait", "postpone", "not ready"),
        "financing": ("loan", "emi", "down payment", "interest"),
    }
    objections: list[str] = []
    combined_comms = " ".join(str(c.get("body") or c.get("summary") or "") for c in state.get("recent_communications", [])).lower()
    for label, kws in objection_keywords.items():
        if any(k in combined_comms for k in kws):
            objections.append(label)

    citations = [
        f"lead:{lead['id']}",
        *[f"property:{p.property_id}" for p in rec_models],
        *[f"activity:{a.get('id')}" for a in state.get("recent_activities", [])[:5] if a.get("id")],
    ]

    det_summary = (
        f"Lead {lead.get('full_name', 'Customer')} ({lead.get('status', 'NEW')}, intent {lead.get('intent', 'BUY')}) "
        f"has {len(matched)} matching AVAILABLE properties, {len(gaps)} qualification gaps, "
        f"and {len(state.get('recent_communications', []))} recent logged communications."
    )
    det_actions: list[str] = []
    if gaps:
        det_actions.append(f"Clarify missing criteria: {', '.join(gaps[:2])}.")
    if rec_models:
        det_actions.append(f"Share verified property match '{rec_models[0].title}' via consented channel.")
    if lead.get("status") in {"INTERESTED", "QUALIFIED"}:
        det_actions.append("Propose site visit follow-up aligned with customer schedule.")
    if not det_actions:
        det_actions.append("Schedule introductory qualification check-in.")

    exec_mode = "DETERMINISTIC_FALLBACK"
    model_used: str | None = None
    summary = det_summary
    actions = det_actions

    if state.get("allow_ollama", True):
        prompt = build_bounded_prompt(
            (
                "You are an EstateAI sales intelligence copilot. Return strict JSON "
                '{"summary": string, "next_best_actions": string[]}. '
                "Use ONLY provided lead facts, activities, and property titles. Never invent revenue or metrics."
            ),
            [
                f"Lead Status={lead.get('status')}, Gaps={gaps}, Objections={objections}, Matches={[p.title for p in rec_models]}",
                wrap_untrusted_text("recent_comms", combined_comms, 1200),
            ],
        )
        llm_res, llm_meta = await try_ollama_structured_json(
            prompt=prompt,
            response_model=_SalesIntelLlmSummary,
            allow_ollama=True,
            model_name=state.get("model_name"),
            ollama_client=ollama_client,
        )
        if llm_res is not None:
            summary = llm_res.summary
            if llm_res.next_best_actions:
                actions = llm_res.next_best_actions
            exec_mode = llm_meta["execution_mode"]
            model_used = llm_meta["model_used"]

    res = SalesIntelligenceResponse(
        company_id=company_id,
        lead_id=str(lead["id"]),
        idempotency_key=state["idempotency_key"],
        execution_mode=exec_mode,  # type: ignore[arg-type]
        model_used=model_used,
        summary=redact_pii_python(summary),
        qualification_gaps=gaps,
        objections_detected=objections,
        recommended_properties=rec_models,
        next_best_actions=[redact_pii_python(a, 300) for a in actions[:5]],
        citations=citations,
    )
    return {**state, "result": res.model_dump()}


def build_sales_intelligence_graph(ollama_client: OllamaClient | None = None):
    graph = StateGraph(SalesIntelState)

    async def analyze_wrapper(st: SalesIntelState) -> SalesIntelState:
        return await _analyze_lead_intelligence_node(st, ollama_client=ollama_client)

    graph.add_node("enforce_scope", _enforce_scope_and_extract_node)
    graph.add_node("analyze", analyze_wrapper)
    graph.add_edge(START, "enforce_scope")
    graph.add_edge("enforce_scope", "analyze")
    graph.add_edge("analyze", END)
    return graph.compile()
