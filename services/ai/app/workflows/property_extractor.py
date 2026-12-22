import re
from typing import Any
import httpx
from app.core.config import get_settings


def parse_indian_budget(text: str) -> tuple[float | None, float | None]:
    """Extract numeric budgets from English, Indian, or Tamil phrases (e.g. '1.5 Cr', '1.5 கோடி', '80L', '80 லட்சம்')."""
    lower = text.lower()
    amounts: list[float] = []

    for match in re.finditer(
        r"(\d+(?:\.\d+)?)\s*(crore|crores|cr|kodi|கோடி|lakh|lakhs|lac|lacs|latcham|லட்சம்|l|k)\b",
        lower,
    ):
        num = float(match.group(1))
        unit = match.group(2)
        if unit in {"crore", "crores", "cr", "kodi", "கோடி"}:
            amounts.append(num * 10_000_000)
        elif unit in {"lakh", "lakhs", "lac", "lacs", "latcham", "லட்சம்", "l"}:
            amounts.append(num * 100_000)
        elif unit == "k":
            amounts.append(num * 1_000)

    # Also match Unicode Tamil words directly adjacent without ASCII word-boundary issues
    if not amounts:
        for match in re.finditer(r"(\d+(?:\.\d+)?)\s*(கோடி|லட்சம்)", text):
            num = float(match.group(1))
            unit = match.group(2)
            amounts.append(num * (10_000_000 if unit == "கோடி" else 100_000))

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


def extract_bhk(text: str) -> int | None:
    match = re.search(r"([1-9])\s*[-]?\s*(?:bhk|பிஎச்கே|படுக்கை)", text.lower())
    if match:
        return int(match.group(1))
    return None


def extract_property_type(text: str) -> str | None:
    lower = text.lower()
    mapping = [
        ("penthouse", "PENTHOUSE"),
        ("villa", "VILLA"),
        ("வில்லா", "VILLA"),
        ("plot", "PLOT"),
        ("மனை", "PLOT"),
        ("நிலம்", "PLOT"),
        ("commercial", "COMMERCIAL"),
        ("office", "COMMERCIAL"),
        ("shop", "COMMERCIAL"),
        ("கடை", "COMMERCIAL"),
        ("studio", "STUDIO"),
        ("apartment", "APARTMENT"),
        ("flat", "APARTMENT"),
        ("வீடு", "APARTMENT"),
    ]
    for kw, ptype in mapping:
        if kw.isascii():
            if re.search(rf"\b{kw}\b", lower):
                return ptype
        elif kw in text:
            return ptype
    return None


def extract_intent(text: str) -> str | None:
    lower = text.lower()
    if re.search(r"\b(rent|lease|rental|tenant|vadagai)\b", lower) or "வாடகை" in text:
        return "RENT"
    if re.search(r"\b(invest|investment|roi|yield|mudalidu)\b", lower) or "முதலீடு" in text:
        return "INVEST"
    if re.search(r"\b(buy|purchase|own|looking for a home|vaanga|vaanganum)\b", lower) or any(
        w in text for w in ("வாங்க", "வாங்கணும்", "வாங்க வேண்டும்")
    ):
        return "BUY"
    return None


def extract_timeline(text: str) -> str | None:
    lower = text.lower()
    if re.search(r"\b(immediate|immediately|this week|this month|asap|urgent)\b", lower) or any(
        w in text for w in ("உடனடி", "இந்த மாதம்")
    ):
        return "Immediate (0-1 month)"
    if re.search(r"\b(1\s*-\s*3|next month|2 months|3 months|within 3 months)\b", lower) or any(
        w in text for w in ("2 மாத", "3 மாத", "மூன்று மாத")
    ):
        return "1-3 months"
    if re.search(r"\b(3\s*-\s*6|6 months|half year)\b", lower) or "6 மாத" in text:
        return "3-6 months"
    if re.search(r"\b(next year|12 months|6\+ months|later)\b", lower) or "அடுத்த வருடம்" in text:
        return "6+ months"
    return None


def extract_location(text: str, properties: list[dict[str, Any]]) -> str | None:
    lower = text.lower()
    for prop in properties:
        loc = str(prop.get("location") or "").strip()
        if not loc:
            continue
        for token in [part.strip().lower() for part in loc.split(",") if len(part.strip()) >= 3]:
            if token in lower:
                return loc

    loc_match = re.search(
        r"\b(?:in|at|near|around)\s+([A-Za-z][A-Za-z\s]{2,30})(?:[.,!?\n]|$|\s+(?:with|under|below|for|budget))",
        text,
        re.IGNORECASE,
    )
    if loc_match:
        candidate = loc_match.group(1).strip()
        if candidate.lower() not in {"a", "the", "my", "this", "that", "mind", "touch", "advance"}:
            return candidate
    return None


def extract_phone_number(text: str) -> str | None:
    match = re.search(r"(?:\+?\d[\d\-\s]{8,14}\d)", text)
    if not match:
        return None
    cleaned = re.sub(r"[^\d+]", "", match.group(0))
    digits = cleaned.lstrip("+")
    if len(digits) < 10 or len(digits) > 15:
        return None
    return cleaned if cleaned.startswith("+") else f"+{digits}"


