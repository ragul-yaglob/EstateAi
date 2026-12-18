from typing import TypedDict
from langgraph.graph import END, START, StateGraph


class FoundationState(TypedDict):
    company_id: str
    task: str
    validated: bool
    status: str


def validate_tenant_step(state: FoundationState) -> FoundationState:
    has_company = bool(state.get("company_id", "").strip())
    return {
        **state,
        "validated": has_company,
        "status": "tenant_bound" if has_company else "rejected_missing_tenant",
    }


def build_foundation_graph():
    """Minimal Stage 1 LangGraph state machine verifying orchestration & tenant binding."""
    graph = StateGraph(FoundationState)
    graph.add_node("validate_tenant", validate_tenant_step)
    graph.add_edge(START, "validate_tenant")
    graph.add_edge("validate_tenant", END)
    return graph.compile()
