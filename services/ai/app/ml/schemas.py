from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator, model_validator

FEATURE_SCHEMA_VERSION = "FEAT_V1"
EMBEDDING_DIMENSION = 384
MAX_TRAINING_ROWS = 5000
MAX_PREDICT_BATCH = 100
MAX_EMBEDDING_BATCH = 50
MAX_EMBEDDING_TEXT_CHARS = 2000

MlCandidateOutcome = Literal[
    "INSUFFICIENT_DATA",
    "REJECTED_INSUFFICIENT_EVIDENCE",
    "REJECTED_VALIDATION",
    "PRELIMINARY_CANDIDATE",
    "VALIDATED",
]

MlModelFamily = Literal[
    "SKLEARN_LINEAR_JSON_V1",
    "LIGHTGBM_TEXT_V1",
]

# Tier 1 maximum 12 strictly non-PII numeric/engagement features
TIER1_APPROVED_FEATURES: tuple[str, ...] = (
    "lead_age_days",
    "outbound_messages_7d",
    "inbound_replies_7d",
    "inbound_replies_30d",
    "email_opens_30d",
    "email_clicks_30d",
    "voice_calls_answered_30d",
    "voice_calls_missed_30d",
    "voice_qualified_calls_30d",
    "followups_completed_30d",
    "property_interests_count",
    "site_visit_activity_count",
)

TIER2_EXTRA_NUMERIC_AND_BOOL_FEATURES: tuple[str, ...] = (
    "followups_overdue_at_cutoff",
    "activities_count_30d",
    "days_since_last_inbound",
    "has_budget_range",
    "has_preferred_location",
    "has_purchase_timeline",
    "whatsapp_opt_in",
    "email_opt_in",
    "voice_opt_in",
    "preferred_bhk",
)

CATEGORICAL_VOCAB: dict[str, tuple[str, ...]] = {
    "lead_source": (
        "WEBSITE",
        "WHATSAPP",
        "EMAIL",
        "VOICE_CALL",
        "REFERRAL",
        "SOCIAL_MEDIA",
        "PORTAL",
        "WALK_IN",
        "MANUAL",
    ),
    "lead_intent": ("BUY", "RENT", "INVEST"),
    "lead_priority": ("LOW", "MEDIUM", "HIGH", "URGENT"),
    "preferred_property_type": ("APARTMENT", "VILLA", "PLOT", "COMMERCIAL", "PENTHOUSE"),
    "budget_midpoint_bucket": (
        "UNSPECIFIED",
        "UNDER_25L",
        "25L_TO_50L",
        "50L_TO_1CR",
        "1CR_TO_2CR",
        "OVER_2CR",
    ),
}

FORBIDDEN_FEATURE_KEYS: frozenset[str] = frozenset(
    {
        "phone",
        "email",
        "full_name",
        "fullname",
        "notes",
        "aadhaar",
        "pan",
        "password",
        "token",
        "secret",
        "status",
        "converted_at",
        "lost_at",
        "qualified_at",
        "future_outcome",
    }
)


def assert_clean_feature_dict(features: dict[str, Any]) -> dict[str, Any]:
    lowered = {str(k).lower() for k in features.keys()}
    forbidden_hits = sorted(FORBIDDEN_FEATURE_KEYS.intersection(lowered))
    if forbidden_hits:
        raise ValueError(
            f"Forbidden or leakage-prone feature keys rejected: {', '.join(forbidden_hits)}"
        )
    return features


class MlFeatureSample(BaseModel):
    company_id: str = Field(..., min_length=32, max_length=64)
    lead_id: str = Field(..., min_length=1, max_length=64)
    cutoff_at: datetime
    feature_schema_version: str = Field(default=FEATURE_SCHEMA_VERSION, max_length=32)
    features: dict[str, Any]
    label_converted: bool | None = None
    deterministic_prob: float | None = Field(default=None, ge=0.0, le=1.0)

    @field_validator("features")
    @classmethod
    def _validate_features(cls, val: dict[str, Any]) -> dict[str, Any]:
        return assert_clean_feature_dict(val)


