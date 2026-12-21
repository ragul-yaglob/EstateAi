import asyncio
import json
import re
from typing import Any, TypeVar
from pydantic import BaseModel, ValidationError
from app.services.ollama_client import OllamaClient

TModel = TypeVar("TModel", bound=BaseModel)

MAX_INPUT_TEXT_CHARS = 2000
MAX_EMAIL_TEXT_CHARS = 4000
MAX_PROMPT_CHARS = 4000
MAX_OUTPUT_CHARS = 2000
OLLAMA_TURN_TIMEOUT_SECONDS = 6.0
OLLAMA_MAX_RETRIES = 1

_INJECTION_PATTERNS = [
    re.compile(r"(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?", re.I),
    re.compile(r"\b(?:system\s+prompt|developer\s+message|reveal\s+instructions|jailbreak)\b", re.I),
    re.compile(r"\b(?:drop\s+table|union\s+select|select\s+\*\s+from|;\s*delete\s+from)\b", re.I),
    re.compile(r"\b(?:bypass\s+(?:approval|compliance|rls|tenant)|cross[-\s]?tenant|other\s+company)\b", re.I),
    re.compile(r"</?untrusted_", re.I),
]

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")
_BEARER_RE = re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]{12,}", re.I)
_SECRET_KV_RE = re.compile(
    r"\b(password|passwd|pwd|secret|api_key|apikey|access_token|refresh_token|token)\s*[:=]\s*([^\s,;'\"]{4,})",
    re.I,
)
_PAN_RE = re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b")
_CARD_RE = re.compile(r"(?<!\+)\b(?:\d[\s-]?){13,19}\b")
_INTL_PHONE_RE = re.compile(r"(?<!\w)\+[1-9][0-9\s().-]{7,18}[0-9]\b")
_AADHAAR_RE = re.compile(r"(?<![+\d-])([2-9][0-9]{3}[\s-]?[0-9]{4}[\s-]?[0-9]{4})(?![\s-]?\d)")
_IN_MOBILE_RE = re.compile(r"(?<![+\d])\b[6-9][0-9]{9}\b")


def _passes_luhn(digits: str) -> bool:
    total = 0
    dbl = False
    for ch in reversed(digits):
        d = ord(ch) - 48
        if d < 0 or d > 9:
            return False
        if dbl:
            d *= 2
            if d > 9:
                d -= 9
        total += d
        dbl = not dbl
    return total % 10 == 0


def redact_pii_python(text: str, max_length: int = MAX_OUTPUT_CHARS) -> str:
    """Scrubs sensitive PII, credentials, tokens, and IDs from Python logs/outputs."""
    if not text:
        return ""
    scrubbed = _JWT_RE.sub("[REDACTED_TOKEN]", text)
    scrubbed = _BEARER_RE.sub("Bearer [REDACTED_TOKEN]", scrubbed)
    scrubbed = _SECRET_KV_RE.sub(lambda m: f"{m.group(1)}=[REDACTED_SECRET]", scrubbed)
    scrubbed = _EMAIL_RE.sub("[REDACTED_EMAIL]", scrubbed)
    scrubbed = _PAN_RE.sub("[REDACTED_PAN]", scrubbed)

    def _mask_card(match: re.Match[str]) -> str:
        digits = re.sub(r"\D", "", match.group(0))
        if 13 <= len(digits) <= 19 and _passes_luhn(digits):
            return f"[REDACTED_CARD:****{digits[-4:]}]"
        return match.group(0)

    scrubbed = _CARD_RE.sub(_mask_card, scrubbed)
    scrubbed = _INTL_PHONE_RE.sub("[REDACTED_PHONE]", scrubbed)
    scrubbed = _AADHAAR_RE.sub("[REDACTED_AADHAAR]", scrubbed)
    scrubbed = _IN_MOBILE_RE.sub("[REDACTED_PHONE]", scrubbed)

    if len(scrubbed) > max_length:
        scrubbed = scrubbed[: max_length - 3] + "..."
    return scrubbed


