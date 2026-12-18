import re
from typing import Any, TypedDict
import httpx
from langgraph.graph import END, START, StateGraph
from app.core.config import get_settings


class WhatsAppAgentState(TypedDict):
    company_id: str
    company_name: str
    message_text: str
    lead: dict[str, Any]
    recent_messages: list[dict[str, Any]]
    available_properties: list[dict[str, Any]]
    extracted_updates: dict[str, Any]
    matched_properties: list[dict[str, Any]]
    escalate_to_human: bool
    handover_reason: str | None
    schedule_follow_up: dict[str, Any] | None
    reply_text: str
    used_ollama: bool


def _parse_indian_budget(text: str) -> tuple[float | None, float | None]:
    """Extract numeric budgets from phrases like '80L', '1.2 Cr', '50 lakhs to 80 lakhs', or '9500000'."""
    lower = text.lower()
    amounts: list[float] = []

    for match in re.finditer(r"(\d+(?:\.\d+)?)\s*(crore|crores|cr|lakh|lakhs|lac|lacs|l|k)\b", lower):
        num = float(match.group(1))
        unit = match.group(2)
        if unit in {"crore", "crores", "cr"}:
            amounts.append(num * 10_000_000)
        elif unit in {"lakh", "lakhs", "lac", "lacs", "l"}:
            amounts.append(num * 100_000)
        elif unit == "k":
            amounts.append(num * 1_000)

    if not amounts:
        for match in re.finditer(r"\b(\d{6,10})\b", lower):
            val = float(match.group(1))
            if val >= 100_000:
                amounts.append(val)

    if not amounts:
        return None, None
    if len(amounts) == 1:
        val = amounts[0]
        return round(val * 0.85, 2), round(val * 1.15, 2)
    return min(amounts), max(amounts)


def _extract_bhk(text: str) -> int | None:
    match = re.search(r"\b([1-9])\s*[-]?\s*bhk\b", text.lower())
    if match:
        return int(match.group(1))
    return None


def _extract_property_type(text: str) -> str | None:
    lower = text.lower()
    mapping = [
        ("penthouse", "PENTHOUSE"),
        ("villa", "VILLA"),
        ("plot", "PLOT"),
        ("commercial", "COMMERCIAL"),
        ("office", "COMMERCIAL"),
        ("shop", "COMMERCIAL"),
        ("studio", "STUDIO"),
        ("apartment", "APARTMENT"),
        ("flat", "APARTMENT"),
    ]
    for kw, ptype in mapping:
        if re.search(rf"\b{kw}\b", lower):
            return ptype
    return None


def _extract_intent(text: str) -> str | None:
    lower = text.lower()
    if re.search(r"\b(rent|lease|rental|tenant)\b", lower):
        return "RENT"
    if re.search(r"\b(invest|investment|roi|yield)\b", lower):
        return "INVEST"
    if re.search(r"\b(buy|purchase|own|looking for a home)\b", lower):
        return "BUY"
    return None


def _extract_timeline(text: str) -> str | None:
    lower = text.lower()
    if re.search(r"\b(immediate|immediately|this week|this month|asap|urgent)\b", lower):
        return "Immediate (0-1 month)"
    if re.search(r"\b(1\s*-\s*3|next month|2 months|3 months|within 3 months)\b", lower):
        return "1-3 months"
    if re.search(r"\b(3\s*-\s*6|6 months|half year)\b", lower):
        return "3-6 months"
    if re.search(r"\b(next year|12 months|6\+ months|later)\b", lower):
        return "6+ months"
    return None


def _extract_location(text: str, properties: list[dict[str, Any]]) -> str | None:
    lower = text.lower()
    for prop in properties:
        loc = str(prop.get("location") or "").strip()
        if not loc:
            continue
        for token in [part.strip().lower() for part in loc.split(",") if len(part.strip()) >= 3]:
            if token in lower:
                return loc

    loc_match = re.search(
        r"\b(?:in|at|near|around)\s+([A-Za-z][A-Za-z\s]{2,30})(?:[.,!?]|$|\s+(?:with|under|below|for|budget))",
        text,
        re.IGNORECASE,
    )
    if loc_match:
        candidate = loc_match.group(1).strip()
        if candidate.lower() not in {"a", "the", "my", "this", "that", "mind"}:
            return candidate
    return None