class MlTrainRequest(BaseModel):
    company_id: str = Field(..., min_length=32, max_length=64)
    actor_user_id: str = Field(..., min_length=1, max_length=64)
    model_name: str = Field(default="lead_conversion", min_length=1, max_length=80)
    feature_schema_version: str = Field(default=FEATURE_SCHEMA_VERSION, max_length=32)
    samples: list[MlFeatureSample] = Field(..., min_length=1, max_length=MAX_TRAINING_ROWS)
    active_model_brier: float | None = Field(default=None, ge=0.0, le=1.0)
    n_bootstrap: int = Field(default=1000, ge=100, le=2000)

    @model_validator(mode="after")
    def _check_samples_tenant_and_labels(self) -> "MlTrainRequest":
        for sample in self.samples:
            if sample.company_id != self.company_id:
                raise ValueError("Cross-tenant sample detected inside training payload.")
            if sample.label_converted is None:
                raise ValueError("All training samples must provide explicit boolean label_converted.")
        return self


class MlSplitCounts(BaseModel):
    total: int
    positive: int
    negative: int


class MlValidationSummary(BaseModel):
    tier: Literal["TIER_0", "TIER_1", "TIER_2"]
    outcome: MlCandidateOutcome
    eligible_for_promotion: bool
    total_samples: MlSplitCounts
    train_split: MlSplitCounts | None = None
    calibration_split: MlSplitCounts | None = None
    holdout_split: MlSplitCounts | None = None
    roc_auc: float | None = None
    roc_auc_ci_low: float | None = None
    roc_auc_ci_high: float | None = None
    pr_auc: float | None = None
    pr_auc_ci_low: float | None = None
    pr_auc_ci_high: float | None = None
    holdout_prevalence: float | None = None
    pr_auc_normalized_gain: float | None = None
    brier_score: float | None = None
    deterministic_brier_score: float | None = None
    active_model_brier_score: float | None = None
    ece: float | None = None
    lift_top_20: float | None = None
    n_bootstrap: int = 1000
    rejection_reasons: list[str] = Field(default_factory=list)


class MlTrainResponse(BaseModel):
    ok: bool = True
    company_id: str
    model_name: str
    model_family: MlModelFamily | None = None
    outcome: MlCandidateOutcome
    eligible_for_promotion: bool
    feature_schema_version: str = FEATURE_SCHEMA_VERSION
    artifact_key: str | None = None
    artifact_sha256: str | None = None
    artifact_size_bytes: int | None = None
    schema_metadata: dict[str, Any] = Field(default_factory=dict)
    validation: MlValidationSummary
    training_time_ms: float = 0.0
    fallback_used: bool = False
    fallback_reason: str | None = None


class MlEvaluateRequest(BaseModel):
    company_id: str = Field(..., min_length=32, max_length=64)
    actor_user_id: str = Field(..., min_length=1, max_length=64)
    model_family: MlModelFamily
    artifact_key: str = Field(..., min_length=3, max_length=255)
    artifact_sha256: str = Field(..., pattern=r"^[a-f0-9]{64}$")
    schema_metadata: dict[str, Any] = Field(default_factory=dict)
    holdout_samples: list[MlFeatureSample] = Field(..., min_length=1, max_length=2000)
    active_model_brier: float | None = Field(default=None, ge=0.0, le=1.0)
    n_bootstrap: int = Field(default=1000, ge=100, le=2000)

    @model_validator(mode="after")
    def _check_tenant(self) -> "MlEvaluateRequest":
        for sample in self.holdout_samples:
            if sample.company_id != self.company_id:
                raise ValueError("Cross-tenant holdout sample rejected.")
            if sample.label_converted is None:
                raise ValueError("Evaluation holdout samples require label_converted.")
        return self


class MlVerifyArtifactRequest(BaseModel):
    company_id: str = Field(..., min_length=32, max_length=64)
    actor_user_id: str = Field(..., min_length=1, max_length=64)
    model_family: MlModelFamily
    artifact_key: str = Field(..., min_length=3, max_length=255)
    expected_sha256: str = Field(..., pattern=r"^[a-f0-9]{64}$")


