-- EstateAI Stage 9 — Phase 1: ML & Deep Learning Database Foundation
-- Additive migration only. Preserves all Stage 1-8 tables, data, workflows, and DETERMINISTIC_V1 scoring.

-- 1. Enums
CREATE TYPE "AiEmbeddingScope" AS ENUM ('PROPERTY', 'KNOWLEDGE_CHUNK');
CREATE TYPE "AiEmbeddingIndexStatus" AS ENUM ('BUILDING', 'READY', 'ACTIVE', 'RETIRED', 'FAILED');
CREATE TYPE "AiMlModelFamily" AS ENUM ('LIGHTGBM_TEXT_V1', 'SKLEARN_LINEAR_JSON_V1', 'FORECAST_BASELINE_V1');
CREATE TYPE "AiMlModelStatus" AS ENUM ('TRAINING', 'CANDIDATE', 'INSUFFICIENT_DATA', 'REJECTED', 'ACTIVE', 'ROLLED_BACK', 'FAILED');
CREATE TYPE "AiPredictionPriority" AS ENUM ('IMMEDIATE_ATTENTION', 'HIGH', 'MEDIUM', 'LOW', 'INSUFFICIENT_DATA');
CREATE TYPE "AiPredictionCalibration" AS ENUM ('INSUFFICIENT_DATA', 'PRELIMINARY', 'VALIDATED');

-- 2. Tenant-safe composite unique constraints on parent tables + minimal embedding metadata on ai_knowledge_chunks
ALTER TABLE "properties"
    ADD CONSTRAINT "uq_properties_company_id" UNIQUE ("company_id", "id");

ALTER TABLE "leads"
    ADD CONSTRAINT "uq_leads_company_id" UNIQUE ("company_id", "id");

ALTER TABLE "ai_knowledge_chunks"
    ADD COLUMN "embedding_model" VARCHAR(120),
    ADD COLUMN "embedding_version" VARCHAR(64),
    ADD COLUMN "embedding_content_hash" VARCHAR(64),
    ADD COLUMN "embedded_at" TIMESTAMPTZ(6),
    ADD CONSTRAINT "uq_ai_knowledge_chunks_company_id" UNIQUE ("company_id", "id");

CREATE INDEX "idx_ai_knowledge_chunks_embed_ver"
    ON "ai_knowledge_chunks"("company_id", "embedding_version");

-- 3. Embedding Version Registry
CREATE TABLE "ai_embedding_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "scope" "AiEmbeddingScope" NOT NULL,
    "model_name" VARCHAR(120) NOT NULL,
    "version_tag" VARCHAR(64) NOT NULL,
    "dimension" INTEGER NOT NULL DEFAULT 384,
    "status" "AiEmbeddingIndexStatus" NOT NULL DEFAULT 'BUILDING',
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "expected_count" INTEGER NOT NULL DEFAULT 0,
    "completed_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(500),
    "activated_at" TIMESTAMPTZ(6),
    "retired_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_embedding_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_ai_embedding_versions_company_id" UNIQUE ("company_id", "id"),
    CONSTRAINT "uq_ai_embedding_versions_company_scope_model_ver" UNIQUE ("company_id", "scope", "model_name", "version_tag"),
    CONSTRAINT "chk_ai_embedding_versions_dimension" CHECK ("dimension" = 384),
    CONSTRAINT "chk_ai_embedding_versions_counts" CHECK ("expected_count" >= 0 AND "completed_count" >= 0 AND "failed_count" >= 0),
    CONSTRAINT "chk_ai_embedding_versions_active_status" CHECK ("is_active" = false OR "status" = 'ACTIVE'::"AiEmbeddingIndexStatus"),
    CONSTRAINT "ai_embedding_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_ai_embedding_versions_single_active"
    ON "ai_embedding_versions"("company_id", "scope")
    WHERE "is_active" = true;

CREATE INDEX "idx_ai_embedding_versions_company_scope_status"
    ON "ai_embedding_versions"("company_id", "scope", "status", "created_at" DESC);

-- 4. Property Embeddings (versioned, non-PII, AVAILABLE properties only during retrieval)
CREATE TABLE "ai_property_embeddings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "embedding_version_id" UUID NOT NULL,
    "content_hash" VARCHAR(64) NOT NULL,
    "embedding_text" TEXT NOT NULL,
    "embedding" vector(384),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "indexed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_property_embeddings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_ai_property_embeddings_ver_prop" UNIQUE ("company_id", "property_id", "embedding_version_id"),
    CONSTRAINT "ai_property_embeddings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_property_embeddings_company_property_fkey" FOREIGN KEY ("company_id", "property_id") REFERENCES "properties"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_property_embeddings_company_version_fkey" FOREIGN KEY ("company_id", "embedding_version_id") REFERENCES "ai_embedding_versions"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_ai_property_embeddings_company_ver_active"
    ON "ai_property_embeddings"("company_id", "embedding_version_id", "is_active");