def extract_requirements_node(state: WhatsAppAgentState) -> WhatsAppAgentState:
    msg = state["message_text"]
    lead = state["lead"]
    lower = msg.lower()

    updates: dict[str, Any] = {}
    b_min, b_max = _parse_indian_budget(msg)
    if b_min is not None:
        updates["budget_min"] = b_min
    if b_max is not None:
        updates["budget_max"] = b_max

    bhk = _extract_bhk(msg)
    if bhk is not None:
        updates["preferred_bhk"] = bhk

    ptype = _extract_property_type(msg)
    if ptype is not None:
        updates["preferred_property_type"] = ptype

    intent = _extract_intent(msg)
    if intent is not None:
        updates["intent"] = intent

    timeline = _extract_timeline(msg)
    if timeline is not None:
        updates["purchase_timeline"] = timeline

    location = _extract_location(msg, state["available_properties"])
    if location is not None:
        updates["preferred_location"] = location

    handover_patterns = [
        (r"\b(human|representative|salesperson|executive|call me|talk to someone|speak to)\b", "Customer requested human salesperson"),
        (r"\b(negotiate|discount|final price|best price|legal|rera|agreement)\b", "Pricing negotiation or legal query"),
        (r"\b(complaint|issue|angry|unhappy|stop bothering)\b", "Customer escalation / service concern"),
    ]
    escalate = False
    handover_reason: str | None = None
    for pattern, reason in handover_patterns:
        if re.search(pattern, lower):
            escalate = True
            handover_reason = reason
            break

    merged_lead = {**lead, **updates}
    has_budget = merged_lead.get("budget_max") is not None or merged_lead.get("budget_min") is not None
    has_location = bool(merged_lead.get("preferred_location"))
    has_unit = bool(merged_lead.get("preferred_property_type")) or merged_lead.get("preferred_bhk") is not None

    if has_budget and has_location and has_unit and merged_lead.get("status") in {"NEW", "CONTACTED", "INTERESTED"}:
        updates["next_status"] = "QUALIFIED"
    elif updates and merged_lead.get("status") == "NEW":
        updates["next_status"] = "INTERESTED"

    return {
        **state,
        "extracted_updates": updates,
        "escalate_to_human": escalate,
        "handover_reason": handover_reason,
    }


def match_properties_node(state: WhatsAppAgentState) -> WhatsAppAgentState:
    lead = {**state["lead"], **state["extracted_updates"]}
    b_max = lead.get("budget_max")
    pref_loc = str(lead.get("preferred_location") or "").lower()
    pref_type = lead.get("preferred_property_type")
    pref_bhk = lead.get("preferred_bhk")

    scored: list[tuple[int, dict[str, Any]]] = []
    for prop in state["available_properties"]:
        if prop.get("status") != "AVAILABLE":
            continue
        score = 0
        if pref_type and prop.get("property_type") == pref_type:
            score += 3
        if pref_bhk and prop.get("bhk") == pref_bhk:
            score += 3
        prop_loc = str(prop.get("location") or "").lower()
        if pref_loc and (pref_loc in prop_loc or any(tok in prop_loc for tok in pref_loc.split() if len(tok) > 2)):
            score += 3
        prop_price = prop.get("price")
        if b_max is not None and prop_price is not None:
            if float(prop_price) <= float(b_max) * 1.1:
                score += 2
            else:
                score -= 2
        if score > 0 or (not pref_type and not pref_loc and not pref_bhk and b_max is None):
            scored.append((score, prop))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    matched = [pair[1] for pair in scored[:3]]

    return {
        **state,
        "matched_properties": matched,
    }


async def _try_ollama_polish(
    company_name: str,
    message_text: str,
    draft_reply: str,
    matched_properties: list[dict[str, Any]],
) -> tuple[str, bool]:
    settings = get_settings()
    prop_facts = "\n".join(
        f"- {p['title']} ({p['location']}, {p.get('bhk') or ''} BHK {p['property_type']}, Price: {p.get('price') or 'On request'})"
        for p in matched_properties
    ) or "None matched in inventory."

    prompt = (
        f"You are a concise, polite real estate assistant for {company_name} on WhatsApp.\n"
        f"Customer message: {message_text}\n"
        f"Verified matching properties from database (NEVER invent others):\n{prop_facts}\n"
        f"Draft response to polish into 2-4 concise sentences without emojis:\n{draft_reply}"
    )

    try:
        async with httpx.AsyncClient(timeout=2.5) as client:
            res = await client.post(
                f"{settings.ollama_base_url.rstrip('/')}/api/generate",
                json={
                    "model": settings.ollama_default_model,
                    "prompt": prompt,
                    "stream": False,
                },
            )
            if res.status_code == 200:
                text = (res.json().get("response") or "").strip()
                if text:
                    return text[:900], True
    except httpx.HTTPError:
        pass
    return draft_reply, False


