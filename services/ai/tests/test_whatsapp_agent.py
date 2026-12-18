import hashlib
import hmac
import time
from fastapi.testclient import TestClient
from app.main import app
from app.core.config import get_settings

client = TestClient(app)


def _signed_headers(company_id: str, body: str) -> dict[str, str]:
    ts = str(int(time.time()))
    secret = get_settings().internal_service_secret
    sig = hmac.new(
        secret.encode("utf-8"),
        f"{ts}.{company_id}.{body}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return {
        "Content-Type": "application/json",
        "X-Company-Id": company_id,
        "X-Actor-User-Id": "system-whatsapp",
        "X-Service-Timestamp": ts,
        "X-Service-Signature": sig,
    }


def test_whatsapp_agent_extracts_requirements_and_recommends_db_properties():
    company_id = "11111111-1111-1111-1111-111111111111"
    payload = {
        "company_id": company_id,
        "company_name": "Apex Realty",
        "conversation_id": "conv-1",
        "message_text": "Hi, looking to buy a 3BHK apartment in Whitefield under 1.2 Cr within 3 months.",
        "lead": {"id": "lead-1", "full_name": "Rohan", "status": "NEW", "intent": "BUY"},
        "available_properties": [
            {
                "id": "prop-1",
                "title": "Greenwood 3BHK",
                "location": "Whitefield, Bengaluru",
                "property_type": "APARTMENT",
                "bhk": 3,
                "price": 11500000,
                "status": "AVAILABLE",
            },
            {
                "id": "prop-2",
                "title": "Commercial Plaza",
                "location": "MG Road",
                "property_type": "COMMERCIAL",
                "bhk": None,
                "price": 50000000,
                "status": "AVAILABLE",
            },
        ],
    }
    import json
    body = json.dumps(payload)
    res = client.post(
        "/api/v1/whatsapp/agent/respond",
        content=body,
        headers=_signed_headers(company_id, body),
    )
    assert res.status_code == 200
    data = res.json()
    assert data["ok"] is True
    assert data["extracted_updates"]["preferred_bhk"] == 3
    assert data["extracted_updates"]["preferred_property_type"] == "APARTMENT"
    assert data["extracted_updates"]["next_status"] == "QUALIFIED"
    assert "prop-1" in data["recommended_property_ids"]
    assert "prop-2" not in data["recommended_property_ids"]
    assert data["escalate_to_human"] is False


def test_whatsapp_agent_escalates_to_human_when_requested():
    import json
    company_id = "11111111-1111-1111-1111-111111111111"
    payload = {
        "company_id": company_id,
        "company_name": "Apex Realty",
        "conversation_id": "conv-2",
        "message_text": "Please connect me to a human salesperson to negotiate final price.",
        "lead": {"id": "lead-2", "full_name": "Meera", "status": "QUALIFIED", "intent": "BUY"},
        "available_properties": [],
    }
    body = json.dumps(payload)
    res = client.post(
        "/api/v1/whatsapp/agent/respond",
        content=body,
        headers=_signed_headers(company_id, body),
    )
    assert res.status_code == 200
    data = res.json()
    assert data["escalate_to_human"] is True
    assert data["handover_reason"] is not None
    assert data["schedule_follow_up"] is not None
