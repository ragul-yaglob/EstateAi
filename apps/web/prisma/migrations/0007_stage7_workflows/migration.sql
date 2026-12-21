-- Stage 7 (Phase 1): Unified Workflow Builder, Immutable Versions, Execution Locks, Side-Effect Ledger & Approval Expiration

ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'WORKFLOW_EXECUTED';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'WORKFLOW_ACTION_SKIPPED';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'WORKFLOW_APPROVAL_REQUESTED';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'WORKFLOW_APPROVAL_EXPIRED';

CREATE TYPE "WorkflowStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED');
CREATE TYPE "WorkflowRunStatus" AS ENUM (
    'PENDING',
    'RUNNING',
    'WAITING',
    'WAITING_APPROVAL',
    'NEEDS_RECONCILIATION',
    'COMPLETED',
    'FAILED',
    'EXPIRED',
    'CANCELLED'
);
CREATE TYPE "WorkflowStepStatus" AS ENUM (
    'PENDING',
    'RUNNING',
    'SUCCEEDED',
    'SKIPPED_COMPLIANCE',
    'WAITING',
    'WAITING_APPROVAL',
    'EXPIRED',
    'REJECTED',
    'UNKNOWN_RECONCILE',
    'FAILED'
);
CREATE TYPE "WorkflowApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');
CREATE TYPE "DispatchIntentStatus" AS ENUM ('INTENT_RECORDED', 'DISPATCHING', 'SENT', 'FAILED', 'UNKNOWN_RECONCILE');

-- Harden automation_events for transactional idempotency, worker lease locking & abandoned-event recovery
ALTER TABLE "automation_events"
    ADD COLUMN "idempotency_key" VARCHAR(180),
    ADD COLUMN "claimed_at" TIMESTAMPTZ(6),
    ADD COLUMN "claimed_by" VARCHAR(120),
    ADD COLUMN "lease_expires_at" TIMESTAMPTZ(6),
    ADD COLUMN "max_attempts" INTEGER NOT NULL DEFAULT 3;

CREATE UNIQUE INDEX "uq_automation_events_company_idempotency" ON "automation_events"("company_id", "idempotency_key");
CREATE INDEX "idx_automation_events_lease_recovery" ON "automation_events"("status", "lease_expires_at");

-- 1. Workflows (mutable draft metadata & visual DAG canvas state)
CREATE TABLE "workflows" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" VARCHAR(500),
    "status" "WorkflowStatus" NOT NULL DEFAULT 'DRAFT',
    "draft_trigger_type" VARCHAR(120) NOT NULL,
    "draft_trigger_config_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "draft_nodes_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "draft_edges_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "draft_viewport_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "latest_version" INTEGER NOT NULL DEFAULT 0,
    "active_version_id" UUID,
    "is_template" BOOLEAN NOT NULL DEFAULT false,
    "execution_count" INTEGER NOT NULL DEFAULT 0,
    "last_executed_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflows_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workflows_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workflows_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "workflows_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_workflows_company_status" ON "workflows"("company_id", "status", "archived_at");
CREATE INDEX "idx_workflows_company_trigger" ON "workflows"("company_id", "draft_trigger_type", "status");

