import re
from typing import Any, TypedDict
from langgraph.graph import END, START, StateGraph
from app.workflows.property_extractor import (
    extract_contact_name,
    extract_lead_requirements,
    extract_phone_number,
    match_available_properties,
    try_ollama_generate,
)


class EmailAgentState(TypedDict):
    company_id: str
    company_name: str
    subject: str
    body_text: str
    sender_name: str | None
    lead: dict[str, Any]
    recent_messages: list[dict[str, Any]]
    available_properties: list[dict[str, Any]]
    extracted_updates: dict[str, Any]
    matched_properties: list[dict[str, Any]]
    thread_summary: str
    escalate_to_human: bool
    handover_reason: str | None
    schedule_follow_up: dict[str, Any] | None
    draft_subject: str
    draft_body: str
    requires_human_approval: bool
    used_ollama: bool


def extract_email_requirements_node(state: EmailAgentState) -> EmailAgentState:
    combined_text = f"Subject: {state['subject']}\n\n{state['body_text']}"
    updates, escalate, handover_reason = extract_lead_requirements(
        combined_text,
        state["lead"],
        state["available_properties"],
    )

    extracted_phone = extract_phone_number(state["body_text"])
    if extracted_phone and not state["lead"].get("phone"):
        updates["phone"] = extracted_phone

    extracted_name = extract_contact_name(state["body_text"], state.get("sender_name"))
    if extracted_name and (not state["lead"].get("full_name") or "@" in str(state["lead"].get("full_name"))):
        updates["full_name"] = extracted_name

    return {
        **state,
        "extracted_updates": updates,
        "escalate_to_human": escalate,
        "handover_reason": handover_reason,
    }


def match_email_properties_node(state: EmailAgentState) -> EmailAgentState:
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


def summarize_thread_node(state: EmailAgentState) -> EmailAgentState:
    merged = {**state["lead"], **state["extracted_updates"]}
    parts: list[str] = [
        f"Enquiry from {merged.get('full_name') or 'Customer'} regarding \"{state['subject']}\".",
    ]
    prefs: list[str] = []
    if merged.get("intent"):
        prefs.append(f"Intent: {merged['intent']}")
    if merged.get("preferred_bhk"):
        prefs.append(f"{merged['preferred_bhk']} BHK")
    if merged.get("preferred_property_type"):
        prefs.append(str(merged["preferred_property_type"]))
    if merged.get("preferred_location"):
        prefs.append(f"Location: {merged['preferred_location']}")
    if merged.get("budget_max"):
        prefs.append(f"Budget up to {merged['budget_max']}")
    if merged.get("purchase_timeline"):
        prefs.append(f"Timeline: {merged['purchase_timeline']}")
    if prefs:
        parts.append("Criteria: " + ", ".join(prefs) + ".")

    if state["matched_properties"]:
        titles = ", ".join(p["title"] for p in state["matched_properties"][:3])
        parts.append(f"Matched available inventory: {titles}.")
    else:
        parts.append("No direct inventory match found; manual advisor curation advised.")

    if state["escalate_to_human"]:
        parts.append(f"Escalation triggered: {state['handover_reason']}.")

    recent_count = len(state.get("recent_messages", []))
    if recent_count > 1:
        parts.append(f"Thread contains {recent_count} prior messages.")

    return {
        **state,
        "thread_summary": " ".join(parts),
    }


