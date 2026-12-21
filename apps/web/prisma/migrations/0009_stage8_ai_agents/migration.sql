-- Stage 8 (Phase 1): Enterprise AI Agents — Schema, RAG FTS + Reserved Vector, Agent-Run Idempotency, Retention & Forced Tenant RLS

-- 1. New Enums
CREATE TYPE "AiAgentType" AS ENUM (
    'CUSTOMER_CONVERSATION',
    'LEAD_QUALIFICATION',
    'PROPERTY_RECOMMENDATION',
    'FOLLOW_UP',
    'APPOINTMENT',
    'LEAD_SCORING',
    'SALES_INTELLIGENCE',
    'MANAGER_ASSISTANT'
);

CREATE TYPE "AiAgentRunStatus" AS ENUM (
    'RUNNING',
    'COMPLETED',
    'WAITING_APPROVAL',
    'ESCALATED',
    'FAILED'
);

CREATE TYPE "AiAgentExecutionMode" AS ENUM (
    'OLLAMA',
    'DETERMINISTIC_FALLBACK'
);

CREATE TYPE "AiKnowledgeSourceType" AS ENUM (
    'PROPERTY_CATALOG',
    'COMPANY_FAQ',
    'BROCHURE',
    'POLICY',
    'CUSTOM_TEXT'
);

CREATE TYPE "AiKnowledgeStatus" AS ENUM (
    'PENDING',
    'INDEXED',
    'FAILED',
    'ARCHIVED'
);

CREATE TYPE "AiMemoryScope" AS ENUM (
    'CONVERSATION_SUMMARY',
    'PREFERENCE',
    'OBJECTION',
    'VERIFIED_CONTEXT'
);

CREATE TYPE "AiAgentToolOutcome" AS ENUM (
    'EXECUTED',
    'QUEUED_APPROVAL',
    'BLOCKED_COMPLIANCE',
    'BLOCKED_RBAC',
    'REJECTED'
);

CREATE TYPE "AiLeadTemperature" AS ENUM (
    'HOT',
    'WARM',
    'COLD'
);

-- 2. Per-Company, Per-Agent Configuration & Governance
CREATE TABLE "ai_agent_configs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "agent_type" "AiAgentType" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "allow_ollama" BOOLEAN NOT NULL DEFAULT true,
    "model_name" VARCHAR(120),
    "require_approval_for_writes" BOOLEAN NOT NULL DEFAULT true,
    "allowed_tools_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "system_instructions" TEXT,
    "daily_run_limit" INTEGER NOT NULL DEFAULT 500,
    "retention_days" INTEGER NOT NULL DEFAULT 90,
    "escalation_rules_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_agent_configs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_ai_agent_configs_daily_limit" CHECK ("daily_run_limit" BETWEEN 1 AND 50000),
    CONSTRAINT "chk_ai_agent_configs_retention_days" CHECK ("retention_days" BETWEEN 7 AND 365),
    CONSTRAINT "ai_agent_configs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_ai_agent_configs_company_agent" ON "ai_agent_configs"("company_id", "agent_type");
CREATE INDEX "idx_ai_agent_configs_company_enabled" ON "ai_agent_configs"("company_id", "enabled");

-- 3. Tier 3 Memory: Tenant-Isolated Company Knowledge Documents
CREATE TABLE "ai_knowledge_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "source_type" "AiKnowledgeSourceType" NOT NULL,
    "property_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "content_text" TEXT NOT NULL,
    "content_hash" VARCHAR(64) NOT NULL,
    "status" "AiKnowledgeStatus" NOT NULL DEFAULT 'PENDING',
    "chunk_count" INTEGER NOT NULL DEFAULT 0,
    "indexed_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_knowledge_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_knowledge_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_knowledge_documents_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ai_knowledge_documents_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_ai_knowledge_docs_company_source_hash" ON "ai_knowledge_documents"("company_id", "source_type", "content_hash");
CREATE INDEX "idx_ai_knowledge_docs_company_status" ON "ai_knowledge_documents"("company_id", "status", "updated_at" DESC);

