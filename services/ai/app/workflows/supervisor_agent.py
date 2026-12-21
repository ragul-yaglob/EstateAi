import re
from typing import Any, TypedDict
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from app.services.agent_safety import (
    MAX_EMAIL_TEXT_CHARS,
    MAX_INPUT_TEXT_CHARS,
    build_bounded_prompt,
    detect_prompt_injection,
    redact_pii_python,
    try_ollama_structured_json,
    wrap_untrusted_text,
)
from app.services.ollama_client import OllamaClient
from app.workflows.multi_agent_schemas import (
    AppointmentPlanResult,
    FollowUpPlanResult,
    LeadQualificationResult,
    PropertyRecommendationResult,
    SupervisorTurnResponse,
    ToolCallProposal,
)
from app.workflows.subgraphs import (
    build_appointment_subgraph,
    build_follow_up_subgraph,
    build_qualification_subgraph,
    build_recommendation_subgraph,
)

_qualify_graph = build_qualification_subgraph()
_recommend_graph = build_recommendation_subgraph()
_follow_up_graph = build_follow_up_subgraph()
_appointment_graph = build_appointment_subgraph()


class _SupervisorLlmDraft(BaseModel):
    reply_text: str = Field(..., min_length=1, max_length=1500)
    referenced_property_ids: list[str] = Field(default_factory=list)


class SupervisorState(TypedDict):
    company_id: str
    company_name: str
    actor_user_id: str
    actor_role: str
    idempotency_key: str
    channel: str
    thread_id: str
    message_text: str
    active_language: str
    allow_ollama: bool
    model_name: str | None
    lead: dict[str, Any]
    customer_claimed: dict[str, Any]
    recent_turns: list[dict[str, Any]]
    available_properties: list[dict[str, Any]]
    knowledge_snippets: list[dict[str, Any]]
    available_visit_slots: list[str]
    prompt_injection_detected: bool
    injection_hits: list[str]
    routed_agents: list[str]
    qualification: dict[str, Any]
    recommendations: dict[str, Any]
    follow_up_plan: dict[str, Any]
    appointment_plan: dict[str, Any]
    escalate_to_human: bool
    handover_reason: str | None
    response: dict[str, Any]


def _sanitize_and_guard_node(state: SupervisorState) -> SupervisorState:
    max_len = MAX_EMAIL_TEXT_CHARS if state["channel"] == "EMAIL" else MAX_INPUT_TEXT_CHARS
    raw_text = (state.get("message_text") or "")[:max_len]
    injected, hits = detect_prompt_injection(raw_text)

    # Also scan retrieved knowledge snippets cleanly as untrusted external content
    for snip in state.get("knowledge_snippets", [])[:3]:
        s_inj, s_hits = detect_prompt_injection(str(snip.get("chunk_text", "")))
        if s_inj:
            injected = True
            hits.extend(s_hits)

    # Only keep AVAILABLE properties belonging to the exact tenant
    company_id = state["company_id"]
    grounded_props = [
        p
        for p in state.get("available_properties", [])
        if p.get("status") == "AVAILABLE" and p.get("company_id") in (None, company_id)
    ]

    return {
        **state,
        "message_text": raw_text,
        "available_properties": grounded_props,
        "prompt_injection_detected": injected,
        "injection_hits": hits[:5],
        "routed_agents": ["CUSTOMER_CONVERSATION"],
        "escalate_to_human": injected,
        "handover_reason": (
            "Suspicious instruction-override pattern detected in untrusted input; advisor review required."
            if injected
            else None
        ),
    }


def _qualify_node(state: SupervisorState) -> SupervisorState:
    lead = state["lead"]
    verified_crm = {
        k: lead.get(k)
        for k in (
            "budget_min",
            "budget_max",
            "preferred_location",
            "preferred_property_type",
            "preferred_bhk",
            "intent",
            "purchase_timeline",
            "status",
        )
        if lead.get(k) is not None
    }
    q_out = _qualify_graph.invoke(
        {
            "company_id": state["company_id"],
            "message_text": state["message_text"],
            "active_language": state["active_language"],
            "verified_crm": verified_crm,
            "customer_claimed": state.get("customer_claimed", {}),
            "available_properties": state["available_properties"],
            "result": {},
            "escalate_to_human": False,
            "handover_reason": None,
        }
    )
    escalate = state["prompt_injection_detected"] or bool(q_out["escalate_to_human"])
    reason = state["handover_reason"] or q_out.get("handover_reason")
    return {
        **state,
        "active_language": q_out["result"].get("active_language", state["active_language"]),
        "qualification": q_out["result"],
        "routed_agents": [*state["routed_agents"], "LEAD_QUALIFICATION"],
        "escalate_to_human": escalate,
        "handover_reason": reason,
    }