async def draft_email_reply_node(state: EmailAgentState) -> EmailAgentState:
    lead = {**state["lead"], **state["extracted_updates"]}
    name = lead.get("full_name") or "Valued Customer"
    matched = state["matched_properties"]
    updates = dict(state["extracted_updates"])
    combined_lower = f"{state['subject']} {state['body_text']}".lower()
    raw_subject = state["subject"].strip() or "Your Property Enquiry"
    draft_subject = raw_subject if raw_subject.lower().startswith("re:") else f"Re: {raw_subject}"

    wants_visit = bool(re.search(r"\b(site visit|visit|tour|inspect|viewing|schedule)\b", combined_lower))
    follow_up: dict[str, Any] | None = None

    if state["escalate_to_human"]:
        updates["next_action"] = f"Senior advisor email handover: {state['handover_reason']}"
        follow_up = {
            "title": f"Email escalation: {state['handover_reason']}",
            "follow_up_type": "EMAIL",
            "priority": "HIGH",
            "due_hours_from_now": 2,
        }
        draft_body = (
            f"Dear {name},\n\n"
            f"Thank you for writing to {state['company_name']}. I have reviewed your email and assigned it to a senior property advisor "
            f"who will address your request ({state['handover_reason']}) directly.\n\n"
            f"Warm regards,\n"
            f"{state['company_name']} Sales Advisory"
        )
        return {
            **state,
            "extracted_updates": updates,
            "schedule_follow_up": follow_up,
            "draft_subject": draft_subject[:220],
            "draft_body": draft_body,
            "requires_human_approval": True,
            "used_ollama": False,
        }

    missing: list[str] = []
    if lead.get("budget_max") is None and lead.get("budget_min") is None:
        missing.append("approximate budget range")
    if not lead.get("preferred_location"):
        missing.append("preferred location or micro-market")
    if not lead.get("preferred_bhk") and not lead.get("preferred_property_type"):
        missing.append("preferred BHK / property type")
    if not lead.get("purchase_timeline"):
        missing.append("target timeline")

    body_lines: list[str] = [
        f"Dear {name},",
        "",
        f"Thank you for reaching out to {state['company_name']} regarding \"{raw_subject}\".",
    ]

    if matched:
        body_lines.append("")
        body_lines.append("Based on your requirements, here are currently available properties from our verified portfolio:")
        for prop in matched[:3]:
            bhk_part = f" | {prop['bhk']} BHK" if prop.get("bhk") else ""
            price_part = f" | Indicative Price: INR {prop['price']}" if prop.get("price") is not None else ""
            body_lines.append(
                f"- {prop['title']} ({prop['location']} | {prop['property_type']}{bhk_part}{price_part})"
            )

    if wants_visit:
        follow_up = {
            "title": "Confirm site visit timings via Email",
            "follow_up_type": "SITE_VISIT",
            "priority": "HIGH",
            "due_hours_from_now": 4,
        }
        updates["next_action"] = "Confirm site visit appointment via email"
        body_lines.extend([
            "",
            "We would be pleased to arrange a guided site visit. Please let us know your preferred date and time slot.",
        ])
    elif not missing:
        follow_up = {
            "title": "Follow up with qualified Email lead",
            "follow_up_type": "EMAIL",
            "priority": "MEDIUM",
            "due_hours_from_now": 24,
        }
        updates["next_action"] = "Send detailed floor plans & schedule site visit"
        body_lines.extend([
            "",
            "Our advisor would be happy to share floor plans and coordinate a convenient viewing this week.",
        ])
    else:
        ask_list = ", ".join(missing[:2])
        updates["next_action"] = "Collect remaining qualification details via email"
        body_lines.extend([
            "",
            f"To curate the most relevant options for you, could you please confirm your {ask_list}?",
        ])

    body_lines.extend([
        "",
        "Warm regards,",
        f"{state['company_name']} Property Advisory",
    ])
    deterministic_draft = "\n".join(body_lines)

    prop_facts = "\n".join(
        f"- {p['title']} ({p['location']}, {p.get('bhk') or ''} BHK {p['property_type']}, Price: {p.get('price') or 'On request'})"
        for p in matched
    ) or "None matched in inventory."
    prompt = (
        f"You are an enterprise real estate advisor drafting a formal email reply for {state['company_name']}.\n"
        f"Subject: {state['subject']}\n"
        f"Customer email:\n{state['body_text'][:1200]}\n"
        f"Verified matching properties from database (NEVER invent property names or prices):\n{prop_facts}\n"
        f"Polish the draft email professionally while preserving every verified property fact and question:\n{deterministic_draft}"
    )
    ollama_body, used_ollama = await try_ollama_generate(prompt, max_chars=2400)

    return {
        **state,
        "extracted_updates": updates,
        "schedule_follow_up": follow_up,
        "draft_subject": draft_subject[:220],
        "draft_body": ollama_body or deterministic_draft,
        "requires_human_approval": True,
        "used_ollama": used_ollama,
    }


def build_email_agent_graph():
    graph = StateGraph(EmailAgentState)
    graph.add_node("extract_requirements", extract_email_requirements_node)
    graph.add_node("match_properties", match_email_properties_node)
    graph.add_node("summarize_thread", summarize_thread_node)
    graph.add_node("draft_reply", draft_email_reply_node)

    graph.add_edge(START, "extract_requirements")
    graph.add_edge("extract_requirements", "match_properties")
    graph.add_edge("match_properties", "summarize_thread")
    graph.add_edge("summarize_thread", "draft_reply")
    graph.add_edge("draft_reply", END)
    return graph.compile()
