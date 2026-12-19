import hashlib
import hmac
import json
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
        "X-Actor-User-Id": "test-voice-bridge",
        "X-Service-Timestamp": ts,
        "X-Service-Signature": sig,
    }


def test_voice_agent_english_only_recommends_available_properties_and_separates_claims():
    company_id = "11111111-1111-1111-1111-111111111111"
    avail_id = "22222222-2222-2222-2222-222222222222"
    sold_id = "33333333-3333-3333-3333-333333333333"
    body = json.dumps({
        "company_id": company_id,
        "company_name": "Sunrise Estates",
        "call_id": "call-v1",
        "configured_language": "BILINGUAL",
        "active_language": "en",
        "turn_event": "SPEECH",
        "utterance_text": "My name is Vikram. I want to buy a 3 BHK villa in OMR under 1.6 Cr within 3 months.",
        "verified_crm": {"id": "lead-1", "full_name": "VerifiedCRM Lead", "status": "NEW"},
        "customer_claimed": {},
        "available_properties": [
            {
                "id": sold_id,
                "title": "Sold Luxury Villa",
                "location": "OMR, Chennai",
                "property_type": "VILLA",
                "bhk": 3,
                "price": 14000000,
                "status": "SOLD",
            },
            {
                "id": avail_id,
                "title": "Marina Crest Villa",
                "location": "OMR, Chennai",
                "property_type": "VILLA",
                "bhk": 3,
                "price": 15000000,
                "status": "AVAILABLE",
            },
        ],
    })

    res = client.post(
        "/api/v1/voice/agent/respond",
        content=body,
        headers=_signed_headers(company_id, body),
    )
    assert res.status_code == 200
    data = res.json()
    assert data["active_language"] == "en"
    assert data["qualified_from_call"] is True
    assert data["customer_claimed"]["claimed_name"] == "Vikram"
    assert data["customer_claimed"]["preferred_location"] == "OMR, Chennai"
    assert data["recommended_property_ids"] == [avail_id]
    assert "Marina Crest Villa" in data["reply_text"]
    assert "Sold Luxury Villa" not in data["reply_text"]
    assert "[Verified CRM: Lead=VerifiedCRM Lead" in data["call_summary"]
    assert "[Customer Provided:" in data["call_summary"]


def test_voice_agent_tamil_conversation_and_dynamic_language_switching():
    company_id = "11111111-1111-1111-1111-111111111111"
    prop_id = "44444444-4444-4444-4444-444444444444"
    body = json.dumps({
        "company_id": company_id,
        "company_name": "Sunrise Estates",
        "call_id": "call-v2",
        "configured_language": "BILINGUAL",
        "active_language": "en",
        "turn_event": "SPEECH",
        "utterance_text": "தமிழில் பேசுங்க, Adyar இல் 2 BHK வீடு 1.2 கோடி வாங்கணும்.",
        "verified_crm": {"id": "lead-2", "full_name": "Kaviya S", "status": "NEW"},
        "customer_claimed": {},
        "available_properties": [
            {
                "id": prop_id,
                "title": "Adyar Lotus Homes",
                "location": "Adyar, Chennai",
                "property_type": "APARTMENT",
                "bhk": 2,
                "price": 11500000,
                "status": "AVAILABLE",
            }
        ],
    })

    res = client.post(
        "/api/v1/voice/agent/respond",
        content=body,
        headers=_signed_headers(company_id, body),
    )
    assert res.status_code == 200
    data = res.json()
    assert data["active_language"] == "ta"
    assert data["qualified_from_call"] is True
    assert prop_id in data["recommended_property_ids"]
    assert "Adyar Lotus Homes" in data["reply_text"]

    # Switch back to English mid-call
    body_en = json.dumps({
        "company_id": company_id,
        "company_name": "Sunrise Estates",
        "call_id": "call-v2",
        "configured_language": "BILINGUAL",
        "active_language": "ta",
        "turn_event": "INTERRUPTION",
        "utterance_text": "Switch to English please, schedule a site visit tomorrow.",
        "verified_crm": {"id": "lead-2", "full_name": "Kaviya S", "status": "QUALIFIED"},
        "customer_claimed": data["customer_claimed"],
        "available_properties": [
            {
                "id": prop_id,
                "title": "Adyar Lotus Homes",
                "location": "Adyar, Chennai",
                "property_type": "APARTMENT",
                "bhk": 2,
                "price": 11500000,
                "status": "AVAILABLE",
            }
        ],
    })
    res_en = client.post(
        "/api/v1/voice/agent/respond",
        content=body_en,
        headers=_signed_headers(company_id, body_en),
    )
    assert res_en.status_code == 200
    data_en = res_en.json()
    assert data_en["active_language"] == "en"
    assert data_en["reply_text"].startswith("Of course, go ahead.")
    assert data_en["schedule_follow_up"]["follow_up_type"] == "SITE_VISIT"


