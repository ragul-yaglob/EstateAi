from typing import Any
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from app.core.security import require_internal_service_auth
from app.workflows.whatsapp_agent import build_whatsapp_agent_graph

router = APIRouter()
_whatsapp_graph = build_whatsapp_agent_graph()


class LeadSnapshot(BaseModel):
    id: str
    full_name: str
    status: str = "NEW"
    intent: str = "BUY"
    budget_min: float | None = None
    budget_max: float | None = None
    preferred_location: str | None = None
    preferred_property_type: str | None = None
    preferred_bhk: int | None = None
    purchase_timeline: str | None = None


class PropertySnapshot(BaseModel):
    id: str
    title: str
    location: str
    property_type: str
    bhk: int | None = None
    price: float | None = None
    status: str = "AVAILABLE"


class WhatsAppAgentRequest(BaseModel):
    company_id: str
    company_name: str
    conversation_id: str
    message_text: str = Field(..., min_length=1, max_length=4000)
    lead: LeadSnapshot
    recent_messages: list[dict[str, Any]] = Field(default_factory=list)
    available_properties: list[PropertySnapshot] = Field(default_factory=list)


@router.post("/api/v1/whatsapp/agent/respond", tags=["whatsapp-agent"])
async def run_whatsapp_agent(
    payload: WhatsAppAgentRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    if payload.company_id != auth["company_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant mismatch between signed header and request payload.",
        )

    result = await _whatsapp_graph.ainvoke(
        {
            "company_id": payload.company_id,
            "company_name": payload.company_name,
            "message_text": payload.message_text,
            "lead": payload.lead.model_dump(),
            "recent_messages": payload.recent_messages,
            "available_properties": [p.model_dump() for p in payload.available_properties],
            "extracted_updates": {},
            "matched_properties": [],
            "escalate_to_human": False,
            "handover_reason": None,
            "schedule_follow_up": None,
            "reply_text": "",
            "used_ollama": False,
        }
    )

    return {
        "ok": True,
        "reply_text": result["reply_text"],
        "extracted_updates": result["extracted_updates"],
        "recommended_property_ids": [p["id"] for p in result["matched_properties"]],
        "schedule_follow_up": result["schedule_follow_up"],
        "escalate_to_human": result["escalate_to_human"],
        "handover_reason": result["handover_reason"],
        "used_ollama": result["used_ollama"],
    }