def _route_after_qualification(state: SupervisorState) -> str:
    if state.get("escalate_to_human"):
        return "follow_up"
    return "recommend"


def _recommend_node(state: SupervisorState) -> SupervisorState:
    q = state["qualification"]
    merged_lead = {**state["lead"], **q.get("customer_claimed", {})}
    r_out = _recommend_graph.invoke(
        {
            "company_id": state["company_id"],
            "merged_lead": merged_lead,
            "extracted_updates": q.get("extracted_updates", {}),
            "available_properties": state["available_properties"],
            "result": {},
        }
    )
    return {
        **state,
        "recommendations": r_out["result"],
        "routed_agents": [*state["routed_agents"], "PROPERTY_RECOMMENDATION"],
    }


def _appointment_node(state: SupervisorState) -> SupervisorState:
    recs = state.get("recommendations", {}).get("recommendations", [])
    top_prop_id = recs[0]["property_id"] if recs else None
    a_out = _appointment_graph.invoke(
        {
            "company_id": state["company_id"],
            "message_text": state["message_text"],
            "active_language": state["active_language"],
            "available_visit_slots": state.get("available_visit_slots", []),
            "recommended_property_id": top_prop_id,
            "result": {},
        }
    )
    routed = list(state["routed_agents"])
    if a_out["result"].get("site_visit_requested"):
        routed.append("APPOINTMENT")
    return {
        **state,
        "appointment_plan": a_out["result"],
        "routed_agents": routed,
    }


def _follow_up_node(state: SupervisorState) -> SupervisorState:
    recs = state.get("recommendations", {}).get("recommendations", [])
    appt = state.get("appointment_plan", {})
    f_out = _follow_up_graph.invoke(
        {
            "company_id": state["company_id"],
            "lead": state["lead"],
            "escalate_to_human": bool(state.get("escalate_to_human")),
            "site_visit_requested": bool(appt.get("site_visit_requested")),
            "matched_count": len(recs),
            "result": {},
        }
    )
    return {
        **state,
        "follow_up_plan": f_out["result"],
        "routed_agents": [*state["routed_agents"], "FOLLOW_UP"],
    }


def _deterministic_reply(state: SupervisorState) -> str:
    lang = state["active_language"]
    name = state["lead"].get("full_name") or "there"
    company_name = state["company_name"]
    qual = state["qualification"]
    recs = state.get("recommendations", {}).get("recommendations", [])
    appt = state.get("appointment_plan", {})

    if state.get("escalate_to_human"):
        if lang == "ta":
            return f"நன்றி {name}. {company_name} ஆலோசகர் உங்களை நேரடியாகத் தொடர்பு கொண்டு உதவுவார்."
        return f"Thank you, {name}. I am connecting you with a property advisor from {company_name} to assist directly."

    parts: list[str] = []
    if recs:
        prop_lines = [
            f"{p['title']} ({p['location']}, {p['property_type']}"
            + (f", {p['bhk']} BHK" if p.get("bhk") else "")
            + (f", INR {int(p['price']):,}" if p.get("price") else "")
            + ")"
            for p in recs[:3]
        ]
        if lang == "ta":
            parts.append(f"உங்கள் தேவைகளுக்குப் பொருந்தும் கிடைக்கக்கூடிய சொத்துக்கள்: {'; '.join(prop_lines)}.")
        else:
            parts.append(f"Here are verified available properties matching your preferences: {'; '.join(prop_lines)}.")

    if appt.get("site_visit_requested"):
        slots = appt.get("suggested_slots", [])
        if slots:
            parts.append(
                f"Suggested site-visit slots pending advisor confirmation: {', '.join(slots)}."
                if lang == "en"
                else f"பார்வைக்கான பரிந்துரைக்கப்பட்ட நேரங்கள் (ஆலோசகர் உறுதிப்படுத்தலுக்குப் பிறகு): {', '.join(slots)}."
            )
        else:
            parts.append(
                "I have noted your site-visit request and queued it for advisor confirmation."
                if lang == "en"
                else "உங்கள் நேரில் பார்க்கும் கோரிக்கை பதிவு செய்யப்பட்டது; ஆலோசகர் உறுதிப்படுத்துவார்."
            )

    if qual.get("follow_up_question") and (not recs or qual.get("missing_fields")):
        parts.append(str(qual["follow_up_question"]))

    if not parts:
        parts.append(
            f"Thank you for reaching out to {company_name}. How may we help you find the right property?"
            if lang == "en"
            else f"{company_name}-க்கு தொடர்பு கொண்டதற்கு நன்றி. உங்களுக்கு எந்த வகையான சொத்து தேவை?"
        )

    return " ".join(parts)


