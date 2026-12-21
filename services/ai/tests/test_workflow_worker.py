import hashlib
import hmac
import json
import httpx
import redis
from app.core.config import get_settings
from app.worker.celery_app import (
    WORKFLOW_DISPATCH_LOCK_KEY,
    WORKFLOW_HEARTBEAT_KEY,
    build_internal_worker_headers,
    record_worker_heartbeat,
    run_workflow_dispatch_cycle,
)


def test_internal_worker_hmac_signature_headers():
    body = '{"workerId":"w-1"}'
    headers = build_internal_worker_headers("w-1", body)
    secret = get_settings().internal_service_secret
    ts = headers["X-Service-Timestamp"]
    scope = headers["X-Company-Id"]
    expected = hmac.new(
        secret.encode("utf-8"),
        f"{ts}.{scope}.{body}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    assert headers["X-Service-Signature"] == expected
    assert headers["X-Worker-Id"] == "w-1"


def test_redis_distributed_lock_and_heartbeat_and_graceful_timeout_recovery():
    settings = get_settings()
    r = redis.Redis.from_url(settings.redis_url, socket_connect_timeout=2.0)
    try:
        r.delete(WORKFLOW_DISPATCH_LOCK_KEY)
        # 1. Duplicate scheduler protection via SET NX EX
        assert r.set(WORKFLOW_DISPATCH_LOCK_KEY, "peer-worker-lock", nx=True, ex=30)
        skipped = run_workflow_dispatch_cycle(worker_id="worker-2", redis_client=r)
        assert skipped["skipped"] is True
        assert skipped["reason"] == "LOCKED_BY_PEER"

        # 2. Release peer lock and verify heartbeat + graceful timeout handling (no crash)
        r.delete(WORKFLOW_DISPATCH_LOCK_KEY)

        def timeout_post(*args, **kwargs):
            raise httpx.ReadTimeout("Simulated Next.js timeout")

        res_timeout = run_workflow_dispatch_cycle(
            worker_id="worker-2",
            redis_client=r,
            http_post=timeout_post,
        )
        assert res_timeout["ok"] is False
        assert "Graceful dispatch error recovery" in res_timeout["error"]
        # Distributed lock MUST be released after graceful failure
        assert r.get(WORKFLOW_DISPATCH_LOCK_KEY) is None

        # 3. Verify heartbeat persisted cleanly in Redis with TTL
        hb_raw = r.get(WORKFLOW_HEARTBEAT_KEY)
        assert hb_raw is not None
        hb = json.loads(hb_raw)
        assert hb["workerId"] == "worker-2"
        assert hb["status"] == "HEALTHY"
        assert r.ttl(WORKFLOW_HEARTBEAT_KEY) > 0

        # 4. Successful dispatch path updates heartbeat cleanly
        def ok_post(*args, **kwargs):
            return httpx.Response(200, json={"ok": True, "data": {"events": {"claimedEvents": 2}}})

        res_ok = run_workflow_dispatch_cycle(
            worker_id="worker-2",
            redis_client=r,
            http_post=ok_post,
        )
        assert res_ok["ok"] is True
        assert res_ok["result"]["events"]["claimedEvents"] == 2
        hb_after = record_worker_heartbeat(worker_id="worker-2", last_dispatch=res_ok, redis_client=r)
        assert hb_after["status"] == "HEALTHY"
    finally:
        r.delete(WORKFLOW_DISPATCH_LOCK_KEY)
        r.close()
