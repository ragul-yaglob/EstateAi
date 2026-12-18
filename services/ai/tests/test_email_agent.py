import hashlib
import hmac
import time
from fastapi.testclient import TestClient
from app.main import app
from app.core.config import get_settings

client = TestClient(app)


def _signed_headers(company_id: str, body: str) -> dict[str, str]:
    settings = get_settings()
    ts = str(int(time.time()))
    sig = hmac.new(
        settings.internal_service_secret.encode("utf-8"),
        f"{ts}.{company_id}.{body}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return {
        "Content-Type": "application/json",
        "X-Company-Id": company_id,
        "X-Actor-User-Id": "test-email-bridge",
        "X-Service-Timestamp": ts,
        "X-Service-Signature": sig,
    }


def test_email_agent_extracts_requirements_summarizes_and_requires_approval():
    company_id = "11111111-1111-1111-1111-111111111111"
    prop_id = "22222222-2222-2222-2222-222222222222"
    payload = (
        '{"company_id":"'
        + company_id
        + '","company_name":"Prime Estates","conversation_id":"conv-e1","subject":"Looking for 3 BHK Villa in Whitefield",'
        + '"body_text":"Hello team,\\nMy name is Priya Nair. Looking to buy a 3 BHK villa in Whitefield under 2 Cr within 3 months. Please share options and site visit slots.\\nPhone: +91 9876543210\\nRegards,\\nPriya Nair",'
        + '"sender_name":"Priya Nair",'
        + '"lead":{"id":"lead-e1","full_name":"Priya Nair","email":"priya@example.com","status":"NEW","intent":"BUY"},'
        + '"recent_messages":[{"direction":"INBOUND","body_text":"Looking for 3 BHK Villa in Whitefield"}],'
        + '"available_properties":[{"id":"'
        + prop_id
        + '","title":"Palm Meadows Villa","location":"Whitefield, Bengaluru","property_type":"VILLA","bhk":3,"price":18500000,"status":"AVAILABLE"}]}'
    )

    res = client.post(
        "/api/v1/email/agent/respond",
        content=payload,
        headers=_signed_headers(company_id, payload),
    )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["requires_human_approval"] is True
    assert body["extracted_updates"]["preferred_bhk"] == 3
    assert body["extracted_updates"]["preferred_property_type"] == "VILLA"
    assert body["extracted_updates"]["next_status"] == "QUALIFIED"
    assert body["extracted_updates"]["phone"] == "+919876543210"
    assert prop_id in body["recommended_property_ids"]
    assert "Palm Meadows Villa" in body["draft_body"]
    assert "Whitefield" in body["thread_summary"]
    assert body["schedule_follow_up"]["follow_up_type"] == "SITE_VISIT"


def test_email_agent_escalates_legal_or_pricing_negotiation_and_keeps_approval_gate():
    company_id = "11111111-1111-1111-1111-111111111111"
    payload = (
        '{"company_id":"'
        + company_id
        + '","company_name":"Prime Estates","conversation_id":"conv-e2","subject":"RERA Agreement & Final Price Discount",'
        + '"body_text":"Please share RERA legal agreement copy and negotiate final price discount.",'
        + '"lead":{"id":"lead-e2","full_name":"Vikram Rao","email":"vikram@example.com","status":"INTERESTED","intent":"BUY"},'
        + '"recent_messages":[],"available_properties":[]}'
    )

    res = client.post(
        "/api/v1/email/agent/respond",
        content=payload,
        headers=_signed_headers(company_id, payload),
    )
    assert res.status_code == 200
    body = res.json()
    assert body["escalate_to_human"] is True
    assert body["requires_human_approval"] is True
    assert body["handover_reason"] is not None
    assert body["schedule_follow_up"]["priority"] == "HIGH"
