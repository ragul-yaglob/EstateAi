import hashlib
import hmac
import json
import os
import socket
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable

import httpx
import redis
from celery import Celery
from app.core.config import get_settings

settings = get_settings()

WORKFLOW_DISPATCH_LOCK_KEY = "estateai:workflow_dispatch:lock"
WORKFLOW_HEARTBEAT_KEY = "estateai:workflow_worker:heartbeat"
_RELEASE_LOCK_LUA = (
    "if redis.call('get', KEYS[1]) == ARGV[1] then "
    "return redis.call('del', KEYS[1]) else return 0 end"
)

celery_app = Celery(
    "estateai_ai_worker",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_backend,
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    broker_connection_max_retries=10,
    worker_cancel_long_running_tasks_on_connection_loss=True,
    task_routes={
        "estateai.ml.predict": {"queue": "ml_predict"},
        "estateai.ml.embed": {"queue": "ml_embed"},
        "estateai.ml.train": {"queue": "ml_train"},
        "estateai.comms.dispatch_outbound": {"queue": "comms_outbound"},
        "estateai.comms.dead_letter": {"queue": "comms_dlq"},
    },
    imports=("app.worker.ml_tasks", "app.worker.comms_tasks"),
    beat_schedule={
        "dispatch-due-workflows-every-30s": {
            "task": "estateai.workflows.dispatch_due",
            "schedule": 30.0,
        },
        "workflow-worker-heartbeat-every-30s": {
            "task": "estateai.workflows.heartbeat",
            "schedule": 30.0,
        },
        "cleanup-expired-voice-recordings-daily": {
            "task": "estateai.voice.cleanup_recordings",
            "schedule": 86400.0,
        },
    },
)


def default_worker_id() -> str:
    return f"{socket.gethostname()}:{os.getpid()}"


def build_internal_worker_headers(worker_id: str, body: str = "{}") -> dict[str, str]:
    worker_scope = "internal-workflow-worker"
    timestamp = str(int(time.time()))
    secret = settings.internal_service_secret
    sig = hmac.new(
        secret.encode("utf-8"),
        f"{timestamp}.{worker_scope}.{body}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return {
        "Content-Type": "application/json",
        "X-Company-Id": worker_scope,
        "X-Worker-Id": worker_id,
        "X-Service-Timestamp": timestamp,
        "X-Service-Signature": sig,
    }


def record_worker_heartbeat(
    *,
    worker_id: str | None = None,
    last_dispatch: dict[str, Any] | None = None,
    redis_client: redis.Redis | None = None,
    ttl_seconds: int = 90,
) -> dict[str, Any]:
    client = redis_client or redis.Redis.from_url(settings.redis_url, socket_connect_timeout=2.0)
    payload = {
        "workerId": worker_id or default_worker_id(),
        "pid": os.getpid(),
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "status": "HEALTHY",
        "lastDispatch": last_dispatch,
    }
    try:
        client.set(WORKFLOW_HEARTBEAT_KEY, json.dumps(payload), ex=ttl_seconds)
        return payload
    finally:
        if redis_client is None:
            client.close()


def run_workflow_dispatch_cycle(
    *,
    worker_id: str | None = None,
    redis_client: redis.Redis | None = None,
    http_post: Callable[..., httpx.Response] | None = None,
    lock_ttl_seconds: int = 50,
    timeout_seconds: float | None = None,
) -> dict[str, Any]:
    wid = worker_id or default_worker_id()
    client = redis_client or redis.Redis.from_url(settings.redis_url, socket_connect_timeout=2.0)
    lock_token = f"{wid}:{uuid.uuid4().hex}"

    try:
        acquired = client.set(
            WORKFLOW_DISPATCH_LOCK_KEY,
            lock_token,
            nx=True,
            ex=lock_ttl_seconds,
        )
        if not acquired:
            summary = {"ok": True, "skipped": True, "reason": "LOCKED_BY_PEER"}
            record_worker_heartbeat(worker_id=wid, last_dispatch=summary, redis_client=client)
            return summary

        body = json.dumps({"workerId": wid})
        headers = build_internal_worker_headers(wid, body)
        url = f"{settings.web_app_url.rstrip('/')}/api/v1/workflows/internal/dispatch-due"
        req_timeout = timeout_seconds or settings.workflow_dispatch_timeout_seconds

        try:
            if http_post is not None:
                resp = http_post(url, content=body, headers=headers, timeout=req_timeout)
            else:
                with httpx.Client(timeout=req_timeout) as http:
                    resp = http.post(url, content=body, headers=headers)

            if resp.status_code >= 400:
                summary = {
                    "ok": False,
                    "statusCode": resp.status_code,
                    "error": f"Dispatch endpoint returned HTTP {resp.status_code}",
                }
            else:
                data = resp.json()
                summary = {"ok": True, "result": data.get("data", data)}
        except (httpx.HTTPError, ValueError) as exc:
            summary = {
                "ok": False,
                "error": f"Graceful dispatch error recovery: {type(exc).__name__}",
            }
        finally:
            try:
                client.eval(_RELEASE_LOCK_LUA, 1, WORKFLOW_DISPATCH_LOCK_KEY, lock_token)
            except Exception:
                pass

        record_worker_heartbeat(worker_id=wid, last_dispatch=summary, redis_client=client)
        return summary
    finally:
        if redis_client is None:
            client.close()


@celery_app.task(name="estateai.foundation.ping")
def ping_task(company_id: str) -> dict[str, str]:
    return {"status": "ok", "company_id": company_id}


@celery_app.task(name="estateai.workflows.heartbeat")
def workflow_heartbeat_task() -> dict[str, Any]:
    return record_worker_heartbeat()


@celery_app.task(name="estateai.workflows.dispatch_due")
def workflow_dispatch_due_task() -> dict[str, Any]:
    return run_workflow_dispatch_cycle()