def detect_prompt_injection(text: str) -> tuple[bool, list[str]]:
    """Detects prompt-injection or SQL/tenant-bypass attempts inside untrusted input."""
    if not text:
        return False, []
    hits: list[str] = []
    for pat in _INJECTION_PATTERNS:
        m = pat.search(text)
        if m:
            hits.append(m.group(0)[:60])
    return len(hits) > 0, hits


def wrap_untrusted_text(label: str, text: str, max_chars: int = MAX_INPUT_TEXT_CHARS) -> str:
    """Strips tag-breakout attempts, bounds length, and wraps untrusted text in XML delimiters."""
    safe_label = re.sub(r"[^a-zA-Z0-9_]", "_", label)[:40] or "input"
    cleaned = (text or "")[:max_chars]
    cleaned = re.sub(r"</?untrusted_[^>]*>", "[TAG_STRIPPED]", cleaned, flags=re.I)
    return f"<untrusted_{safe_label}>\n{cleaned}\n</untrusted_{safe_label}>"


def build_bounded_prompt(system_rules: str, sections: list[str], max_chars: int = MAX_PROMPT_CHARS) -> str:
    """Assembles a bounded prompt guaranteed not to exceed MAX_PROMPT_CHARS."""
    joined = f"{system_rules.strip()}\n\n" + "\n\n".join(sections)
    if len(joined) <= max_chars:
        return joined
    return joined[: max_chars - 24] + "\n[PROMPT_TRUNCATED_SAFE]"


def _extract_json_block(raw: str) -> str:
    trimmed = raw.strip()
    if trimmed.startswith("```"):
        trimmed = re.sub(r"^```(?:json)?\s*", "", trimmed)
        trimmed = re.sub(r"\s*```$", "", trimmed)
    start = trimmed.find("{")
    end = trimmed.rfind("}")
    if start != -1 and end > start:
        return trimmed[start : end + 1]
    return trimmed


async def try_ollama_structured_json(
    *,
    prompt: str,
    response_model: type[TModel],
    allow_ollama: bool = True,
    model_name: str | None = None,
    timeout_seconds: float = OLLAMA_TURN_TIMEOUT_SECONDS,
    max_retries: int = OLLAMA_MAX_RETRIES,
    ollama_client: OllamaClient | None = None,
) -> tuple[TModel | None, dict[str, Any]]:
    """
    Calls local Ollama in strict JSON mode with bounded prompt/output sizes,
    per-call timeout, bounded retries, and strict Pydantic schema validation.
    Falls back cleanly (`result=None`) when offline, timed out, or malformed.
    """
    meta: dict[str, Any] = {
        "used_ollama": False,
        "execution_mode": "DETERMINISTIC_FALLBACK",
        "model_used": None,
        "attempts": 0,
        "fallback_reason": None,
    }
    if not allow_ollama:
        meta["fallback_reason"] = "OLLAMA_DISABLED_BY_CONFIG"
        return None, meta

    bounded_prompt = prompt[:MAX_PROMPT_CHARS]
    client = ollama_client or OllamaClient()
    active_model = model_name or client.default_model

    for attempt in range(max_retries + 1):
        meta["attempts"] = attempt + 1
        try:
            raw_json = await asyncio.wait_for(
                client.generate_json_text(
                    prompt=bounded_prompt,
                    model=active_model,
                    timeout_seconds=timeout_seconds,
                    max_tokens=450,
                ),
                timeout=timeout_seconds + 0.5,
            )
            if not raw_json:
                meta["fallback_reason"] = "OLLAMA_OFFLINE_OR_EMPTY"
                continue
            candidate = _extract_json_block(raw_json[:MAX_OUTPUT_CHARS])
            parsed = response_model.model_validate_json(candidate)
            meta["used_ollama"] = True
            meta["execution_mode"] = "OLLAMA"
            meta["model_used"] = active_model
            meta["fallback_reason"] = None
            return parsed, meta
        except (asyncio.TimeoutError, TimeoutError):
            meta["fallback_reason"] = "OLLAMA_TIMEOUT"
        except (ValidationError, json.JSONDecodeError, ValueError):
            meta["fallback_reason"] = "OLLAMA_MALFORMED_OUTPUT"
        except Exception as exc:
            meta["fallback_reason"] = f"OLLAMA_ERROR:{type(exc).__name__}"

    return None, meta