async def _synthesize_response_node(
    state: SupervisorState,
    ollama_client: OllamaClient | None = None,
) -> SupervisorState:
    qual = LeadQualificationResult.model_validate(state["qualification"])
    recs = PropertyRecommendationResult.model_validate(
        state.get("recommendations") or {"recommendations": []}
    )
    fup = FollowUpPlanResult.model_validate(state["follow_up_plan"])
    appt = AppointmentPlanResult.model_validate(
        state.get("appointment_plan") or {"site_visit_requested": False}
    )

    grounded_ids = {r.property_id for r in recs.recommendations}
    execution_mode = "DETERMINISTIC_FALLBACK"
    model_used: str | None = None
    reply_text = _deterministic_reply(state)

    # Skip Ollama cleanly when prompt injection was detected or escalation requires fixed response
    if state.get("allow_ollama", True) and not state.get("prompt_injection_detected") and not state.get("escalate_to_human"):
        prop_summary = "\n".join(
            f"- id={p.property_id} | {p.title} | {p.location} | {p.property_type} | bhk={p.bhk} | price={p.price} | status={p.status}"
            for p in recs.recommendations
        ) or "None"
        kb_block = "\n".join(
            wrap_untrusted_text(f"kb_{i}", str(k.get("chunk_text", "")), 450)
            for i, k in enumerate(state.get("knowledge_snippets", [])[:3])
        )
        prompt = build_bounded_prompt(
            (
                "You are an EstateAI enterprise real-estate assistant. Respond strictly in JSON matching "
                '{"reply_text": string, "referenced_property_ids": string[]}. '
                "NEVER invent property IDs, prices, locations, or availability not listed below. "
                f"Respond concisely in language={state['active_language']}."
            ),
            [
                f"Company: {state['company_name']}\nChannel: {state['channel']}",
                wrap_untrusted_text("customer_message", state["message_text"]),
                f"Grounded AVAILABLE properties:\n{prop_summary}",
                f"Knowledge snippets:\n{kb_block}" if kb_block else "",
                f"Suggested next question: {qual.follow_up_question}",
            ],
        )
        llm_out, llm_meta = await try_ollama_structured_json(
            prompt=prompt,
            response_model=_SupervisorLlmDraft,
            allow_ollama=state.get("allow_ollama", True),
            model_name=state.get("model_name"),
            ollama_client=ollama_client,
        )
        if llm_out is not None:
            # Grounding safeguard: reject LLM draft if it cites an unverified/non-existent property ID
            ungrounded = [pid for pid in llm_out.referenced_property_ids if pid not in grounded_ids]
            if not ungrounded:
                reply_text = llm_out.reply_text
                execution_mode = llm_meta["execution_mode"]
                model_used = llm_meta["model_used"]

    reply_text = redact_pii_python(reply_text)

    # Build strict allowlisted ToolCallProposal[] (executed & validated later ONLY by Next.js)
    proposals: list[ToolCallProposal] = []
    if qual.extracted_updates:
        proposals.append(
            ToolCallProposal(
                tool_name="update_lead_requirements",
                arguments={"lead_id": state["lead"]["id"], "updates": qual.extracted_updates},
                requires_approval=False,
                reason="Persist extracted structured lead preferences.",
            )
        )
    for rec in recs.recommendations:
        proposals.append(
            ToolCallProposal(
                tool_name="link_property_interest",
                arguments={"lead_id": state["lead"]["id"], "property_id": rec.property_id},
                requires_approval=False,
                reason="Link verified AVAILABLE property match to CRM lead.",
            )
        )
    if appt.site_visit_requested:
        proposals.append(
            ToolCallProposal(
                tool_name="propose_site_visit",
                arguments={
                    "lead_id": state["lead"]["id"],
                    "property_id": appt.recommended_property_id,
                    "suggested_slots": appt.suggested_slots,
                    "follow_up_type": "SITE_VISIT",
                },
                requires_approval=True,
                reason="Queue human-approved SITE_VISIT follow-up (no auto-booking in Stage 8).",
            )
        )
    if state.get("escalate_to_human"):
        proposals.append(
            ToolCallProposal(
                tool_name="escalate_to_human",
                arguments={"lead_id": state["lead"]["id"], "reason": state.get("handover_reason")},
                requires_approval=False,
                reason="Human advisor handover required.",
            )
        )
    else:
        proposals.append(
            ToolCallProposal(
                tool_name="create_follow_up_suggestion",
                arguments={
                    "lead_id": state["lead"]["id"],
                    "channel": fup.recommended_channel,
                    "delay_hours": fup.recommended_delay_hours,
                    "priority": fup.priority,
                    "reason": fup.reason,
                },
                requires_approval=True,
                reason="Recommended next follow-up step.",
            )
        )

    requires_approval = state["channel"] == "EMAIL" or appt.site_visit_requested or not state.get("escalate_to_human")
    if not fup.blocked_by_opt_out and not state.get("escalate_to_human"):
        proposals.append(
            ToolCallProposal(
                tool_name="send_channel_reply_draft",
                arguments={
                    "lead_id": state["lead"]["id"],
                    "channel": state["channel"],
                    "reply_text": reply_text,
                },
                requires_approval=True if state["channel"] == "EMAIL" else False,
                reason="Channel reply routed via existing Stage 4/5/6 service compliance layer.",
            )
        )

    resp = SupervisorTurnResponse(
        company_id=state["company_id"],
        idempotency_key=state["idempotency_key"],
        active_language=state["active_language"],  # type: ignore[arg-type]
        routed_agents=state["routed_agents"],
        reply_text=reply_text,
        requires_human_approval=requires_approval,
        escalate_to_human=bool(state.get("escalate_to_human")),
        handover_reason=state.get("handover_reason"),
        prompt_injection_detected=bool(state.get("prompt_injection_detected")),
        execution_mode=execution_mode,  # type: ignore[arg-type]
        model_used=model_used,
        qualification=qual,
        recommendations=recs,
        follow_up_plan=fup,
        appointment_plan=appt,
        tool_proposals=proposals,
    )
    return {**state, "response": resp.model_dump()}


def build_supervisor_agent_graph(ollama_client: OllamaClient | None = None):
    """Builds the Stage 8 Customer Conversation Supervisor LangGraph orchestrator."""
    graph = StateGraph(SupervisorState)

    async def synth_wrapper(st: SupervisorState) -> SupervisorState:
        return await _synthesize_response_node(st, ollama_client=ollama_client)

    graph.add_node("sanitize_and_guard", _sanitize_and_guard_node)
    graph.add_node("qualify", _qualify_node)
    graph.add_node("recommend", _recommend_node)
    graph.add_node("appointment", _appointment_node)
    graph.add_node("follow_up", _follow_up_node)
    graph.add_node("synthesize", synth_wrapper)

    graph.add_edge(START, "sanitize_and_guard")
    graph.add_edge("sanitize_and_guard", "qualify")
    graph.add_conditional_edges(
        "qualify",
        _route_after_qualification,
        {"recommend": "recommend", "follow_up": "follow_up"},
    )
    graph.add_edge("recommend", "appointment")
    graph.add_edge("appointment", "follow_up")
    graph.add_edge("follow_up", "synthesize")
    graph.add_edge("synthesize", END)
    return graph.compile()
