from typing import Any, TypedDict
from langgraph.graph import END, START, StateGraph
from app.workflows.multi_agent_schemas import LeadScoreFactor, LeadScoreResponse
from app.workflows.property_extractor import match_available_properties


class LeadScoringState(TypedDict):
    company_id: str
    idempotency_key: str
    lead: dict[str, Any]
    available_properties: list[dict[str, Any]]
    result: dict[str, Any]


def _compute_deterministic_score_node(state: LeadScoringState) -> LeadScoringState:
    lead = state["lead"]
    company_id = state["company_id"]
    avail = [
        p
        for p in state.get("available_properties", [])
        if p.get("status") == "AVAILABLE" and p.get("company_id") in (None, company_id)
    ]

    factors: list[LeadScoreFactor] = []

    # 1. FIT SCORE (0..100)
    fit = 0
    if lead.get("budget_max") is not None or lead.get("budget_min") is not None:
        fit += 25
        factors.append(LeadScoreFactor(category="FIT", code="BUDGET_DECLARED", points=25, explanation="Budget range provided"))
    if lead.get("preferred_location"):
        fit += 25
        factors.append(LeadScoreFactor(category="FIT", code="LOCATION_DECLARED", points=25, explanation="Preferred location specified"))
    if lead.get("preferred_property_type") or lead.get("preferred_bhk") is not None:
        fit += 20
        factors.append(LeadScoreFactor(category="FIT", code="UNIT_SPEC_DECLARED", points=20, explanation="Property type or BHK configured"))
    matched = match_available_properties(lead, {}, avail, limit=3)
    if matched:
        fit += 30
        factors.append(
            LeadScoreFactor(
                category="FIT",
                code="INVENTORY_MATCH",
                points=30,
                explanation=f"{len(matched)} available tenant property matches found",
            )
        )
    fit = min(100, fit)

    # 2. INTENT SCORE (0..100)
    intent = 0
    lead_intent = str(lead.get("intent") or "").upper()
    if lead_intent in {"BUY", "INVEST"}:
        intent += 25
        factors.append(LeadScoreFactor(category="INTENT", code="HIGH_VALUE_INTENT", points=25, explanation=f"Lead intent: {lead_intent}"))
    elif lead_intent == "RENT":
        intent += 15
        factors.append(LeadScoreFactor(category="INTENT", code="RENT_INTENT", points=15, explanation="Lead intent: RENT"))

    timeline = str(lead.get("purchase_timeline") or "").lower()
    if "immediate" in timeline or "0-1" in timeline:
        intent += 35
        factors.append(LeadScoreFactor(category="INTENT", code="IMMEDIATE_TIMELINE", points=35, explanation="Purchase timeline is Immediate (0-1 month)"))
    elif "1-3" in timeline:
        intent += 25
        factors.append(LeadScoreFactor(category="INTENT", code="NEAR_TERM_TIMELINE", points=25, explanation="Purchase timeline is 1-3 months"))
    elif timeline:
        intent += 10
        factors.append(LeadScoreFactor(category="INTENT", code="TIMELINE_DECLARED", points=10, explanation="Longer-term timeline declared"))

    status = str(lead.get("status") or "NEW").upper()
    stage_pts = {
        "NEGOTIATION": 40,
        "SITE_VISIT": 35,
        "QUALIFIED": 30,
        "INTERESTED": 20,
        "CONTACTED": 10,
        "FOLLOW_UP": 15,
    }.get(status, 5)
    intent += stage_pts
    factors.append(LeadScoreFactor(category="INTENT", code=f"STAGE_{status}", points=stage_pts, explanation=f"Current pipeline stage is {status}"))
    intent = min(100, intent)

    # 3. ENGAGEMENT SCORE (0..100)
    engagement = 0
    replies = int(lead.get("inbound_replies_count") or 0)
    if replies > 0:
        pts = min(45, replies * 15)
        engagement += pts
        factors.append(LeadScoreFactor(category="ENGAGEMENT", code="INBOUND_REPLIES", points=pts, explanation=f"{replies} customer inbound replies recorded"))

    answered_calls = int(lead.get("voice_calls_answered") or 0)
    if answered_calls > 0:
        pts = min(25, answered_calls * 15)
        engagement += pts
        factors.append(LeadScoreFactor(category="ENGAGEMENT", code="VOICE_ANSWERED", points=pts, explanation=f"{answered_calls} voice calls answered"))

    opt_in_channels = sum(
        1
        for flag in (
            bool(lead.get("whatsapp_opt_in")),
            bool(lead.get("email_opt_in")),
            bool(lead.get("voice_opt_in")) and not bool(lead.get("voice_dnd")),
        )
        if flag
    )
    if opt_in_channels > 0:
        pts = opt_in_channels * 5
        engagement += pts
        factors.append(LeadScoreFactor(category="ENGAGEMENT", code="CHANNEL_REACHABILITY", points=pts, explanation=f"{opt_in_channels} consented communication channels active"))

    days_inactive = lead.get("days_since_last_activity")
    if days_inactive is not None:
        if days_inactive <= 2:
            engagement += 15
            factors.append(LeadScoreFactor(category="ENGAGEMENT", code="RECENT_ACTIVITY", points=15, explanation="Active within the last 48 hours"))
        elif days_inactive <= 7:
            engagement += 8
            factors.append(LeadScoreFactor(category="ENGAGEMENT", code="WEEKLY_ACTIVITY", points=8, explanation="Active within the last 7 days"))
    engagement = min(100, engagement)

    total = max(0, min(100, round(fit * 0.40 + intent * 0.35 + engagement * 0.25)))
    temperature = "HOT" if total >= 75 else "WARM" if total >= 45 else "COLD"

    explanations = [f"{f.category}: {f.explanation} (+{f.points})" for f in factors]
    res = LeadScoreResponse(
        company_id=company_id,
        lead_id=str(lead["id"]),
        idempotency_key=state["idempotency_key"],
        scoring_engine="DETERMINISTIC_V1",
        total_score=total,
        fit_score=fit,
        engagement_score=engagement,
        intent_score=intent,
        temperature=temperature,  # type: ignore[arg-type]
        factors=factors,
        explanations=explanations,
    )
    return {**state, "result": res.model_dump()}


def build_lead_scoring_graph():
    """Builds the transparent rule-based Stage 8 Lead Scoring graph (zero ML dependencies)."""
    graph = StateGraph(LeadScoringState)
    graph.add_node("score", _compute_deterministic_score_node)
    graph.add_edge(START, "score")
    graph.add_edge("score", END)
    return graph.compile()
