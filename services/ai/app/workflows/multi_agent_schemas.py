from typing import Any, Literal
from pydantic import BaseModel, Field

AllowedRole = Literal[
    "SUPER_ADMIN",
    "COMPANY_OWNER",
    "COMPANY_ADMIN",
    "SALES_MANAGER",
    "SALES_REP",
]

AllowedToolName = Literal[
    "update_lead_requirements",
    "link_property_interest",
    "create_follow_up_suggestion",
    "propose_site_visit",
    "send_channel_reply_draft",
    "escalate_to_human",
]


class AuthorizedLeadSnapshot(BaseModel):
    id: str
    company_id: str | None = None
    full_name: str = "Customer"
    status: str = "NEW"
    priority: str = "MEDIUM"
    intent: str | None = None
    budget_min: float | None = None
    budget_max: float | None = None
    preferred_location: str | None = None
    preferred_property_type: str | None = None
    preferred_bhk: int | None = None
    purchase_timeline: str | None = None
    assigned_to_user_id: str | None = None
    whatsapp_opt_in: bool = True
    email_opt_in: bool = True
    voice_opt_in: bool = False
    voice_dnd: bool = False
    inbound_replies_count: int = 0
    outbound_attempts_count: int = 0
    voice_calls_answered: int = 0
    days_since_last_activity: int | None = None


class AuthorizedPropertySnapshot(BaseModel):
    id: str
    company_id: str | None = None
    title: str
    location: str
    property_type: str
    bhk: int | None = None
    price: float | None = None
    status: str = "AVAILABLE"
    highlights: list[str] = Field(default_factory=list)
    hybrid_score: float | None = None


class AuthorizedKnowledgeSnippet(BaseModel):
    chunk_id: str
    document_id: str
    title: str
    chunk_text: str = Field(..., max_length=600)
    rank: float = 0.0


class ToolCallProposal(BaseModel):
    tool_name: AllowedToolName
    arguments: dict[str, Any] = Field(default_factory=dict)
    requires_approval: bool = True
    reason: str = ""


class LeadQualificationResult(BaseModel):
    verified_crm: dict[str, Any] = Field(default_factory=dict)
    customer_claimed: dict[str, Any] = Field(default_factory=dict)
    extracted_updates: dict[str, Any] = Field(default_factory=dict)
    field_confidences: dict[str, float] = Field(default_factory=dict)
    overall_confidence: float = 0.0
    missing_fields: list[str] = Field(default_factory=list)
    active_language: Literal["en", "ta"] = "en"
    follow_up_question: str = ""


class GroundedPropertyMatch(BaseModel):
    property_id: str
    title: str
    location: str
    property_type: str
    bhk: int | None = None
    price: float | None = None
    status: Literal["AVAILABLE"] = "AVAILABLE"
    match_score: int = 0
    match_reasons: list[str] = Field(default_factory=list)


class PropertyRecommendationResult(BaseModel):
    recommendations: list[GroundedPropertyMatch] = Field(default_factory=list)
    no_exact_match_reason: str | None = None


class FollowUpPlanResult(BaseModel):
    recommended_channel: Literal["WHATSAPP", "EMAIL", "CALL", "TASK_ONLY"]
    recommended_delay_hours: int = 24
    priority: Literal["LOW", "MEDIUM", "HIGH", "URGENT"] = "MEDIUM"
    reason: str
    blocked_by_opt_out: bool = False
    requires_approval: bool = True


class AppointmentPlanResult(BaseModel):
    site_visit_requested: bool = False
    recommended_property_id: str | None = None
    suggested_slots: list[str] = Field(default_factory=list)
    visit_notes: str = ""
    creates_actual_booking: Literal[False] = False
    requires_approval: Literal[True] = True


class SupervisorTurnRequest(BaseModel):
    company_id: str
    company_name: str
    actor_user_id: str
    actor_role: AllowedRole = "COMPANY_ADMIN"
    idempotency_key: str = Field(..., min_length=4, max_length=180)
    channel: Literal["WHATSAPP", "EMAIL", "VOICE"] = "WHATSAPP"
    thread_id: str = Field(..., min_length=1, max_length=180)
    message_text: str = Field(..., min_length=1, max_length=4000)
    active_language: Literal["en", "ta"] = "en"
    allow_ollama: bool = True
    model_name: str | None = None
    lead: AuthorizedLeadSnapshot
    customer_claimed_memory: dict[str, Any] = Field(default_factory=dict)
    recent_turns: list[dict[str, Any]] = Field(default_factory=list)
    available_properties: list[AuthorizedPropertySnapshot] = Field(default_factory=list)
    knowledge_snippets: list[AuthorizedKnowledgeSnippet] = Field(default_factory=list)
    available_visit_slots: list[str] = Field(default_factory=list)


