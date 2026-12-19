import re
from typing import Any, TypedDict
from langgraph.graph import END, START, StateGraph
from app.workflows.property_extractor import (
    detect_voice_language_switch,
    extract_contact_name,
    extract_lead_requirements,
    match_available_properties,
    try_ollama_generate,
)


class VoiceAgentState(TypedDict):
    company_id: str
    company_name: str
    agent_name: str
    personality: str
    business_info: str
    instructions: str
    configured_language: str  # EN | TA | BILINGUAL
    active_language: str  # en | ta
    turn_event: str  # SPEECH | INTERRUPTION | SILENCE
    silence_count: int
    silence_max_retries: int
    utterance_text: str
    verified_crm: dict[str, Any]
    customer_claimed: dict[str, Any]
    recent_turns: list[dict[str, Any]]
    available_properties: list[dict[str, Any]]
    new_claimed_signals: dict[str, Any]
    matched_properties: list[dict[str, Any]]
    qualified_from_call: bool
    escalate_to_human: bool
    handover_reason: str | None
    schedule_follow_up: dict[str, Any] | None
    should_end_call: bool
    voice_opt_out_detected: bool
    call_summary: str
    reply_text: str
    used_ollama: bool


def understand_voice_turn_node(state: VoiceAgentState) -> VoiceAgentState:
    utterance = (state.get("utterance_text") or "").strip()
    turn_event = state.get("turn_event", "SPEECH")
    current_lang = state.get("active_language", "en")

    # Respect tenant language mode lock unless BILINGUAL allows live switching
    if state.get("configured_language") == "BILINGUAL" and utterance:
        next_lang = detect_voice_language_switch(utterance, current_lang)
    elif state.get("configured_language") == "TA":
        next_lang = "ta"
    else:
        next_lang = "en"

    # Handle explicit DND / voice opt-out phrases
    lower = utterance.lower()
    opt_out_hit = bool(
        re.search(r"\b(do not call|stop calling|remove my number|dnd|opt out)\b", lower)
        or any(w in utterance for w in ("அழைக்க வேண்டாம்", "நிறுத்தவும்"))
    )

    if turn_event == "SILENCE":
        next_silence = state.get("silence_count", 0) + 1
        max_sil = state.get("silence_max_retries", 2)
        should_end = next_silence >= max_sil
        return {
            **state,
            "active_language": next_lang,
            "silence_count": next_silence,
            "new_claimed_signals": {},
            "escalate_to_human": should_end,
            "handover_reason": "Caller silent across retry prompts; callback advised" if should_end else None,
            "should_end_call": should_end,
            "voice_opt_out_detected": False,
        }

    # Merge verified CRM baseline + previously claimed signals for extraction context
    combined_baseline = {**state.get("verified_crm", {}), **state.get("customer_claimed", {})}
    signals, escalate, handover_reason = extract_lead_requirements(
        utterance,
        combined_baseline,
        state.get("available_properties", []),
    )

    claimed_name = extract_contact_name(utterance, None)
    if claimed_name:
        signals["claimed_name"] = claimed_name

    merged_claims = {**state.get("customer_claimed", {}), **signals}
    merged_full = {**state.get("verified_crm", {}), **merged_claims}

    has_budget = merged_full.get("budget_max") is not None or merged_full.get("budget_min") is not None
    has_location = bool(merged_full.get("preferred_location"))
    has_unit = bool(merged_full.get("preferred_property_type")) or merged_full.get("preferred_bhk") is not None
    qualified = has_budget and has_location and has_unit

    if opt_out_hit:
        escalate = False
        handover_reason = "Caller requested voice opt-out / DND"

    return {
        **state,
        "active_language": next_lang,
        "silence_count": 0,
        "customer_claimed": merged_claims,
        "new_claimed_signals": signals,
        "qualified_from_call": qualified,
        "escalate_to_human": escalate,
        "handover_reason": handover_reason,
        "should_end_call": opt_out_hit,
        "voice_opt_out_detected": opt_out_hit,
    }


def match_verified_properties_node(state: VoiceAgentState) -> VoiceAgentState:
    if state.get("voice_opt_out_detected") or state.get("turn_event") == "SILENCE":
        return {**state, "matched_properties": []}

    matched = match_available_properties(
        state.get("verified_crm", {}),
        state.get("customer_claimed", {}),
        state.get("available_properties", []),
        limit=3,
    )
    return {
        **state,
        "matched_properties": matched,
    }