-- 4. Tier 3 Memory Chunks: PostgreSQL FTS (tsvector + GIN) & Reserved Nullable vector(384)
CREATE TABLE "ai_knowledge_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "chunk_text" TEXT NOT NULL,
    "token_count" INTEGER NOT NULL DEFAULT 0,
    "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "search_vector" TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', coalesce("chunk_text", ''))) STORED,
    "embedding" vector(384),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_knowledge_chunks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_ai_knowledge_chunks_index" CHECK ("chunk_index" >= 0),
    CONSTRAINT "ai_knowledge_chunks_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_knowledge_chunks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "ai_knowledge_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_ai_knowledge_chunks_doc_idx" ON "ai_knowledge_chunks"("company_id", "document_id", "chunk_index");
CREATE INDEX "idx_ai_knowledge_chunks_company_doc" ON "ai_knowledge_chunks"("company_id", "document_id");
CREATE INDEX "idx_ai_knowledge_chunks_fts" ON "ai_knowledge_chunks" USING GIN ("search_vector");

-- 5. Tier 1 Memory: Short-Term Conversation Checkpoints (7-day retention backstop + Redis parity)
CREATE TABLE "ai_conversation_checkpoints" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID,
    "channel" "CommunicationChannel" NOT NULL,
    "thread_id" VARCHAR(180) NOT NULL,
    "active_language" VARCHAR(8) NOT NULL DEFAULT 'en',
    "state_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "last_turn_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_conversation_checkpoints_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_conversation_checkpoints_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_conversation_checkpoints_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_ai_checkpoints_company_channel_thread" ON "ai_conversation_checkpoints"("company_id", "channel", "thread_id");
CREATE INDEX "idx_ai_checkpoints_company_lead" ON "ai_conversation_checkpoints"("company_id", "lead_id");
CREATE INDEX "idx_ai_checkpoints_expires" ON "ai_conversation_checkpoints"("expires_at");

-- 6. Tier 2 Memory: Long-Term Lead/Customer Semantic Facts (PII-Redacted, 180-day default retention)
CREATE TABLE "ai_lead_memories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "scope" "AiMemoryScope" NOT NULL,
    "memory_key" VARCHAR(120) NOT NULL,
    "summary_text" VARCHAR(1000) NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
    "source_ref" VARCHAR(180),
    "last_accessed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_lead_memories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_ai_lead_memories_confidence" CHECK ("confidence" >= 0 AND "confidence" <= 1),
    CONSTRAINT "ai_lead_memories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_lead_memories_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_ai_lead_memories_scope_key" ON "ai_lead_memories"("company_id", "lead_id", "scope", "memory_key");
CREATE INDEX "idx_ai_lead_memories_company_lead" ON "ai_lead_memories"("company_id", "lead_id", "scope");
CREATE INDEX "idx_ai_lead_memories_expires" ON "ai_lead_memories"("expires_at");

-- 7. Idempotent AI Agent Runs Ledger (UNIQUE(company_id, idempotency_key) + 90-day default retention)
CREATE TABLE "ai_agent_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(180) NOT NULL,
    "agent_type" "AiAgentType" NOT NULL,
    "workflow_run_id" UUID,
    "lead_id" UUID,
    "actor_user_id" UUID,
    "channel" "CommunicationChannel",
    "status" "AiAgentRunStatus" NOT NULL DEFAULT 'RUNNING',
    "execution_mode" "AiAgentExecutionMode" NOT NULL DEFAULT 'DETERMINISTIC_FALLBACK',
    "model_used" VARCHAR(120),
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "latency_ms" INTEGER,
    "input_snapshot_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "output_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "error_message" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_agent_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_ai_agent_runs_idempotency_nonempty" CHECK (char_length(trim("idempotency_key")) > 0),
    CONSTRAINT "ai_agent_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_agent_runs_workflow_run_id_fkey" FOREIGN KEY ("workflow_run_id") REFERENCES "workflow_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ai_agent_runs_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ai_agent_runs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_ai_agent_runs_company_idempotency" ON "ai_agent_runs"("company_id", "idempotency_key");
