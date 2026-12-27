import json
from typing import Any, Callable

import httpx
from app.core.config import get_settings
from app.worker.celery_app import build_internal_worker_headers, celery_app, default_worker_id

settings = get_settings()

MAX_COMMS_RETRIES = 3


def compute_exponential_backoff_seconds(retry_attempt: int, base_seconds: int = 60) -> int:
    attempt = max(0, retry_attempt)
    return base_seconds * (2 ** attempt)


@celery_app.task(name="estateai.comms.dispatch_outbound", bind=True, max_retries=MAX_COMMS_RETRIES)
def dispatch_outbound_comms(
    self: Any,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """
    Simulated-safe outbound communication worker task on `comms_outbound` queue.
    Never transmits real WhatsApp, email, or voice communications.
    """
    channel = str(payload.get("channel", "WHATSAPP")).upper()
    mode = str(payload.get("mode", "SIMULATED")).upper()
    if mode == "SIMULATED":
        return {
            "ok": True,
            "mode": "SIMULATED",
            "channel": channel,
            "simulatedOnly": True,
        }
    return {
        "ok": False,
        "mode": mode,
        "channel": channel,
        "error": "Live external provider dispatch is disabled until explicitly approved.",
    }


@celery_app.task(name="estateai.comms.dead_letter")
def record_comms_dead_letter(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "ok": True,
        "queued": "comms_dlq",
        "channel": str(payload.get("channel", "UNKNOWN")),
        "idempotencyKey": payload.get("idempotencyKey"),
    }


def run_voice_recording_cleanup(
    *,
    worker_id: str | None = None,
    http_post: Callable[..., httpx.Response] | None = None,
    timeout_seconds: float = 10.0,
) -> dict[str, Any]:
    wid = worker_id or default_worker_id()
    body = json.dumps({"workerId": wid, "source": "celery_beat_daily"})
    headers = build_internal_worker_headers(wid, body)
    url = f"{settings.web_app_url.rstrip('/')}/api/v1/voice/internal/cleanup-recordings"

    try:
        if http_post is not None:
            resp = http_post(url, content=body, headers=headers, timeout=timeout_seconds)
        else:
            with httpx.Client(timeout=timeout_seconds) as http:
                resp = http.post(url, content=body, headers=headers)
        if resp.status_code >= 400:
            return {"ok": False, "statusCode": resp.status_code}
        data = resp.json()
        return {"ok": True, "result": data.get("data", data)}
    except (httpx.HTTPError, ValueError) as exc:
        return {"ok": False, "error": type(exc).__name__}


@celery_app.task(name="estateai.voice.cleanup_recordings")
def cleanup_expired_voice_recordings() -> dict[str, Any]:
    return run_voice_recording_cleanup()
