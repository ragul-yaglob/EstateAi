import re
from typing import Any, TypedDict
from langgraph.graph import END, START, StateGraph
from app.workflows.multi_agent_schemas import (
    AppointmentPlanResult,
    FollowUpPlanResult,
    GroundedPropertyMatch,
    LeadQualificationResult,
    PropertyRecommendationResult,
)
from app.workflows.property_extractor import (
    detect_voice_language_switch,
    extract_lead_requirements,
    match_available_properties,
)

# ---------- 1. Lead Qualification Subgraph ----------


class QualificationSubState(TypedDict):
    company_id: str
    message_text: str
    active_language: str
    verified_crm: dict[str, Any]
    customer_claimed: dict[str, Any]
    available_properties: list[dict[str, Any]]
    result: dict[str, Any]
    escalate_to_human: bool
    handover_reason: str | None


def _run_qualification_node(state: QualificationSubState) -> QualificationSubState:
    text = state.get("message_text", "")
    lang = detect_voice_language_switch(text, state.get("active_language", "en"))
    baseline = {**state.get("verified_crm", {}), **state.get("customer_claimed", {})}
    updates, escalate, handover_reason = extract_lead_requirements(
        text,
        baseline,
        state.get("available_properties", []),
    )

    next_claimed = {**state.get("customer_claimed", {})}
    field_conf: dict[str, float] = {}
    for key in (
        "budget_min",
        "budget_max",
        "preferred_location",
        "preferred_property_type",
        "preferred_bhk",
        "intent",
        "purchase_timeline",
    ):
        if key in updates and updates[key] is not None:
            next_claimed[key] = updates[key]
            field_conf[key] = 0.85
        elif state.get("verified_crm", {}).get(key) is not None:
            field_conf[key] = 1.0
        elif next_claimed.get(key) is not None:
            field_conf[key] = 0.75

    merged = {**state.get("verified_crm", {}), **next_claimed}
    missing: list[str] = []
    if merged.get("budget_max") is None and merged.get("budget_min") is None:
        missing.append("budget")
    if not merged.get("preferred_location"):
        missing.append("location")
    if not merged.get("preferred_bhk") and not merged.get("preferred_property_type"):
        missing.append("property_type_or_bhk")
    if not merged.get("purchase_timeline"):
        missing.append("purchase_timeline")

    overall_conf = round(sum(field_conf.values()) / max(len(field_conf), 4), 2) if field_conf else 0.0
    if lang == "ta":
        q = (
            f"உங்கள் {', '.join(missing[:2])} விவரங்களை பகிர முடியுமா?"
            if missing
            else "உங்கள் தேவைகள் முழுமையாகப் பதிவு செய்யப்பட்டுள்ளன."
        )
    else:
        q = (
            f"Could you share your preferred {', '.join(missing[:2])}?"
            if missing
            else "Your property requirements are fully captured."
        )

    parsed = LeadQualificationResult(
        verified_crm=state.get("verified_crm", {}),
        customer_claimed=next_claimed,
        extracted_updates=updates,
        field_confidences=field_conf,
        overall_confidence=min(1.0, overall_conf),
        missing_fields=missing,
        active_language=lang,  # type: ignore[arg-type]
        follow_up_question=q,
    )
    return {
        **state,
        "result": parsed.model_dump(),
        "escalate_to_human": escalate,
        "handover_reason": handover_reason,
    }


def build_qualification_subgraph():
    graph = StateGraph(QualificationSubState)
    graph.add_node("qualify", _run_qualification_node)
    graph.add_edge(START, "qualify")
    graph.add_edge("qualify", END)
    return graph.compile()


# ---------- 2. Property Recommendation Subgraph ----------


class RecommendationSubState(TypedDict):
    company_id: str
    merged_lead: dict[str, Any]
    extracted_updates: dict[str, Any]
    available_properties: list[dict[str, Any]]
    result: dict[str, Any]


def _run_recommendation_node(state: RecommendationSubState) -> RecommendationSubState:
    company_id = state["company_id"]
    # Strict tenant & AVAILABLE inventory filtering before scoring
    scoped_avail = [
        p
        for p in state.get("available_properties", [])
        if p.get("status") == "AVAILABLE"
        and (p.get("company_id") in (None, company_id))
    ]
    matched = match_available_properties(
        state.get("merged_lead", {}),
        state.get("extracted_updates", {}),
        scoped_avail,
        limit=3,
    )

    lead = {**state.get("merged_lead", {}), **state.get("extracted_updates", {})}
    cards: list[GroundedPropertyMatch] = []
    for prop in matched:
        reasons: list[str] = []
        score = 0
        if lead.get("preferred_property_type") and prop.get("property_type") == lead.get("preferred_property_type"):
            score += 30
            reasons.append(f"Matches property type ({prop.get('property_type')})")
        if lead.get("preferred_bhk") and prop.get("bhk") == lead.get("preferred_bhk"):
            score += 30
            reasons.append(f"Exact {prop.get('bhk')} BHK layout")
        pref_loc = str(lead.get("preferred_location") or "").lower()
        prop_loc = str(prop.get("location") or "").lower()
        if pref_loc and (pref_loc in prop_loc or any(tok in prop_loc for tok in pref_loc.split() if len(tok) > 2)):
            score += 25
            reasons.append(f"Located in preferred area ({prop.get('location')})")
        if lead.get("budget_max") is not None and prop.get("price") is not None:
            if float(prop["price"]) <= float(lead["budget_max"]) * 1.1:
                score += 15
                reasons.append("Within target budget envelope")
        for hl in (prop.get("highlights") or []):
            if isinstance(hl, str) and hl and hl not in reasons:
                reasons.append(hl)
        if prop.get("hybrid_score") is not None:
            score = max(score, min(100, int(round(float(prop["hybrid_score"]) * 100))))
        if not reasons:
            reasons.append("Verified AVAILABLE tenant inventory")
            score = max(score, 20)

        cards.append(
            GroundedPropertyMatch(
                property_id=str(prop["id"]),
                title=str(prop["title"]),
                location=str(prop["location"]),
                property_type=str(prop["property_type"]),
                bhk=prop.get("bhk"),
                price=float(prop["price"]) if prop.get("price") is not None else None,
                status="AVAILABLE",
                match_score=min(100, score),
                match_reasons=reasons,
            )
        )

    res = PropertyRecommendationResult(
        recommendations=cards,
        no_exact_match_reason=None if cards else "No matching AVAILABLE properties in tenant catalog.",
    )
    return {**state, "result": res.model_dump()}