CREATE INDEX "idx_ai_agent_runs_company_agent" ON "ai_agent_runs"("company_id", "agent_type", "created_at" DESC);
CREATE INDEX "idx_ai_agent_runs_company_lead" ON "ai_agent_runs"("company_id", "lead_id", "created_at" DESC);
CREATE INDEX "idx_ai_agent_runs_expires" ON "ai_agent_runs"("expires_at");

-- 8. Granular AI Tool Call Audit & Stage 7 Approval Bridge
CREATE TABLE "ai_agent_tool_calls" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "agent_run_id" UUID NOT NULL,
    "tool_name" VARCHAR(120) NOT NULL,
    "arguments_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "permission_checked" VARCHAR(80) NOT NULL,
    "requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "workflow_approval_id" UUID,
    "outcome" "AiAgentToolOutcome" NOT NULL,
    "result_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_agent_tool_calls_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_agent_tool_calls_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_agent_tool_calls_agent_run_id_fkey" FOREIGN KEY ("agent_run_id") REFERENCES "ai_agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_agent_tool_calls_workflow_approval_id_fkey" FOREIGN KEY ("workflow_approval_id") REFERENCES "workflow_approvals"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_ai_agent_tool_calls_run" ON "ai_agent_tool_calls"("company_id", "agent_run_id");
CREATE INDEX "idx_ai_agent_tool_calls_outcome" ON "ai_agent_tool_calls"("company_id", "outcome", "created_at" DESC);
CREATE INDEX "idx_ai_agent_tool_calls_approval" ON "ai_agent_tool_calls"("workflow_approval_id");
CREATE INDEX "idx_ai_agent_tool_calls_expires" ON "ai_agent_tool_calls"("expires_at");

-- 9. Deterministic Lead Scoring (Stage 8 DETERMINISTIC_V1; Stage 9 ML-extensible)
CREATE TABLE "ai_lead_scores" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "scoring_engine" VARCHAR(64) NOT NULL DEFAULT 'DETERMINISTIC_V1',
    "total_score" INTEGER NOT NULL,
    "fit_score" INTEGER NOT NULL,
    "engagement_score" INTEGER NOT NULL,
    "intent_score" INTEGER NOT NULL,
    "temperature" "AiLeadTemperature" NOT NULL,
    "factors_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "scored_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_lead_scores_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_ai_lead_scores_total" CHECK ("total_score" BETWEEN 0 AND 100),
    CONSTRAINT "chk_ai_lead_scores_fit" CHECK ("fit_score" BETWEEN 0 AND 100),
    CONSTRAINT "chk_ai_lead_scores_engagement" CHECK ("engagement_score" BETWEEN 0 AND 100),
    CONSTRAINT "chk_ai_lead_scores_intent" CHECK ("intent_score" BETWEEN 0 AND 100),
    CONSTRAINT "ai_lead_scores_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ai_lead_scores_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_ai_lead_scores_company_lead" ON "ai_lead_scores"("company_id", "lead_id", "scored_at" DESC);
CREATE INDEX "idx_ai_lead_scores_company_score" ON "ai_lead_scores"("company_id", "total_score" DESC);

-- 10. Strict Multi-Tenant Row Level Security (ENABLE + FORCE + USING & WITH CHECK) on ALL 8 Tables
ALTER TABLE "ai_agent_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_agent_configs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_agent_configs" ON "ai_agent_configs"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_knowledge_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_knowledge_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_knowledge_documents" ON "ai_knowledge_documents"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_knowledge_chunks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_knowledge_chunks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_knowledge_chunks" ON "ai_knowledge_chunks"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_conversation_checkpoints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_conversation_checkpoints" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_conversation_checkpoints" ON "ai_conversation_checkpoints"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_lead_memories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_lead_memories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_lead_memories" ON "ai_lead_memories"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_agent_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_agent_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_agent_runs" ON "ai_agent_runs"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_agent_tool_calls" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_agent_tool_calls" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_agent_tool_calls" ON "ai_agent_tool_calls"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "ai_lead_scores" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_lead_scores" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_ai_lead_scores" ON "ai_lead_scores"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));