def test_voice_agent_silence_escalation_and_opt_out_detection():
    company_id = "11111111-1111-1111-1111-111111111111"
    # Second silence hits threshold -> ends call & requests callback
    body_sil = json.dumps({
        "company_id": company_id,
        "company_name": "Sunrise Estates",
        "call_id": "call-v3",
        "configured_language": "EN",
        "active_language": "en",
        "turn_event": "SILENCE",
        "silence_count": 1,
        "silence_max_retries": 2,
        "utterance_text": "",
        "verified_crm": {"id": "lead-3", "full_name": "Silent Lead", "status": "NEW"},
    })
    res_sil = client.post(
        "/api/v1/voice/agent/respond",
        content=body_sil,
        headers=_signed_headers(company_id, body_sil),
    )
    assert res_sil.status_code == 200
    d_sil = res_sil.json()
    assert d_sil["should_end_call"] is True
    assert d_sil["escalate_to_human"] is True
    assert d_sil["schedule_follow_up"]["follow_up_type"] == "CALL"

    # Explicit DND / Do Not Call detected
    body_dnd = json.dumps({
        "company_id": company_id,
        "company_name": "Sunrise Estates",
        "call_id": "call-v4",
        "configured_language": "EN",
        "active_language": "en",
        "turn_event": "SPEECH",
        "utterance_text": "Please do not call me again, opt out my number.",
        "verified_crm": {"id": "lead-4", "full_name": "OptOut Lead", "status": "NEW"},
    })
    res_dnd = client.post(
        "/api/v1/voice/agent/respond",
        content=body_dnd,
        headers=_signed_headers(company_id, body_dnd),
    )
    assert res_dnd.status_code == 200
    d_dnd = res_dnd.json()
    assert d_dnd["voice_opt_out_detected"] is True
    assert d_dnd["should_end_call"] is True


def test_voice_stt_tts_capability_adapters_without_heavy_dependencies():
    company_id = "11111111-1111-1111-1111-111111111111"

    cap_res = client.get(
        "/api/v1/voice/capabilities",
        headers=_signed_headers(company_id, ""),
    )
    assert cap_res.status_code == 200
    caps = cap_res.json()
    assert caps["ok"] is True
    assert caps["mode"] == "SIMULATED_ONLY"
    assert caps["stt"]["provider"] == "WHISPER_LOCAL"
    assert set(caps["stt"]["supportedLanguages"]) == {"en", "ta"}
    assert caps["tts"]["provider"] == "PIPER_LOCAL"
    assert set(caps["tts"]["supportedLanguages"]) == {"en", "ta"}

    # Simulated transcript works cleanly in Tamil without heavy Whisper dependency
    stt_sim_body = json.dumps({
        "company_id": company_id,
        "language": "ta",
        "simulated_transcript": "வணக்கம், Adyar இல் வீடு வேண்டும்.",
    })
    stt_sim_res = client.post(
        "/api/v1/voice/stt/transcribe",
        content=stt_sim_body,
        headers=_signed_headers(company_id, stt_sim_body),
    )
    assert stt_sim_res.status_code == 200
    assert stt_sim_res.json()["status"] == "SIMULATED_TRANSCRIPT"
    assert stt_sim_res.json()["language"] == "ta"

    # Binary audio without Whisper installed degrades honestly with RUNTIME_UNAVAILABLE
    stt_raw_body = json.dumps({
        "company_id": company_id,
        "language": "en",
        "audio_base64": "UklGRiQAAABXQVZF",
    })
    stt_raw_res = client.post(
        "/api/v1/voice/stt/transcribe",
        content=stt_raw_body,
        headers=_signed_headers(company_id, stt_raw_body),
    )
    assert stt_raw_res.status_code == 200
    assert stt_raw_res.json()["ok"] is False
    assert stt_raw_res.json()["status"] in ("RUNTIME_UNAVAILABLE", "NOT_ENABLED_IN_STAGE6")

    # TTS probe returns structured fallback status
    tts_body = json.dumps({
        "company_id": company_id,
        "language": "en",
        "text": "Hello from EstateAI voice advisor.",
    })
    tts_res = client.post(
        "/api/v1/voice/tts/synthesize",
        content=tts_body,
        headers=_signed_headers(company_id, tts_body),
    )
    assert tts_res.status_code == 200
    assert tts_res.json()["status"] in ("SIMULATED_TEXT_ONLY", "NOT_ENABLED_IN_STAGE6")
    assert tts_res.json()["language"] == "en"