class SupervisorTurnResponse(BaseModel):
    company_id: str
    idempotency_key: str
    active_language: Literal["en", "ta"]
    routed_agents: list[str] = Field(default_factory=list)
    reply_text: str
    requires_human_approval: bool = True
    escalate_to_human: bool = False
    handover_reason: str | None = None
    prompt_injection_detected: bool = False
    execution_mode: Literal["OLLAMA", "DETERMINISTIC_FALLBACK"] = "DETERMINISTIC_FALLBACK"
    model_used: str | None = None
    qualification: LeadQualificationResult
    recommendations: PropertyRecommendationResult
    follow_up_plan: FollowUpPlanResult
    appointment_plan: AppointmentPlanResult
    tool_proposals: list[ToolCallProposal] = Field(default_factory=list)


class LeadScoreRequest(BaseModel):
    company_id: str
    actor_user_id: str
    actor_role: AllowedRole = "SALES_REP"
    idempotency_key: str = Field(..., min_length=4, max_length=180)
    lead: AuthorizedLeadSnapshot
    available_properties: list[AuthorizedPropertySnapshot] = Field(default_factory=list)


class LeadScoreFactor(BaseModel):
    category: Literal["FIT", "INTENT", "ENGAGEMENT"]
    code: str
    points: int
    explanation: str


class LeadScoreResponse(BaseModel):
    company_id: str
    lead_id: str
    idempotency_key: str
    scoring_engine: Literal["DETERMINISTIC_V1"] = "DETERMINISTIC_V1"
    total_score: int = Field(..., ge=0, le=100)
    fit_score: int = Field(..., ge=0, le=100)
    engagement_score: int = Field(..., ge=0, le=100)
    intent_score: int = Field(..., ge=0, le=100)
    temperature: Literal["HOT", "WARM", "COLD"]
    factors: list[LeadScoreFactor] = Field(default_factory=list)
    explanations: list[str] = Field(default_factory=list)


class SalesIntelligenceRequest(BaseModel):
    company_id: str
    actor_user_id: str
    actor_role: AllowedRole = "SALES_REP"
    idempotency_key: str = Field(..., min_length=4, max_length=180)
    allow_ollama: bool = True
    model_name: str | None = None
    lead: AuthorizedLeadSnapshot
    recent_activities: list[dict[str, Any]] = Field(default_factory=list)
    recent_communications: list[dict[str, Any]] = Field(default_factory=list)
    available_properties: list[AuthorizedPropertySnapshot] = Field(default_factory=list)
    knowledge_snippets: list[AuthorizedKnowledgeSnippet] = Field(default_factory=list)


class SalesIntelligenceResponse(BaseModel):
    company_id: str
    lead_id: str
    idempotency_key: str
    execution_mode: Literal["OLLAMA", "DETERMINISTIC_FALLBACK"] = "DETERMINISTIC_FALLBACK"
    model_used: str | None = None
    summary: str
    qualification_gaps: list[str] = Field(default_factory=list)
    objections_detected: list[str] = Field(default_factory=list)
    recommended_properties: list[GroundedPropertyMatch] = Field(default_factory=list)
    next_best_actions: list[str] = Field(default_factory=list)
    citations: list[str] = Field(default_factory=list)


class ManagerAssistantRequest(BaseModel):
    company_id: str
    actor_user_id: str
    actor_role: AllowedRole
    idempotency_key: str = Field(..., min_length=4, max_length=180)
    question: str = Field(..., min_length=2, max_length=2000)
    allow_ollama: bool = True
    model_name: str | None = None
    authorized_metrics: dict[str, Any] = Field(default_factory=dict)
    knowledge_snippets: list[AuthorizedKnowledgeSnippet] = Field(default_factory=list)


class ManagerAssistantResponse(BaseModel):
    company_id: str
    idempotency_key: str
    execution_mode: Literal["OLLAMA", "DETERMINISTIC_FALLBACK"] = "DETERMINISTIC_FALLBACK"
    model_used: str | None = None
    prompt_injection_detected: bool = False
    answer: str
    cited_metric_keys: list[str] = Field(default_factory=list)
    recommended_management_actions: list[str] = Field(default_factory=list)