def summarize_voice_call_node(state: VoiceAgentState) -> VoiceAgentState:
    verified = state.get("verified_crm", {})
    claimed = state.get("customer_claimed", {})
    verified_name = verified.get("full_name") or "Unverified Caller"

    claimed_parts: list[str] = []
    if claimed.get("claimed_name"):
        claimed_parts.append(f"Stated Name={claimed['claimed_name']}")
    if claimed.get("intent"):
        claimed_parts.append(f"Intent={claimed['intent']}")
    if claimed.get("preferred_bhk"):
        claimed_parts.append(f"{claimed['preferred_bhk']} BHK")
    if claimed.get("preferred_property_type"):
        claimed_parts.append(str(claimed["preferred_property_type"]))
    if claimed.get("preferred_location"):
        claimed_parts.append(f"Location={claimed['preferred_location']}")
    if claimed.get("budget_max"):
        claimed_parts.append(f"BudgetMax={claimed['budget_max']}")
    if claimed.get("purchase_timeline"):
        claimed_parts.append(f"Timeline={claimed['purchase_timeline']}")

    claimed_str = ", ".join(claimed_parts) if claimed_parts else "No specific criteria stated yet"
    matched_titles = ", ".join(p["title"] for p in state.get("matched_properties", [])[:3]) or "None"

    summary = (
        f"[Verified CRM: Lead={verified_name}, Status={verified.get('status', 'NEW')}] "
        f"[Customer Provided: {claimed_str}] "
        f"[DB Available Matches: {matched_titles}]"
    )
    if state.get("voice_opt_out_detected"):
        summary += " [Caller requested DND/Opt-Out]"
    elif state.get("escalate_to_human"):
        summary += f" [Handover: {state.get('handover_reason')}]"

    return {
        **state,
        "call_summary": summary,
    }