def extract_contact_name(text: str, fallback_name: str | None = None) -> str | None:
    sig_match = re.search(
        r"(?:regards|thanks|thank you|sincerely|warm regards|best),?\s*\n+\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})",
        text,
        re.IGNORECASE,
    )
    if sig_match:
        candidate = sig_match.group(1).strip()
        if 2 <= len(candidate) <= 80:
            return candidate
    intro_match = re.search(
        r"(?i:\b(?:my name is|i am|this is))\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})",
        text,
    )
    if intro_match:
        return intro_match.group(1).strip()
    return fallback_name


def detect_voice_language_switch(text: str, current_lang: str) -> str:
    lower = text.lower()
    if any(
        phrase in lower
        for phrase in ("speak in tamil", "tamil please", "switch to tamil", "talk in tamil")
    ) or any(w in text for w in ("தமிழ்", "தமிழில்")):
        return "ta"
    if any(
        phrase in lower
        for phrase in ("speak in english", "english please", "switch to english", "talk in english")
    ) or "ஆங்கிலம்" in text:
        return "en"
    # Auto-detect Tamil script characters if utterance contains Tamil Unicode block (\u0B80-\u0BFF)
    if re.search(r"[\u0B80-\u0BFF]", text):
        return "ta"
    return current_lang if current_lang in {"en", "ta"} else "en"


def detect_escalation(text: str) -> tuple[bool, str | None]:
    lower = text.lower()
    handover_patterns = [
        (r"\b(human|representative|salesperson|executive|call me|talk to someone|speak to|agent)\b", "Customer requested human salesperson"),
        (r"\b(negotiate|discount|final price|best price|legal|rera|agreement|escrow|refund)\b", "Pricing negotiation, contract, or legal query"),
        (r"\b(complaint|issue|angry|unhappy|stop bothering|escalate|manager|do not call)\b", "Customer escalation or opt-out concern"),
    ]
    for pattern, reason in handover_patterns:
        if re.search(pattern, lower):
            return True, reason
    if any(w in text for w in ("முகவர்", "நபர்", "பேச வேண்டும்", "தள்ளுபடி", "சட்டம்")):
        return True, "Customer requested advisor assistance in Tamil"
    return False, None


def extract_lead_requirements(
    text: str,
    lead: dict[str, Any],
    available_properties: list[dict[str, Any]],
) -> tuple[dict[str, Any], bool, str | None]:
    updates: dict[str, Any] = {}
    b_min, b_max = parse_indian_budget(text)
    if b_min is not None:
        updates["budget_min"] = b_min
    if b_max is not None:
        updates["budget_max"] = b_max

    bhk = extract_bhk(text)
    if bhk is not None:
        updates["preferred_bhk"] = bhk

    ptype = extract_property_type(text)
    if ptype is not None:
        updates["preferred_property_type"] = ptype

    intent = extract_intent(text)
    if intent is not None:
        updates["intent"] = intent

    timeline = extract_timeline(text)
    if timeline is not None:
        updates["purchase_timeline"] = timeline

    location = extract_location(text, available_properties)
    if location is not None:
        updates["preferred_location"] = location

    escalate, handover_reason = detect_escalation(text)

    merged_lead = {**lead, **updates}
    has_budget = merged_lead.get("budget_max") is not None or merged_lead.get("budget_min") is not None
    has_location = bool(merged_lead.get("preferred_location"))
    has_unit = bool(merged_lead.get("preferred_property_type")) or merged_lead.get("preferred_bhk") is not None

    if has_budget and has_location and has_unit and merged_lead.get("status") in {"NEW", "CONTACTED", "INTERESTED"}:
        updates["next_status"] = "QUALIFIED"
    elif updates and merged_lead.get("status") == "NEW":
        updates["next_status"] = "INTERESTED"

    return updates, escalate, handover_reason


def match_available_properties(
    lead: dict[str, Any],
    updates: dict[str, Any],
    available_properties: list[dict[str, Any]],
    limit: int = 3,
) -> list[dict[str, Any]]:
    merged = {**lead, **updates}
    b_max = merged.get("budget_max")
    pref_loc = str(merged.get("preferred_location") or "").lower()
    pref_type = merged.get("preferred_property_type")
    pref_bhk = merged.get("preferred_bhk")

    scored: list[tuple[float, dict[str, Any]]] = []
    for prop in available_properties:
        if prop.get("status") != "AVAILABLE":
            continue
        hybrid_bonus = float(prop.get("hybrid_score") or 0.0) * 4.0
        score = hybrid_bonus
        if pref_type and prop.get("property_type") == pref_type:
            score += 3.0
        if pref_bhk and prop.get("bhk") == pref_bhk:
            score += 3.0
        prop_loc = str(prop.get("location") or "").lower()
        if pref_loc and (pref_loc in prop_loc or any(tok in prop_loc for tok in pref_loc.split() if len(tok) > 2)):
            score += 3.0
        prop_price = prop.get("price")
        if b_max is not None and prop_price is not None:
            if float(prop_price) <= float(b_max) * 1.1:
                score += 2.0
            else:
                score -= 2.0
        if (
            score > 0
            or hybrid_bonus >= 1.2
            or (not pref_type and not pref_loc and not pref_bhk and b_max is None)
        ):
            scored.append((score, prop))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [pair[1] for pair in scored[:limit]]


async def try_ollama_generate(prompt: str, max_chars: int = 1500) -> tuple[str | None, bool]:
    settings = get_settings()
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
                    return text[:max_chars], True
    except httpx.HTTPError:
        pass
    return None, False
