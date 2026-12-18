import hashlib
import hmac
import time
from fastapi.testclient import TestClient
from app.main import app
from app.core.config import get_settings
from app.core.security import verify_hmac_signature
from app.workflows.base_graph import build_foundation_graph

client = TestClient(app)


def test_health_endpoint():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "estateai-ai"}


def test_ready_endpoint_returns_dependency_status():
    response = client.get("/ready")
    assert response.status_code == 200
    payload = response.json()
    assert payload["service"] == "estateai-ai"
    assert "dependencies" in payload
    assert "ollama" in payload["dependencies"]
    assert "redis" in payload["dependencies"]


def test_internal_ping_requires_valid_hmac():
    body = '{"ping":"test"}'
    company_id = "11111111-1111-1111-1111-111111111111"
    actor_user_id = "22222222-2222-2222-2222-222222222222"
    timestamp = str(int(time.time()))
    secret = get_settings().internal_service_secret
    sig = hmac.new(
        secret.encode("utf-8"),
        f"{timestamp}.{company_id}.{body}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    ok_res = client.post(
        "/api/v1/internal/ping",
        content=body,
        headers={
            "Content-Type": "application/json",
            "X-Company-Id": company_id,
            "X-Actor-User-Id": actor_user_id,
            "X-Service-Timestamp": timestamp,
            "X-Service-Signature": sig,
        },
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["verified"] is True
    assert ok_res.json()["company_id"] == company_id

    bad_res = client.post(
        "/api/v1/internal/ping",
        content=body,
        headers={
            "Content-Type": "application/json",
            "X-Company-Id": company_id,
            "X-Actor-User-Id": actor_user_id,
            "X-Service-Timestamp": timestamp,
            "X-Service-Signature": "0" * 64,
        },
    )
    assert bad_res.status_code == 401


def test_hmac_rejects_expired_timestamps():
    assert (
        verify_hmac_signature(
            company_id="abc",
            body="{}",
            timestamp="1000",
            signature="deadbeef",
            secret="secret",
            max_age_seconds=60,
            now_seconds=2000,
        )
        is False
    )


def test_foundation_langgraph_enforces_tenant_binding():
    graph = build_foundation_graph()
    valid = graph.invoke({"company_id": "comp-123", "task": "qualify", "validated": False, "status": ""})
    assert valid["validated"] is True
    assert valid["status"] == "tenant_bound"

    invalid = graph.invoke({"company_id": "", "task": "qualify", "validated": False, "status": ""})
    assert invalid["validated"] is False
    assert invalid["status"] == "rejected_missing_tenant"
