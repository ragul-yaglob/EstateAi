from fastapi import APIRouter, Depends
import redis.asyncio as aioredis
from app.core.config import get_settings
from app.core.security import require_internal_service_auth
from app.services.ollama_client import OllamaClient

router = APIRouter()


@router.get("/health", tags=["system"])
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "estateai-ai"}


@router.get("/ready", tags=["system"])
async def readiness() -> dict[str, object]:
    settings = get_settings()
    ollama_status = await OllamaClient().check_availability()

    redis_status: dict[str, object]
    worker_status: dict[str, object] = {"status": "OFFLINE"}
    try:
        client = aioredis.from_url(settings.redis_url, socket_connect_timeout=1.5)
        await client.ping()
        hb_raw = await client.get("estateai:workflow_worker:heartbeat")
        await client.aclose()
        redis_status = {"reachable": True, "status": "ok"}
        if hb_raw:
            worker_status = {"status": "REPORTED", "heartbeatPresent": True}
    except Exception as exc:
        redis_status = {"reachable": False, "status": "offline", "detail": str(exc)}

    overall = (
        "ok"
        if ollama_status.get("reachable") and redis_status.get("reachable")
        else "degraded"
    )
    return {
        "status": overall,
        "service": "estateai-ai",
        "dependencies": {
            "ollama": ollama_status,
            "redis": redis_status,
            "workflow_worker": worker_status,
        },
    }


@router.post("/api/v1/internal/ping", tags=["internal"])
async def internal_ping(
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, object]:
    return {
        "ok": True,
        "verified": True,
        "company_id": auth["company_id"],
        "actor_user_id": auth["actor_user_id"],
    }
