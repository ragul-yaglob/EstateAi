from typing import Any
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from app.core.security import require_internal_service_auth
from app.services.stt_service import get_stt_capabilities, transcribe_audio
from app.services.tts_service import get_tts_capabilities, synthesize_speech
from app.workflows.voice_agent import build_voice_agent_graph

router = APIRouter()
_voice_graph = build_voice_agent_graph()


class VoicePropertySnapshot(BaseModel):
    id: str
    title: str
    location: str
    property_type: str
    bhk: int | None = None
    price: float | None = None
    status: str = "AVAILABLE"


class VoiceAgentTurnRequest(BaseModel):
    company_id: str
    company_name: str
    call_id: str
    agent_name: str = "Priya Voice Assistant"
    personality: str = "Professional, warm, concise real-estate advisor"
    business_info: str = ""
    instructions: str = ""
    configured_language: str = Field(default="BILINGUAL", pattern="^(EN|TA|BILINGUAL)$")
    active_language: str = Field(default="en", pattern="^(en|ta)$")
    turn_event: str = Field(default="SPEECH", pattern="^(SPEECH|INTERRUPTION|SILENCE)$")
    silence_count: int = Field(default=0, ge=0, le=10)
    silence_max_retries: int = Field(default=2, ge=1, le=5)
    utterance_text: str = Field(default="", max_length=4000)
    verified_crm: dict[str, Any] = Field(default_factory=dict)
    customer_claimed: dict[str, Any] = Field(default_factory=dict)
    recent_turns: list[dict[str, Any]] = Field(default_factory=list)
    available_properties: list[VoicePropertySnapshot] = Field(default_factory=list)


@router.post("/api/v1/voice/agent/respond", tags=["voice-agent"])
async def run_voice_agent_turn(
    payload: VoiceAgentTurnRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    if payload.company_id != auth["company_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant mismatch between signed header and request payload.",
        )

    result = await _voice_graph.ainvoke(
        {
            "company_id": payload.company_id,
            "company_name": payload.company_name,
            "agent_name": payload.agent_name,
            "personality": payload.personality,
            "business_info": payload.business_info,
            "instructions": payload.instructions,
            "configured_language": payload.configured_language,
            "active_language": payload.active_language,
            "turn_event": payload.turn_event,
            "silence_count": payload.silence_count,
            "silence_max_retries": payload.silence_max_retries,
            "utterance_text": payload.utterance_text,
            "verified_crm": payload.verified_crm,
            "customer_claimed": payload.customer_claimed,
            "recent_turns": payload.recent_turns,
            "available_properties": [p.model_dump() for p in payload.available_properties],
            "new_claimed_signals": {},
            "matched_properties": [],
            "qualified_from_call": False,
            "escalate_to_human": False,
            "handover_reason": None,
            "schedule_follow_up": None,
            "should_end_call": False,
            "voice_opt_out_detected": False,
            "call_summary": "",
            "reply_text": "",
            "used_ollama": False,
        }
    )

    return {
        "ok": True,
        "active_language": result["active_language"],
        "reply_text": result["reply_text"],
        "customer_claimed": result["customer_claimed"],
        "new_claimed_signals": result["new_claimed_signals"],
        "recommended_property_ids": [p["id"] for p in result["matched_properties"]],
        "qualified_from_call": result["qualified_from_call"],
        "escalate_to_human": result["escalate_to_human"],
        "handover_reason": result["handover_reason"],
        "schedule_follow_up": result["schedule_follow_up"],
        "should_end_call": result["should_end_call"],
        "silence_count": result["silence_count"],
        "voice_opt_out_detected": result["voice_opt_out_detected"],
        "call_summary": result["call_summary"],
        "used_ollama": result["used_ollama"],
    }


class VoiceSttRequest(BaseModel):
    company_id: str
    language: str = Field(default="en", pattern="^(en|ta)$")
    audio_base64: str | None = Field(default=None, max_length=2_000_000)
    simulated_transcript: str | None = Field(default=None, max_length=4000)


class VoiceTtsRequest(BaseModel):
    company_id: str
    language: str = Field(default="en", pattern="^(en|ta)$")
    text: str = Field(..., min_length=1, max_length=4000)


@router.get("/api/v1/voice/capabilities", tags=["voice-agent"])
async def voice_runtime_capabilities(
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    return {
        "ok": True,
        "company_id": auth["company_id"],
        "mode": "SIMULATED_ONLY",
        "stt": get_stt_capabilities(),
        "tts": get_tts_capabilities(),
    }


@router.post("/api/v1/voice/stt/transcribe", tags=["voice-agent"])
async def run_voice_stt_probe(
    payload: VoiceSttRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    if payload.company_id != auth["company_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant mismatch between signed header and request payload.",
        )
    return transcribe_audio(
        language=payload.language,
        audio_base64=payload.audio_base64,
        simulated_transcript=payload.simulated_transcript,
    )


@router.post("/api/v1/voice/tts/synthesize", tags=["voice-agent"])
async def run_voice_tts_probe(
    payload: VoiceTtsRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    if payload.company_id != auth["company_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant mismatch between signed header and request payload.",
        )
    return synthesize_speech(
        text=payload.text,
        language=payload.language,
    )

