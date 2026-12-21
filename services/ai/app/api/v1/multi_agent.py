from typing import Any
from fastapi import APIRouter, Depends, HTTPException, status
from app.core.security import require_internal_service_auth
from app.services.ollama_client import OllamaClient
from app.workflows.lead_scoring_agent import build_lead_scoring_graph
from app.workflows.manager_assistant_agent import build_manager_assistant_graph
from app.workflows.multi_agent_schemas import (
    LeadScoreRequest,
    ManagerAssistantRequest,
    SalesIntelligenceRequest,
    SupervisorTurnRequest,
)
from app.workflows.sales_intelligence_agent import build_sales_intelligence_graph
from app.workflows.supervisor_agent import build_supervisor_agent_graph

router = APIRouter()

_supervisor_graph = build_supervisor_agent_graph()
_scoring_graph = build_lead_scoring_graph()
_sales_intel_graph = build_sales_intelligence_graph()
_manager_assistant_graph = build_manager_assistant_graph()


def _assert_tenant_and_actor(
    *,
    payload_company_id: str,
    payload_actor_user_id: str,
    auth: dict[str, str],
    properties: list[Any] | None = None,
    lead_company_id: str | None = None,
) -> None:
    if payload_company_id != auth["company_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant mismatch between signed header and request payload.",
        )
    if payload_actor_user_id != auth["actor_user_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Actor mismatch between signed header and request payload.",
        )
    if lead_company_id is not None and lead_company_id != payload_company_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cross-tenant lead snapshot rejected.",
        )
    if properties:
        for prop in properties:
            if getattr(prop, "company_id", None) not in (None, payload_company_id):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Cross-tenant property snapshot rejected.",
                )


def _assert_sales_rep_lead_scope(actor_role: str, actor_user_id: str, lead: Any) -> None:
    if actor_role == "SALES_REP" and getattr(lead, "assigned_to_user_id", None) != actor_user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="SALES_REP cannot invoke AI assistance on an unassigned lead.",
        )


@router.get("/api/v1/agents/capabilities", tags=["ai-agents"])
async def get_agents_capabilities(
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    client = OllamaClient()
    ollama_status = await client.check_availability()
    models = await client.list_models() if ollama_status.get("reachable") else []
    return {
        "ok": True,
        "company_id": auth["company_id"],
        "ollama": {**ollama_status, "models": models},
        "embeddings": {
            "available": False,
            "reason": "Stage 9 deferred: Sentence Transformers & PyTorch intentionally not installed; PostgreSQL FTS + deterministic retrieval active.",
        },
        "agents": [
            "CUSTOMER_CONVERSATION",
            "LEAD_QUALIFICATION",
            "PROPERTY_RECOMMENDATION",
            "FOLLOW_UP",
            "APPOINTMENT",
            "LEAD_SCORING",
            "SALES_INTELLIGENCE",
            "MANAGER_ASSISTANT",
        ],
    }


@router.post("/api/v1/agents/supervisor/turn", tags=["ai-agents"])
async def run_supervisor_turn(
    payload: SupervisorTurnRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    _assert_tenant_and_actor(
        payload_company_id=payload.company_id,
        payload_actor_user_id=payload.actor_user_id,
        auth=auth,
        properties=payload.available_properties,
        lead_company_id=payload.lead.company_id,
    )
    _assert_sales_rep_lead_scope(payload.actor_role, payload.actor_user_id, payload.lead)

    result = await _supervisor_graph.ainvoke(
        {
            "company_id": payload.company_id,
            "company_name": payload.company_name,
            "actor_user_id": payload.actor_user_id,
            "actor_role": payload.actor_role,
            "idempotency_key": payload.idempotency_key,
            "channel": payload.channel,
            "thread_id": payload.thread_id,
            "message_text": payload.message_text,
            "active_language": payload.active_language,
            "allow_ollama": payload.allow_ollama,
            "model_name": payload.model_name,
            "lead": payload.lead.model_dump(),
            "customer_claimed": payload.customer_claimed_memory,
            "recent_turns": payload.recent_turns,
            "available_properties": [p.model_dump() for p in payload.available_properties],
            "knowledge_snippets": [k.model_dump() for k in payload.knowledge_snippets],
            "available_visit_slots": payload.available_visit_slots,
            "prompt_injection_detected": False,
            "injection_hits": [],
            "routed_agents": [],
            "qualification": {},
            "recommendations": {},
            "follow_up_plan": {},
            "appointment_plan": {},
            "escalate_to_human": False,
            "handover_reason": None,
            "response": {},
        }
    )
    return {"ok": True, **result["response"]}


@router.post("/api/v1/agents/lead-score", tags=["ai-agents"])
async def run_lead_scoring(
    payload: LeadScoreRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    _assert_tenant_and_actor(
        payload_company_id=payload.company_id,
        payload_actor_user_id=payload.actor_user_id,
        auth=auth,
        properties=payload.available_properties,
        lead_company_id=payload.lead.company_id,
    )
    _assert_sales_rep_lead_scope(payload.actor_role, payload.actor_user_id, payload.lead)

    result = await _scoring_graph.ainvoke(
        {
            "company_id": payload.company_id,
            "idempotency_key": payload.idempotency_key,
            "lead": payload.lead.model_dump(),
            "available_properties": [p.model_dump() for p in payload.available_properties],
            "result": {},
        }
    )
    return {"ok": True, **result["result"]}


@router.post("/api/v1/agents/sales-intelligence", tags=["ai-agents"])
async def run_sales_intelligence(
    payload: SalesIntelligenceRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    _assert_tenant_and_actor(
        payload_company_id=payload.company_id,
        payload_actor_user_id=payload.actor_user_id,
        auth=auth,
        properties=payload.available_properties,
        lead_company_id=payload.lead.company_id,
    )
    _assert_sales_rep_lead_scope(payload.actor_role, payload.actor_user_id, payload.lead)

    try:
        result = await _sales_intel_graph.ainvoke(
            {
                "company_id": payload.company_id,
                "actor_user_id": payload.actor_user_id,
                "actor_role": payload.actor_role,
                "idempotency_key": payload.idempotency_key,
                "allow_ollama": payload.allow_ollama,
                "model_name": payload.model_name,
                "lead": payload.lead.model_dump(),
                "recent_activities": payload.recent_activities,
                "recent_communications": payload.recent_communications,
                "available_properties": [p.model_dump() for p in payload.available_properties],
                "result": {},
            }
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc

    return {"ok": True, **result["result"]}


@router.post("/api/v1/agents/manager-assistant", tags=["ai-agents"])
async def run_manager_assistant(
    payload: ManagerAssistantRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    _assert_tenant_and_actor(
        payload_company_id=payload.company_id,
        payload_actor_user_id=payload.actor_user_id,
        auth=auth,
    )
    try:
        result = await _manager_assistant_graph.ainvoke(
            {
                "company_id": payload.company_id,
                "actor_user_id": payload.actor_user_id,
                "actor_role": payload.actor_role,
                "idempotency_key": payload.idempotency_key,
                "question": payload.question,
                "allow_ollama": payload.allow_ollama,
                "model_name": payload.model_name,
                "authorized_metrics": payload.authorized_metrics,
                "knowledge_snippets": [k.model_dump() for k in payload.knowledge_snippets],
                "prompt_injection_detected": False,
                "result": {},
            }
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc

    return {"ok": True, **result["result"]}