class MlVerifyArtifactResponse(BaseModel):
    ok: bool = True
    verified: bool
    model_family: MlModelFamily
    artifact_key: str
    actual_sha256: str | None = None
    size_bytes: int | None = None
    failure_reason: str | None = None


class MlMetadataResponse(BaseModel):
    ok: bool = True
    verified: bool
    company_id: str
    model_family: MlModelFamily
    artifact_key: str
    size_bytes: int | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)
    failure_reason: str | None = None


class MlPredictItem(BaseModel):
    lead_id: str
    cutoff_at: datetime
    features: dict[str, Any]
    deterministic_fallback_score: float | None = Field(default=None, ge=0.0, le=100.0)

    @field_validator("features")
    @classmethod
    def _validate_features(cls, val: dict[str, Any]) -> dict[str, Any]:
        return assert_clean_feature_dict(val)


class MlPredictRequest(BaseModel):
    company_id: str = Field(..., min_length=32, max_length=64)
    actor_user_id: str = Field(..., min_length=1, max_length=64)
    feature_schema_version: str = Field(default=FEATURE_SCHEMA_VERSION, max_length=32)
    model_version_id: str | None = None
    model_family: MlModelFamily | None = None
    artifact_key: str | None = Field(default=None, max_length=255)
    expected_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    schema_metadata: dict[str, Any] = Field(default_factory=dict)
    items: list[MlPredictItem] = Field(..., min_length=1, max_length=MAX_PREDICT_BATCH)


class MlAttributionItem(BaseModel):
    feature: str
    contribution: float
    direction: Literal["INCREASES_PROBABILITY", "DECREASES_PROBABILITY", "NEUTRAL"]


class MlLeadPredictionResult(BaseModel):
    lead_id: str
    conversion_probability: float | None = Field(default=None, ge=0.0, le=1.0)
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    confidence_low: float | None = Field(default=None, ge=0.0, le=1.0)
    confidence_high: float | None = Field(default=None, ge=0.0, le=1.0)
    model_version_id: str | None = None
    feature_schema_version: str = FEATURE_SCHEMA_VERSION
    prediction_timestamp: datetime
    prediction_status: Literal["ML_PREDICTED", "FALLBACK_DETERMINISTIC"]
    fallback_reason: str | None = None
    attribution: list[MlAttributionItem] = Field(default_factory=list)


class MlPredictResponse(BaseModel):
    ok: bool = True
    company_id: str
    verified_artifact: bool
    fallback_used: bool
    fallback_reason: str | None = None
    latency_ms: float = 0.0
    predictions: list[MlLeadPredictionResult]


class MlEmbedItem(BaseModel):
    item_id: str = Field(..., min_length=1, max_length=128)
    text: str = Field(..., min_length=1, max_length=MAX_EMBEDDING_TEXT_CHARS)


class MlEmbedRequest(BaseModel):
    company_id: str = Field(..., min_length=32, max_length=64)
    actor_user_id: str = Field(..., min_length=1, max_length=64)
    scope: Literal["PROPERTY", "KNOWLEDGE_CHUNK"]
    items: list[MlEmbedItem] = Field(..., min_length=1, max_length=MAX_EMBEDDING_BATCH)
    allow_download: bool = Field(default=False)


class MlEmbeddedVector(BaseModel):
    item_id: str
    content_hash: str
    sanitized_char_count: int
    embedding: list[float] | None = None


class MlEmbedResponse(BaseModel):
    ok: bool = True
    company_id: str
    model_name: str
    version_tag: str
    dimension: int = EMBEDDING_DIMENSION
    available: bool
    model_files_verified: bool = False
    model_files_sha256: dict[str, str] = Field(default_factory=dict)
    vectors: list[MlEmbeddedVector] = Field(default_factory=list)
    latency_ms: float = 0.0
    fallback_reason: str | None = None