-- 2. Immutable Published Workflow Versions
CREATE TABLE "workflow_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "is_published" BOOLEAN NOT NULL DEFAULT true,
    "trigger_type" VARCHAR(120) NOT NULL,
    "trigger_config_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "nodes_json" JSONB NOT NULL,
    "edges_json" JSONB NOT NULL,
    "validation_hash" VARCHAR(64) NOT NULL,
    "published_by_user_id" UUID,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_workflow_versions_must_be_published" CHECK ("is_published" = true),
    CONSTRAINT "workflow_versions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "workflow_versions_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "workflow_versions_published_by_user_id_fkey" FOREIGN KEY ("published_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_workflow_versions_workflow_version" ON "workflow_versions"("workflow_id", "version");
CREATE INDEX "idx_workflow_versions_company_workflow" ON "workflow_versions"("company_id", "workflow_id", "version" DESC);

-- Database-level immutability enforcement: prevent ANY UPDATE or DELETE on published workflow versions
CREATE OR REPLACE FUNCTION "prevent_published_workflow_version_mutation"()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD."is_published" = true THEN
        RAISE EXCEPTION 'Published workflow_versions are strictly immutable and cannot be modified or deleted (version_id=%)', OLD."id"
            USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_workflow_versions_immutable"
    BEFORE UPDATE OR DELETE ON "workflow_versions"
    FOR EACH ROW
    EXECUTE FUNCTION "prevent_published_workflow_version_mutation"();

-- 3. Workflow Runs (version-pinned, DB lock leased, reply-correlated, timeout-guarded)
CREATE TABLE "workflow_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "workflow_version_id" UUID NOT NULL,
    "trigger_event_id" UUID,
    "lead_id" UUID,
    "customer_id" UUID,
    "conversation_id" UUID,
    "status" "WorkflowRunStatus" NOT NULL DEFAULT 'PENDING',
    "is_dry_run" BOOLEAN NOT NULL DEFAULT false,
    "current_node_id" VARCHAR(120),
    "steps_executed" INTEGER NOT NULL DEFAULT 0,
    "max_steps" INTEGER NOT NULL DEFAULT 50,
    "context_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "waiting_for_event_type" VARCHAR(120),
    "correlation_channel" "CommunicationChannel",
    "correlation_key" VARCHAR(255),
    "waiting_since_step_id" VARCHAR(120),
    "next_run_at" TIMESTAMPTZ(6),
    "execution_deadline_at" TIMESTAMPTZ(6),
    "lock_token" UUID,
    "locked_by" VARCHAR(120),
    "locked_at" TIMESTAMPTZ(6),
    "lease_expires_at" TIMESTAMPTZ(6),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 3,
    "idempotency_key" VARCHAR(200),
    "error_message" TEXT,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workflow_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workflow_runs_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workflow_runs_workflow_version_id_fkey" FOREIGN KEY ("workflow_version_id") REFERENCES "workflow_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "workflow_runs_trigger_event_id_fkey" FOREIGN KEY ("trigger_event_id") REFERENCES "automation_events"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "workflow_runs_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "workflow_runs_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "workflow_runs_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_workflow_runs_workflow_idempotency" ON "workflow_runs"("workflow_id", "idempotency_key");
CREATE INDEX "idx_workflow_runs_company_status" ON "workflow_runs"("company_id", "status", "created_at" DESC);
CREATE INDEX "idx_workflow_runs_due" ON "workflow_runs"("status", "next_run_at");
CREATE INDEX "idx_workflow_runs_lease_recovery" ON "workflow_runs"("status", "lease_expires_at");
CREATE INDEX "idx_workflow_runs_reply_correlation" ON "workflow_runs"("company_id", "status", "waiting_for_event_type", "lead_id");
CREATE INDEX "idx_workflow_runs_company_lead" ON "workflow_runs"("company_id", "lead_id", "created_at" DESC);

-- 4. Workflow Step Logs (per-step idempotency + compliance audit trail)
CREATE TABLE "workflow_step_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "node_id" VARCHAR(120) NOT NULL,
    "node_type" VARCHAR(80) NOT NULL,
    "node_label" VARCHAR(160) NOT NULL,
    "step_idempotency_key" VARCHAR(220) NOT NULL,
    "status" "WorkflowStepStatus" NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "input_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "output_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "compliance_reason" VARCHAR(300),
    "error_message" TEXT,
    "duration_ms" INTEGER,
    "executed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_step_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workflow_step_logs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workflow_step_logs_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "workflow_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_workflow_step_logs_run_idempotency" ON "workflow_step_logs"("run_id", "step_idempotency_key");
CREATE INDEX "idx_workflow_step_logs_company_run" ON "workflow_step_logs"("company_id", "run_id", "executed_at");
CREATE INDEX "idx_workflow_step_logs_company_status" ON "workflow_step_logs"("company_id", "status", "executed_at" DESC);

-- 5. Workflow Human Approvals (independent expiration & non-resumable expired states)
CREATE TABLE "workflow_approvals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "step_log_id" UUID,
    "workflow_version_id" UUID NOT NULL,
    "node_id" VARCHAR(120) NOT NULL,
    "lead_id" UUID,
    "channel" "CommunicationChannel",
    "action_type" VARCHAR(80) NOT NULL,
    "status" "WorkflowApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "required_role" "UserRole",
    "drafted_payload_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "compliance_snapshot_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_notes" VARCHAR(500),
    "expired_at" TIMESTAMPTZ(6),
    "expiration_handled_by" VARCHAR(120),
    "expiration_lock_token" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_approvals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_workflow_approvals_expired_consistency" CHECK (
        ("expired_at" IS NULL AND "status" <> 'EXPIRED') OR
        ("expired_at" IS NOT NULL AND "status" = 'EXPIRED' AND "decided_at" IS NULL AND "decided_by_user_id" IS NULL)
    ),
    CONSTRAINT "workflow_approvals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workflow_approvals_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "workflow_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workflow_approvals_step_log_id_fkey" FOREIGN KEY ("step_log_id") REFERENCES "workflow_step_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "workflow_approvals_workflow_version_id_fkey" FOREIGN KEY ("workflow_version_id") REFERENCES "workflow_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "workflow_approvals_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "workflow_approvals_decided_by_user_id_fkey" FOREIGN KEY ("decided_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "workflow_approvals_step_log_id_key" ON "workflow_approvals"("step_log_id");
CREATE INDEX "idx_workflow_approvals_company_status_exp" ON "workflow_approvals"("company_id", "status", "expires_at");
CREATE INDEX "idx_workflow_approvals_expiry_sweep" ON "workflow_approvals"("status", "expires_at");
CREATE INDEX "idx_workflow_approvals_pending_expiry" ON "workflow_approvals"("expires_at") WHERE "status" = 'PENDING';
CREATE INDEX "idx_workflow_approvals_company_run" ON "workflow_approvals"("company_id", "run_id");

-- Enforce DB-level approval expiration lock so expired or overdue approvals can NEVER become APPROVED
CREATE OR REPLACE FUNCTION "enforce_workflow_approval_expiration"()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD."status" = 'EXPIRED' AND (NEW."status" <> 'EXPIRED' OR NEW."decided_at" IS NOT NULL OR NEW."decided_by_user_id" IS NOT NULL) THEN
        RAISE EXCEPTION 'Expired workflow approval (%) cannot be resumed, approved, or modified', OLD."id"
            USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'PENDING' AND NEW."status" = 'APPROVED' AND OLD."expires_at" <= NOW() THEN
        RAISE EXCEPTION 'Overdue workflow approval (%) cannot be approved past expires_at (%)', OLD."id", OLD."expires_at"
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_workflow_approvals_enforce_expiry"
    BEFORE UPDATE ON "workflow_approvals"
    FOR EACH ROW
    EXECUTE FUNCTION "enforce_workflow_approval_expiration"();

-- 6. Two-Phase External Side-Effect Intent Ledger & Reconciliation Table
CREATE TABLE "workflow_action_dispatches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "step_log_id" UUID,
    "node_id" VARCHAR(120) NOT NULL,
    "channel" "CommunicationChannel" NOT NULL,
    "action_type" VARCHAR(80) NOT NULL,
    "provider_mode" VARCHAR(40) NOT NULL DEFAULT 'SIMULATED',
    "provider_idempotency_key" VARCHAR(180) NOT NULL,
    "dispatch_status" "DispatchIntentStatus" NOT NULL DEFAULT 'INTENT_RECORDED',
    "request_payload_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "provider_external_id" VARCHAR(180),
    "response_payload_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "reconciled_at" TIMESTAMPTZ(6),
    "reconciled_by_user_id" UUID,
    "reconciliation_notes" VARCHAR(500),
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_action_dispatches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workflow_action_dispatches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workflow_action_dispatches_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "workflow_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "workflow_action_dispatches_step_log_id_fkey" FOREIGN KEY ("step_log_id") REFERENCES "workflow_step_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "workflow_action_dispatches_reconciled_by_user_id_fkey" FOREIGN KEY ("reconciled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "workflow_action_dispatches_step_log_id_key" ON "workflow_action_dispatches"("step_log_id");
CREATE UNIQUE INDEX "uq_workflow_dispatches_company_idempotency" ON "workflow_action_dispatches"("company_id", "provider_idempotency_key");
CREATE INDEX "idx_workflow_dispatches_company_status" ON "workflow_action_dispatches"("company_id", "dispatch_status", "created_at" DESC);
CREATE INDEX "idx_workflow_dispatches_company_run" ON "workflow_action_dispatches"("company_id", "run_id");

-- Tenant Row-Level Security Policies on all 6 Stage 7 tables
ALTER TABLE "workflows" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_workflows" ON "workflows"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "workflow_versions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_workflow_versions" ON "workflow_versions"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "workflow_runs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_workflow_runs" ON "workflow_runs"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "workflow_step_logs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_workflow_step_logs" ON "workflow_step_logs"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "workflow_approvals" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_workflow_approvals" ON "workflow_approvals"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "workflow_action_dispatches" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_workflow_action_dispatches" ON "workflow_action_dispatches"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));
