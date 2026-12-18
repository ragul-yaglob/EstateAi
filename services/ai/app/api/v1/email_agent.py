from typing import Any
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from app.core.security import require_internal_service_auth
from app.workflows.email_agent import build_email_agent_graph

router = APIRouter()
_email_graph = build_email_agent_graph()


class EmailLeadSnapshot(BaseModel):
    id: str
    full_name: str
    email: str | None = None
    phone: str | None = None
    status: str = "NEW"
    intent: str = "BUY"
    budget_min: float | None = None
    budget_max: float | None = None
    preferred_location: str | None = None
    preferred_property_type: str | None = None
    preferred_bhk: int | None = None
    purchase_timeline: str | None = None


class EmailPropertySnapshot(BaseModel):
    id: str
    title: str
    location: str
    property_type: str
    bhk: int | None = None
    price: float | None = None
    status: str = "AVAILABLE"


class EmailAgentRequest(BaseModel):
    company_id: str
    company_name: str
    conversation_id: str
    subject: str = Field(..., min_length=1, max_length=240)
    body_text: str = Field(..., min_length=1, max_length=8000)
    sender_name: str | None = None
    lead: EmailLeadSnapshot
    recent_messages: list[dict[str, Any]] = Field(default_factory=list)
    available_properties: list[EmailPropertySnapshot] = Field(default_factory=list)


@router.post("/api/v1/email/agent/respond", tags=["email-agent"])
async def run_email_agent(
    payload: EmailAgentRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    if payload.company_id != auth["company_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant mismatch between signed header and request payload.",
        )

    result = await _email_graph.ainvoke(
        {
            "company_id": payload.company_id,
            "company_name": payload.company_name,
            "subject": payload.subject,
            "body_text": payload.body_text,
            "sender_name": payload.sender_name,
            "lead": payload.lead.model_dump(),
            "recent_messages": payload.recent_messages,
            "available_properties": [p.model_dump() for p in payload.available_properties],
            "extracted_updates": {},
            "matched_properties": [],
            "thread_summary": "",
            "escalate_to_human": False,
            "handover_reason": None,
            "schedule_follow_up": None,
            "draft_subject": "",
            "draft_body": "",
            "requires_human_approval": True,
            "used_ollama": False,
        }
    )

    return {
        "ok": True,
        "draft_subject": result["draft_subject"],
        "draft_body": result["draft_body"],
        "thread_summary": result["thread_summary"],
        "requires_human_approval": result["requires_human_approval"],
        "extracted_updates": result["extracted_updates"],
        "recommended_property_ids": [p["id"] for p in result["matched_properties"]],
        "schedule_follow_up": result["schedule_follow_up"],
        "escalate_to_human": result["escalate_to_human"],
        "handover_reason": result["handover_reason"],
        "used_ollama": result["used_ollama"],
    }
