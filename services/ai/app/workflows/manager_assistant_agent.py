from typing import Any, TypedDict
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from app.services.agent_safety import (
    build_bounded_prompt,
    detect_prompt_injection,
    redact_pii_python,
    try_ollama_structured_json,
    wrap_untrusted_text,
)
from app.services.ollama_client import OllamaClient
from app.workflows.multi_agent_schemas import ManagerAssistantResponse

MANAGER_ALLOWED_ROLES = {"SUPER_ADMIN", "COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER"}


class _ManagerLlmAnswer(BaseModel):
    answer: str = Field(..., min_length=1, max_length=1600)
    cited_metric_keys: list[str] = Field(default_factory=list)
    recommended_management_actions: list[str] = Field(default_factory=list, max_length=4)


class ManagerAssistantState(TypedDict):
    company_id: str
    actor_user_id: str
    actor_role: str
    idempotency_key: str
    question: str
    allow_ollama: bool
    model_name: str | None
    authorized_metrics: dict[str, Any]
    knowledge_snippets: list[dict[str, Any]]
    prompt_injection_detected: bool
    result: dict[str, Any]


def _guard_manager_role_node(state: ManagerAssistantState) -> ManagerAssistantState:
    if state["actor_role"] not in MANAGER_ALLOWED_ROLES:
        raise PermissionError(
            f"Role {state['actor_role']} lacks ai_agents:insights permission for Manager Assistant."
        )
    injected, _hits = detect_prompt_injection(state.get("question", ""))
    for snip in state.get("knowledge_snippets", [])[:3]:
        s_inj, _ = detect_prompt_injection(str(snip.get("chunk_text", "")))
        if s_inj:
            injected = True
    return {**state, "prompt_injection_detected": injected}


async def _answer_manager_query_node(
    state: ManagerAssistantState,
    ollama_client: OllamaClient | None = None,
) -> ManagerAssistantState:
    metrics = state.get("authorized_metrics", {})
    allowed_metric_keys = set(metrics.keys())

    if state.get("prompt_injection_detected"):
        res = ManagerAssistantResponse(
            company_id=state["company_id"],
            idempotency_key=state["idempotency_key"],
            execution_mode="DETERMINISTIC_FALLBACK",
            prompt_injection_detected=True,
            answer=(
                "Query rejected by security policy: prompt-injection or unauthorized cross-tenant/SQL "
                "directive detected. Ask questions strictly about your authorized company metrics."
            ),
            cited_metric_keys=[],
            recommended_management_actions=[],
        )
        return {**state, "result": res.model_dump()}

    if not metrics:
        res = ManagerAssistantResponse(
            company_id=state["company_id"],
            idempotency_key=state["idempotency_key"],
            execution_mode="DETERMINISTIC_FALLBACK",
            prompt_injection_detected=False,
            answer=(
                "No authorized company metrics were supplied for this query. EstateAI will not "
                "estimate or fabricate pipeline, conversion, or revenue figures."
            ),
            cited_metric_keys=[],
            recommended_management_actions=["Verify dashboard/workflow aggregates are populated for this tenant."],
        )
        return {**state, "result": res.model_dump()}

    cited_keys = sorted(allowed_metric_keys)[:10]
    metric_summary_parts = [f"{k}={metrics[k]}" for k in cited_keys]
    det_answer = f"Authorized tenant metrics snapshot: {', '.join(metric_summary_parts)}."
    det_actions: list[str] = []
    if isinstance(metrics.get("overdueFollowUps"), (int, float)) and metrics["overdueFollowUps"] > 0:
        det_actions.append("Prioritize overdue follow-ups with sales representatives.")
    if isinstance(metrics.get("pendingApprovals"), (int, float)) and metrics["pendingApprovals"] > 0:
        det_actions.append("Review pending workflow approvals before expiration.")

    exec_mode = "DETERMINISTIC_FALLBACK"
    model_used: str | None = None
    answer = det_answer
    actions = det_actions

    if state.get("allow_ollama", True):
        prompt = build_bounded_prompt(
            (
                "You are an EstateAI executive operations assistant. Answer strictly in JSON "
                '{"answer": string, "cited_metric_keys": string[], "recommended_management_actions": string[]}. '
                "Cite ONLY metric keys from the provided JSON. NEVER invent revenue, counts, or other tenants' data."
            ),
            [
                f"Authorized Company Metrics: {metrics}",
                wrap_untrusted_text("manager_question", state["question"], 1200),
            ],
        )
        llm_out, llm_meta = await try_ollama_structured_json(
            prompt=prompt,
            response_model=_ManagerLlmAnswer,
            allow_ollama=True,
            model_name=state.get("model_name"),
            ollama_client=ollama_client,
        )
        if llm_out is not None:
            valid_cited = [k for k in llm_out.cited_metric_keys if k in allowed_metric_keys]
            answer = llm_out.answer
            cited_keys = valid_cited or cited_keys
            if llm_out.recommended_management_actions:
                actions = llm_out.recommended_management_actions
            exec_mode = llm_meta["execution_mode"]
            model_used = llm_meta["model_used"]

    res = ManagerAssistantResponse(
        company_id=state["company_id"],
        idempotency_key=state["idempotency_key"],
        execution_mode=exec_mode,  # type: ignore[arg-type]
        model_used=model_used,
        prompt_injection_detected=False,
        answer=redact_pii_python(answer),
        cited_metric_keys=cited_keys,
        recommended_management_actions=[redact_pii_python(a, 300) for a in actions[:4]],
    )
    return {**state, "result": res.model_dump()}


def build_manager_assistant_graph(ollama_client: OllamaClient | None = None):
    graph = StateGraph(ManagerAssistantState)

    async def answer_wrapper(st: ManagerAssistantState) -> ManagerAssistantState:
        return await _answer_manager_query_node(st, ollama_client=ollama_client)

    graph.add_node("guard_role", _guard_manager_role_node)
    graph.add_node("answer", answer_wrapper)
    graph.add_edge(START, "guard_role")
    graph.add_edge("guard_role", "answer")
    graph.add_edge("answer", END)
    return graph.compile()
