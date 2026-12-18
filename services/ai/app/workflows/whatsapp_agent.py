import re
from typing import Any, TypedDict
from langgraph.graph import END, START, StateGraph
from app.workflows.property_extractor import (
    extract_lead_requirements,
    match_available_properties,
    try_ollama_generate,
)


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


def extract_requirements_node(state: WhatsAppAgentState) -> WhatsAppAgentState:
    updates, escalate, handover_reason = extract_lead_requirements(
        state["message_text"],
        state["lead"],
        state["available_properties"],
    )
    return {
        **state,
        "extracted_updates": updates,
        "escalate_to_human": escalate,
        "handover_reason": handover_reason,
    }


def match_properties_node(state: WhatsAppAgentState) -> WhatsAppAgentState:
    matched = match_available_properties(
        state["lead"],
        state["extracted_updates"],
        state["available_properties"],
        limit=3,
    )
    return {
        **state,
        "matched_properties": matched,
    }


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
    prop_facts = "\n".join(
        f"- {p['title']} ({p['location']}, {p.get('bhk') or ''} BHK {p['property_type']}, Price: {p.get('price') or 'On request'})"
        for p in matched
    ) or "None matched in inventory."
    prompt = (
        f"You are a concise, polite real estate assistant for {state['company_name']} on WhatsApp.\n"
        f"Customer message: {state['message_text']}\n"
        f"Verified matching properties from database (NEVER invent others):\n{prop_facts}\n"
        f"Draft response to polish into 2-4 concise sentences without emojis:\n{draft_reply}"
    )
    ollama_reply, used_ollama = await try_ollama_generate(prompt, max_chars=900)

    return {
        **state,
        "extracted_updates": updates,
        "schedule_follow_up": follow_up,
        "reply_text": ollama_reply or draft_reply,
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