async def decide_and_respond_node(state: WhatsAppAgentState) -> WhatsAppAgentState:
    lead = {**state["lead"], **state["extracted_updates"]}
    name = lead.get("full_name") or "there"
    matched = state["matched_properties"]
    updates = dict(state["extracted_updates"])
    lower = state["message_text"].lower()

    if state["escalate_to_human"]:
        reply = (
            f"Thank you, {name}. I am connecting you with a dedicated property advisor from "
            f"{state['company_name']} to assist you directly."
        )
        updates["next_action"] = f"Human handover: {state['handover_reason']}"
        return {
            **state,
            "extracted_updates": updates,
            "schedule_follow_up": {
                "title": f"WhatsApp handover: {state['handover_reason']}",
                "follow_up_type": "WHATSAPP",
                "priority": "HIGH",
                "due_hours_from_now": 1,
            },
            "reply_text": reply,
            "used_ollama": False,
        }

    wants_visit = bool(re.search(r"\b(site visit|visit|tour|see the property|schedule)\b", lower))
    follow_up: dict[str, Any] | None = None

    missing_prompts: list[str] = []
    if lead.get("budget_max") is None and lead.get("budget_min") is None:
        missing_prompts.append("your approximate budget")
    if not lead.get("preferred_location"):
        missing_prompts.append("your preferred location")
    if not lead.get("preferred_bhk") and not lead.get("preferred_property_type"):
        missing_prompts.append("the property type / BHK configuration")
    if not lead.get("purchase_timeline"):
        missing_prompts.append("your expected purchase or move-in timeline")

    parts: list[str] = []
    if matched and (updates or wants_visit):
        prop_lines = "; ".join(
            f"{p['title']} in {p['location']}"
            + (f" ({p['bhk']} BHK)" if p.get("bhk") else "")
            + (f" at {p['price']}" if p.get("price") is not None else "")
            for p in matched[:2]
        )
        parts.append(f"Based on your preferences, we have matching options: {prop_lines}.")

    if wants_visit:
        follow_up = {
            "title": "Confirm WhatsApp site visit timing",
            "follow_up_type": "SITE_VISIT",
            "priority": "HIGH",
            "due_hours_from_now": 4,
        }
        updates["next_action"] = "Confirm site visit slot via WhatsApp"
        parts.append("I have noted your site visit request and scheduled our advisor to confirm a convenient slot.")
    elif not missing_prompts:
        if not follow_up:
            follow_up = {
                "title": "Follow up with qualified WhatsApp lead for site visit",
                "follow_up_type": "WHATSAPP",
                "priority": "MEDIUM",
                "due_hours_from_now": 24,
            }
        updates["next_action"] = "Share brochure & schedule site visit"
        parts.append(
            f"Thank you for sharing your requirements, {name}. Would you like to schedule a site visit this week?"
        )
    else:
        ask = ", ".join(missing_prompts[:2])
        parts.append(
            f"Hello {name}, thank you for contacting {state['company_name']}. To recommend the best matching properties, could you share {ask}?"
        )

    draft_reply = " ".join(parts)
    polished, used_ollama = await _try_ollama_polish(
        state["company_name"],
        state["message_text"],
        draft_reply,
        matched,
    )

    return {
        **state,
        "extracted_updates": updates,
        "schedule_follow_up": follow_up,
        "reply_text": polished,
        "used_ollama": used_ollama,
    }


def build_whatsapp_agent_graph():
    graph = StateGraph(WhatsAppAgentState)
    graph.add_node("extract_requirements", extract_requirements_node)
    graph.add_node("match_properties", match_properties_node)
    graph.add_node("decide_and_respond", decide_and_respond_node)

    graph.add_edge(START, "extract_requirements")
    graph.add_edge("extract_requirements", "match_properties")
    graph.add_edge("match_properties", "decide_and_respond")
    graph.add_edge("decide_and_respond", END)
    return graph.compile()