async def generate_voice_response_node(state: VoiceAgentState) -> VoiceAgentState:
    lang = state.get("active_language", "en")
    agent_name = state.get("agent_name") or "Priya"
    company_name = state.get("company_name")
    verified_name = state.get("verified_crm", {}).get("full_name")
    caller_name = state.get("customer_claimed", {}).get("claimed_name") or verified_name or (
        "வணக்கம்" if lang == "ta" else "there"
    )
    matched = state.get("matched_properties", [])
    turn_event = state.get("turn_event", "SPEECH")

    # 1. Opt-out / DND response
    if state.get("voice_opt_out_detected"):
        reply = (
            f"புரிந்தது. {company_name} சார்பாக இனி உங்களுக்கு அழைப்புகள் வராது. உங்கள் எண் DND பட்டியலில் சேர்க்கப்பட்டது. நன்றி."
            if lang == "ta"
            else f"Understood. We have immediately added your number to {company_name}'s Do Not Call list and will not call again. Thank you."
        )
        return {**state, "reply_text": reply, "used_ollama": False}

    # 2. Silence handling
    if turn_event == "SILENCE":
        if state.get("should_end_call"):
            reply = (
                f"உங்கள் பதில் கேட்கவில்லை. {company_name} ஆலோசகர் உங்களுக்கு வசதியான நேரத்தில் மீண்டும் அழைப்பார். நன்றி."
                if lang == "ta"
                else f"It seems we lost audio connection. I have scheduled a callback request with {company_name}'s advisor at a convenient time. Goodbye."
            )
            return {
                **state,
                "reply_text": reply,
                "schedule_follow_up": {
                    "title": "Voice silence fallback callback",
                    "follow_up_type": "CALL",
                    "priority": "MEDIUM",
                    "due_hours_from_now": 4,
                },
                "used_ollama": False,
            }
        reply = (
            "மன்னிக்கவும், உங்கள் குரல் கேட்கவில்லை. நீங்கள் தேடும் வீட்டின் இடம் மற்றும் பட்ஜெட்டை கூற முடியுமா?"
            if lang == "ta"
            else "I could not hear you clearly. Could you please share your preferred location and approximate budget?"
        )
        return {**state, "reply_text": reply, "used_ollama": False}

    # 3. Escalation / Handover response (never confirms discount or pricing negotiation)
    if state.get("escalate_to_human"):
        reply = (
            f"நிச்சயமாக {caller_name}. விலை பேச்சுவார்த்தை மற்றும் நேரடி விவரங்களுக்கு {company_name} மூத்த ஆலோசகர் உங்களை விரைவில் தொடர்பு கொள்ள ஏற்பாடு செய்துள்ளேன்."
            if lang == "ta"
            else f"Certainly, {caller_name}. Since you requested direct advisor support ({state.get('handover_reason')}), I am scheduling an immediate callback from our senior property specialist at {company_name}."
        )
        return {
            **state,
            "reply_text": reply,
            "schedule_follow_up": {
                "title": f"Voice handover callback: {state.get('handover_reason')}",
                "follow_up_type": "CALL",
                "priority": "HIGH",
                "due_hours_from_now": 1,
            },
            "used_ollama": False,
        }

    # 4. Conversational response (EN / TA) citing ONLY DB AVAILABLE properties
    interruption_prefix_ta = "நிச்சயமாக, உங்கள் கேள்வியை தொடரலாம். " if turn_event == "INTERRUPTION" else ""
    interruption_prefix_en = "Of course, go ahead. " if turn_event == "INTERRUPTION" else ""

    merged = {**state.get("verified_crm", {}), **state.get("customer_claimed", {})}
    missing_en: list[str] = []
    missing_ta: list[str] = []
    if merged.get("budget_max") is None and merged.get("budget_min") is None:
        missing_en.append("your approximate budget")
        missing_ta.append("உங்கள் பட்ஜெட்")
    if not merged.get("preferred_location"):
        missing_en.append("your preferred location")
        missing_ta.append("நீங்கள் விரும்பும் பகுதி")
    if not merged.get("preferred_bhk") and not merged.get("preferred_property_type"):
        missing_en.append("whether you prefer an apartment, villa, or plot and BHK size")
        missing_ta.append("வீடு அல்லது வில்லா மற்றும் எத்தனை BHK")

    follow_up: dict[str, Any] | None = None
    lower = state.get("utterance_text", "").lower()
    wants_visit = bool(
        re.search(r"\b(site visit|visit|tour|see|appointment|schedule)\b", lower)
        or any(w in state.get("utterance_text", "") for w in ("நேரில்", "பார்க்க", "விசிட்"))
    )

    if lang == "ta":
        parts = [interruption_prefix_ta]
        if matched:
            prop_lines = ", ".join(
                f"{p['location']} பகுதியில் {p['title']}"
                + (f" ({p['bhk']} BHK)" if p.get("bhk") else "")
                + (f", விலை சுமார் INR {p['price']}" if p.get("price") is not None else "")
                for p in matched[:2]
            )
            parts.append(f"உங்கள் தேவைக்கு ஏற்ப கிடைக்கும் சொத்துக்கள்: {prop_lines}.")
        if wants_visit:
            follow_up = {
                "title": "Confirm Tamil voice site visit callback",
                "follow_up_type": "SITE_VISIT",
                "priority": "HIGH",
                "due_hours_from_now": 4,
            }
            parts.append("நேரடி பார்வை நேரத்தை உறுதிப்படுத்த எங்கள் ஆலோசகர் உங்களை விரைவில் அழைப்பார்.")
        elif not missing_ta:
            follow_up = {
                "title": "Voice qualified lead callback (Tamil)",
                "follow_up_type": "CALL",
                "priority": "MEDIUM",
                "due_hours_from_now": 24,
            }
            parts.append(f"நன்றி. {company_name} ஆலோசகர் முழு விவரங்களுடன் உங்களை தொடர்பு கொள்ளட்டுமா?")
        else:
            parts.append(f"சரியான சொத்துக்களை பரிந்துரைக்க {', '.join(missing_ta[:2])} பற்றி கூற முடியுமா?")
        deterministic_reply = "".join(parts).strip()
    else:
        parts = [interruption_prefix_en]
        if matched:
            prop_lines = "; ".join(
                f"{p['title']} in {p['location']}"
                + (f" ({p['bhk']} BHK {p['property_type']})" if p.get("bhk") else f" ({p['property_type']})")
                + (f" at INR {p['price']}" if p.get("price") is not None else "")
                for p in matched[:2]
            )
            parts.append(f"From our verified available inventory, we have: {prop_lines}.")
        if wants_visit:
            follow_up = {
                "title": "Confirm site visit slot via voice callback",
                "follow_up_type": "SITE_VISIT",
                "priority": "HIGH",
                "due_hours_from_now": 4,
            }
            parts.append(
                f"I have noted your site visit interest—an advisor from {company_name} will confirm an available appointment slot shortly."
            )
        elif not missing_en:
            follow_up = {
                "title": "Follow up with voice-qualified lead",
                "follow_up_type": "CALL",
                "priority": "MEDIUM",
                "due_hours_from_now": 24,
            }
            parts.append("Would you like our property advisor to arrange a viewing callback for these options?")
        else:
            parts.append(f"To match the right verified homes for you, could you share {' and '.join(missing_en[:2])}?")
        deterministic_reply = " ".join(p for p in parts if p).strip()

    prop_facts = "\n".join(
        f"- {p['title']} ({p['location']}, {p.get('bhk') or ''} BHK {p['property_type']}, INR {p.get('price') or 'On request'})"
        for p in matched
    ) or "None matched in verified AVAILABLE inventory."
    prompt = (
        f"You are {agent_name}, a {state.get('personality')} at {company_name}.\n"
        f"Respond strictly in {'Tamil' if lang == 'ta' else 'English'}.\n"
        f"NEVER fabricate availability, discounts, prices, or confirm appointment times.\n"
        f"Verified AVAILABLE properties:\n{prop_facts}\n"
        f"Caller utterance: {state.get('utterance_text')}\n"
        f"Polish concisely in 1-3 spoken sentences preserving all facts:\n{deterministic_reply}"
    )
    ollama_reply, used_ollama = await try_ollama_generate(prompt, max_chars=700)

    return {
        **state,
        "schedule_follow_up": follow_up,
        "reply_text": ollama_reply or deterministic_reply,
        "used_ollama": used_ollama,
    }


def build_voice_agent_graph():
    graph = StateGraph(VoiceAgentState)
    graph.add_node("understand_turn", understand_voice_turn_node)
    graph.add_node("match_properties", match_verified_properties_node)
    graph.add_node("summarize_call", summarize_voice_call_node)
    graph.add_node("generate_reply", generate_voice_response_node)

    graph.add_edge(START, "understand_turn")
    graph.add_edge("understand_turn", "match_properties")
    graph.add_edge("match_properties", "summarize_call")
    graph.add_edge("summarize_call", "generate_reply")
    graph.add_edge("generate_reply", END)
    return graph.compile()