CREATE INDEX "idx_ai_property_embeddings_hnsw"
    ON "ai_property_embeddings" USING hnsw ("embedding" vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

-- 5. Knowledge Chunk Embeddings (versioned multi-model isolation)
CREATE TABLE "ai_knowledge_chunk_embeddings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "chunk_id" UUID NOT NULL,
    "embedding_version_id" UUID NOT NULL,
    "content_hash" VARCHAR(64) NOT NULL,
    "embedding" vector(384),
    "indexed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_knowledge_chunk_embeddings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_ai_chunk_embeddings_ver_chunk" UNIQUE ("company_id", "chunk_id", "embedding_version_id"),
    CONSTRAINT "ai_knowledge_chunk_embeddings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_knowledge_chunk_embeddings_company_chunk_fkey" FOREIGN KEY ("company_id", "chunk_id") REFERENCES "ai_knowledge_chunks"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_knowledge_chunk_embeddings_company_version_fkey" FOREIGN KEY ("company_id", "embedding_version_id") REFERENCES "ai_embedding_versions"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_ai_chunk_embeddings_company_ver"
    ON "ai_knowledge_chunk_embeddings"("company_id", "embedding_version_id");

CREATE INDEX "idx_ai_chunk_embeddings_hnsw"
    ON "ai_knowledge_chunk_embeddings" USING hnsw ("embedding" vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

-- 6. Point-in-Time Leakage-Safe Lead Feature Snapshots (strictly numeric, boolean, coarse categorical; zero PII)
CREATE TABLE "ai_lead_feature_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "cutoff_at" TIMESTAMPTZ(6) NOT NULL,
    "feature_schema_version" VARCHAR(32) NOT NULL DEFAULT 'FEAT_V1',
    "lead_source" VARCHAR(40) NOT NULL,
    "lead_intent" VARCHAR(16) NOT NULL,
    "lead_priority" VARCHAR(16) NOT NULL,
    "preferred_property_type" VARCHAR(24),
    "preferred_bhk" SMALLINT,
    "has_budget_range" BOOLEAN NOT NULL DEFAULT false,
    "budget_midpoint_bucket" VARCHAR(32) NOT NULL DEFAULT 'UNSPECIFIED',
    "has_preferred_location" BOOLEAN NOT NULL DEFAULT false,
    "has_purchase_timeline" BOOLEAN NOT NULL DEFAULT false,
    "whatsapp_opt_in" BOOLEAN NOT NULL DEFAULT true,
    "email_opt_in" BOOLEAN NOT NULL DEFAULT true,
    "voice_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "lead_age_days" INTEGER NOT NULL DEFAULT 0,
    "outbound_messages_7d" INTEGER NOT NULL DEFAULT 0,
    "inbound_replies_7d" INTEGER NOT NULL DEFAULT 0,
    "inbound_replies_30d" INTEGER NOT NULL DEFAULT 0,
    "email_opens_30d" INTEGER NOT NULL DEFAULT 0,
    "email_clicks_30d" INTEGER NOT NULL DEFAULT 0,
    "voice_calls_answered_30d" INTEGER NOT NULL DEFAULT 0,
    "voice_calls_missed_30d" INTEGER NOT NULL DEFAULT 0,
    "voice_qualified_calls_30d" INTEGER NOT NULL DEFAULT 0,
    "followups_completed_30d" INTEGER NOT NULL DEFAULT 0,
    "followups_overdue_at_cutoff" INTEGER NOT NULL DEFAULT 0,
    "property_interests_count" INTEGER NOT NULL DEFAULT 0,
    "activities_count_30d" INTEGER NOT NULL DEFAULT 0,
    "days_since_last_inbound" INTEGER,
    "site_visit_activity_count" INTEGER NOT NULL DEFAULT 0,
    "features_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "label_converted" BOOLEAN,
    "label_horizon_days" INTEGER,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_lead_feature_snapshots_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_ai_lead_feature_snapshots_company_id" UNIQUE ("company_id", "id"),
    CONSTRAINT "uq_ai_lead_feature_snapshots_point" UNIQUE ("company_id", "lead_id", "cutoff_at", "feature_schema_version"),
    CONSTRAINT "chk_ai_lead_snapshots_non_negative" CHECK (
        "lead_age_days" >= 0 AND
        "outbound_messages_7d" >= 0 AND
        "inbound_replies_7d" >= 0 AND
        "inbound_replies_30d" >= 0 AND
        "email_opens_30d" >= 0 AND
        "email_clicks_30d" >= 0 AND
        "voice_calls_answered_30d" >= 0 AND
        "voice_calls_missed_30d" >= 0 AND
        "voice_qualified_calls_30d" >= 0 AND
        "followups_completed_30d" >= 0 AND
        "followups_overdue_at_cutoff" >= 0 AND
        "property_interests_count" >= 0 AND
        "activities_count_30d" >= 0 AND
        "site_visit_activity_count" >= 0
    ),
    CONSTRAINT "ai_lead_feature_snapshots_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_lead_feature_snapshots_company_lead_fkey" FOREIGN KEY ("company_id", "lead_id") REFERENCES "leads"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_ai_lead_snapshots_company_lead_cutoff"
    ON "ai_lead_feature_snapshots"("company_id", "lead_id", "cutoff_at" DESC);

CREATE INDEX "idx_ai_lead_snapshots_expires"
    ON "ai_lead_feature_snapshots"("expires_at");

-- 7. Model Registry & Artifact Integrity Metadata (trusted Next.js DB checksum + validation evidence)
CREATE TABLE "ai_model_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "model_name" VARCHAR(80) NOT NULL DEFAULT 'lead_conversion',
    "model_family" "AiMlModelFamily" NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "AiMlModelStatus" NOT NULL DEFAULT 'CANDIDATE',
    "calibration_tier" "AiPredictionCalibration" NOT NULL DEFAULT 'INSUFFICIENT_DATA',
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "feature_schema_version" VARCHAR(32) NOT NULL DEFAULT 'FEAT_V1',
    "artifact_path" VARCHAR(500),
    "artifact_sha256" VARCHAR(64),
    "artifact_size_bytes" BIGINT,
    "training_sample_count" INTEGER NOT NULL DEFAULT 0,
    "positive_sample_count" INTEGER NOT NULL DEFAULT 0,
    "negative_sample_count" INTEGER NOT NULL DEFAULT 0,
    "validation_sample_count" INTEGER NOT NULL DEFAULT 0,
    "holdout_sample_count" INTEGER NOT NULL DEFAULT 0,
    "holdout_positive_count" INTEGER NOT NULL DEFAULT 0,
    "holdout_negative_count" INTEGER NOT NULL DEFAULT 0,
    "metrics_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "feature_schema_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "promotion_notes" VARCHAR(500),
    "trained_at" TIMESTAMPTZ(6),
    "promoted_at" TIMESTAMPTZ(6),
    "rolled_back_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_model_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_ai_model_versions_company_id" UNIQUE ("company_id", "id"),
    CONSTRAINT "uq_ai_model_versions_company_name_ver" UNIQUE ("company_id", "model_name", "version_number"),
    CONSTRAINT "chk_ai_model_versions_number" CHECK ("version_number" >= 1),
    CONSTRAINT "chk_ai_model_versions_counts" CHECK (
        "training_sample_count" >= 0 AND
        "positive_sample_count" >= 0 AND
        "negative_sample_count" >= 0 AND
        "validation_sample_count" >= 0 AND
        "holdout_sample_count" >= 0 AND
        "holdout_positive_count" >= 0 AND
        "holdout_negative_count" >= 0
    ),
    CONSTRAINT "chk_ai_model_versions_active_status" CHECK ("is_active" = false OR "status" = 'ACTIVE'::"AiMlModelStatus"),
    CONSTRAINT "ai_model_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_ai_model_versions_single_active"
    ON "ai_model_versions"("company_id", "model_name")
    WHERE "is_active" = true;

CREATE INDEX "idx_ai_model_versions_company_status"
    ON "ai_model_versions"("company_id", "model_name", "status", "version_number" DESC);

-- 8. ML Lead Conversion & Intent Predictions (kept separate from Stage 8 DETERMINISTIC_V1 ai_lead_scores)
CREATE TABLE "ai_lead_predictions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "model_version_id" UUID,
    "feature_snapshot_id" UUID,
    "scoring_engine" VARCHAR(64) NOT NULL DEFAULT 'ML_CONVERSION_V1',
    "conversion_probability" DOUBLE PRECISION,
    "confidence_low" DOUBLE PRECISION,
    "confidence_high" DOUBLE PRECISION,
    "calibration_tier" "AiPredictionCalibration" NOT NULL DEFAULT 'INSUFFICIENT_DATA',
    "priority_band" "AiPredictionPriority" NOT NULL DEFAULT 'INSUFFICIENT_DATA',
    "predicted_intent" "LeadIntent",
    "drop_off_risk_score" DOUBLE PRECISION,
    "attribution_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "explanation_summary" VARCHAR(500),
    "predicted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_lead_predictions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_ai_lead_predictions_prob" CHECK ("conversion_probability" IS NULL OR ("conversion_probability" >= 0 AND "conversion_probability" <= 1)),
    CONSTRAINT "chk_ai_lead_predictions_ci_low" CHECK ("confidence_low" IS NULL OR ("confidence_low" >= 0 AND "confidence_low" <= 1)),
    CONSTRAINT "chk_ai_lead_predictions_ci_high" CHECK ("confidence_high" IS NULL OR ("confidence_high" >= 0 AND "confidence_high" <= 1)),
    CONSTRAINT "chk_ai_lead_predictions_dropoff" CHECK ("drop_off_risk_score" IS NULL OR ("drop_off_risk_score" >= 0 AND "drop_off_risk_score" <= 1)),
    CONSTRAINT "ai_lead_predictions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_lead_predictions_company_lead_fkey" FOREIGN KEY ("company_id", "lead_id") REFERENCES "leads"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_lead_predictions_company_model_fkey" FOREIGN KEY ("company_id", "model_version_id") REFERENCES "ai_model_versions"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_lead_predictions_company_snapshot_fkey" FOREIGN KEY ("company_id", "feature_snapshot_id") REFERENCES "ai_lead_feature_snapshots"("company_id", "id") ON DELETE SET NULL ("feature_snapshot_id") ON UPDATE CASCADE
);

CREATE INDEX "idx_ai_lead_predictions_company_lead_time"
    ON "ai_lead_predictions"("company_id", "lead_id", "predicted_at" DESC);

CREATE INDEX "idx_ai_lead_predictions_expires"
    ON "ai_lead_predictions"("expires_at");

-- 9. Sales & Source Forecasts (separate from actual KPIs; supports INSUFFICIENT_DATA cold start)
CREATE TABLE "ai_sales_forecasts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "horizon_days" INTEGER NOT NULL,
    "model_family" "AiMlModelFamily" NOT NULL DEFAULT 'FORECAST_BASELINE_V1',
    "calibration_tier" "AiPredictionCalibration" NOT NULL DEFAULT 'INSUFFICIENT_DATA',
    "predicted_conversions" DOUBLE PRECISION,
    "lower_bound" DOUBLE PRECISION,
    "upper_bound" DOUBLE PRECISION,
    "historical_conversion_rate" DOUBLE PRECISION,
    "sample_lead_count" INTEGER NOT NULL DEFAULT 0,
    "source_breakdown_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "summary" VARCHAR(500),
    "generated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_sales_forecasts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_ai_sales_forecasts_horizon" CHECK ("horizon_days" IN (7, 30, 90)),
    CONSTRAINT "chk_ai_sales_forecasts_samples" CHECK ("sample_lead_count" >= 0),
    CONSTRAINT "ai_sales_forecasts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_ai_sales_forecasts_company_horizon"
    ON "ai_sales_forecasts"("company_id", "horizon_days", "generated_at" DESC);

CREATE INDEX "idx_ai_sales_forecasts_expires"
    ON "ai_sales_forecasts"("expires_at");

-- 10. Strict Multi-Tenant Row Level Security (ENABLE + FORCE + USING & WITH CHECK) on ALL 7 Stage 9 Tables
ALTER TABLE "ai_embedding_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_embedding_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_embedding_versions" ON "ai_embedding_versions"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_property_embeddings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_property_embeddings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_property_embeddings" ON "ai_property_embeddings"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_knowledge_chunk_embeddings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_knowledge_chunk_embeddings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_knowledge_chunk_embeddings" ON "ai_knowledge_chunk_embeddings"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_lead_feature_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_lead_feature_snapshots" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_lead_feature_snapshots" ON "ai_lead_feature_snapshots"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_model_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_model_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_model_versions" ON "ai_model_versions"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_lead_predictions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_lead_predictions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_lead_predictions" ON "ai_lead_predictions"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_sales_forecasts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_sales_forecasts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_sales_forecasts" ON "ai_sales_forecasts"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));