def build_recommendation_subgraph():
    graph = StateGraph(RecommendationSubState)
    graph.add_node("recommend", _run_recommendation_node)
    graph.add_edge(START, "recommend")
    graph.add_edge("recommend", END)
    return graph.compile()


# ---------- 3. Follow-Up Recommendation Subgraph ----------


class FollowUpSubState(TypedDict):
    company_id: str
    lead: dict[str, Any]
    escalate_to_human: bool
    site_visit_requested: bool
    matched_count: int
    result: dict[str, Any]


def _run_follow_up_node(state: FollowUpSubState) -> FollowUpSubState:
    lead = state.get("lead", {})
    wa_ok = bool(lead.get("whatsapp_opt_in", False))
    email_ok = bool(lead.get("email_opt_in", False))
    voice_ok = bool(lead.get("voice_opt_in", False)) and not bool(lead.get("voice_dnd", False))

    if wa_ok:
        channel = "WHATSAPP"
        blocked = False
    elif email_ok:
        channel = "EMAIL"
        blocked = False
    elif voice_ok:
        channel = "CALL"
        blocked = False
    else:
        channel = "TASK_ONLY"
        blocked = True

    if state.get("escalate_to_human"):
        delay = 1
        priority = "URGENT"
        reason = "Customer escalation / handover requested; schedule immediate advisor review."
    elif state.get("site_visit_requested"):
        delay = 4
        priority = "HIGH"
        reason = "Customer expressed site-visit interest; confirm slot within 4 hours."
    elif state.get("matched_count", 0) > 0:
        delay = 12
        priority = "HIGH"
        reason = "Matched available properties shared; schedule follow-up check-in."
    else:
        delay = 24
        priority = "MEDIUM"
        reason = "Standard qualification nurture follow-up."

    if blocked:
        reason += " (External communication opted out / DND; internal CRM task only.)"

    plan = FollowUpPlanResult(
        recommended_channel=channel,  # type: ignore[arg-type]
        recommended_delay_hours=delay,
        priority=priority,  # type: ignore[arg-type]
        reason=reason,
        blocked_by_opt_out=blocked,
        requires_approval=True,
    )
    return {**state, "result": plan.model_dump()}


def build_follow_up_subgraph():
    graph = StateGraph(FollowUpSubState)
    graph.add_node("plan_follow_up", _run_follow_up_node)
    graph.add_edge(START, "plan_follow_up")
    graph.add_edge("plan_follow_up", END)
    return graph.compile()


# ---------- 4. Appointment Planning Subgraph (No Actual Booking) ----------


class AppointmentSubState(TypedDict):
    company_id: str
    message_text: str
    active_language: str
    available_visit_slots: list[str]
    recommended_property_id: str | None
    result: dict[str, Any]


def _run_appointment_node(state: AppointmentSubState) -> AppointmentSubState:
    text = state.get("message_text", "")
    lower = text.lower()
    wants_visit = bool(
        re.search(r"\b(site visit|visit|tour|see the property|inspect|schedule|appointment|walkthrough)\b", lower)
        or any(w in text for w in ("நேரில்", "பார்க்க", "பார்வை", "பயணம்"))
    )

    if not wants_visit:
        plan = AppointmentPlanResult(
            site_visit_requested=False,
            recommended_property_id=None,
            suggested_slots=[],
            visit_notes="",
        )
        return {**state, "result": plan.model_dump()}

    slots = [str(s) for s in state.get("available_visit_slots", []) if str(s).strip()][:3]
    notes = (
        f"Proposed site-visit slots: {', '.join(slots)}"
        if slots
        else "Customer requested site visit; advisor must confirm availability with rep calendar."
    )
    plan = AppointmentPlanResult(
        site_visit_requested=True,
        recommended_property_id=state.get("recommended_property_id"),
        suggested_slots=slots,
        visit_notes=notes,
    )
    return {**state, "result": plan.model_dump()}


def build_appointment_subgraph():
    graph = StateGraph(AppointmentSubState)
    graph.add_node("plan_appointment", _run_appointment_node)
    graph.add_edge(START, "plan_appointment")
    graph.add_edge("plan_appointment", END)
    return graph.compile()
