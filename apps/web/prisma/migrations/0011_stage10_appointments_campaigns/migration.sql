-- EstateAI Stage 10 — Phase 1: Appointment & Campaign Database Foundation
-- Additive migration only. Preserves all Stage 1-9 tables, data, RLS policies, and workflows.

-- 1. New Enums
CREATE TYPE "AppointmentType" AS ENUM ('CUSTOMER_MEETING', 'PROPERTY_SITE_VISIT', 'ONLINE_MEETING', 'OFFICE_MEETING');
CREATE TYPE "AppointmentStatus" AS ENUM ('SCHEDULED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW');
CREATE TYPE "AppointmentParticipantRole" AS ENUM ('ORGANIZER', 'HOST_REP', 'CUSTOMER', 'LEAD', 'GUEST');
CREATE TYPE "AppointmentReminderStatus" AS ENUM ('PENDING', 'SCHEDULED', 'CANCELLED', 'SENT', 'FAILED');
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'RUNNING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED');
CREATE TYPE "CampaignRecipientStatus" AS ENUM ('PENDING', 'ELIGIBLE', 'SUPPRESSED', 'SENT', 'DELIVERED', 'FAILED', 'CANCELLED');

-- 2. Ensure composite tenant-safe unique constraint on customers (leads & properties already have them from 0010)
ALTER TABLE "customers"
    ADD CONSTRAINT "uq_customers_company_id" UNIQUE ("company_id", "id");

-- 3. Appointment Tables
CREATE TABLE "appointments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(180),
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(2000),
    "appointment_type" "AppointmentType" NOT NULL DEFAULT 'PROPERTY_SITE_VISIT',
    "status" "AppointmentStatus" NOT NULL DEFAULT 'SCHEDULED',
    "lead_id" UUID,
    "customer_id" UUID,
    "property_id" UUID,
    "assigned_to_user_id" UUID,
    "created_by_user_id" UUID,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    "location" VARCHAR(240),
    "meeting_url" VARCHAR(500),
    "reschedule_count" INTEGER NOT NULL DEFAULT 0,
    "rescheduled_from_id" UUID,
    "cancel_reason" VARCHAR(500),
    "cancelled_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_appointments_company_id" UNIQUE ("company_id", "id"),
    CONSTRAINT "uq_appointments_company_idempotency" UNIQUE ("company_id", "idempotency_key"),
    CONSTRAINT "chk_appointments_time_range" CHECK ("ends_at" > "starts_at"),
    CONSTRAINT "chk_appointments_reschedule_count" CHECK ("reschedule_count" >= 0),
    CONSTRAINT "appointments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "appointments_company_lead_fkey" FOREIGN KEY ("company_id", "lead_id") REFERENCES "leads"("company_id", "id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "appointments_company_customer_fkey" FOREIGN KEY ("company_id", "customer_id") REFERENCES "customers"("company_id", "id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "appointments_company_property_fkey" FOREIGN KEY ("company_id", "property_id") REFERENCES "properties"("company_id", "id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "appointments_assigned_to_user_id_fkey" FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "appointments_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_appointments_company_status_start" ON "appointments"("company_id", "status", "starts_at");
CREATE INDEX "idx_appointments_company_assignee_start" ON "appointments"("company_id", "assigned_to_user_id", "starts_at");
CREATE INDEX "idx_appointments_company_lead" ON "appointments"("company_id", "lead_id");

CREATE TABLE "appointment_participants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "participant_role" "AppointmentParticipantRole" NOT NULL DEFAULT 'GUEST',
    "user_id" UUID,
    "lead_id" UUID,
    "customer_id" UUID,
    "display_name" VARCHAR(140) NOT NULL,
    "rsvp_status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_participants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "appointment_participants_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "appointment_participants_company_appt_fkey" FOREIGN KEY ("company_id", "appointment_id") REFERENCES "appointments"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "appointment_participants_company_lead_fkey" FOREIGN KEY ("company_id", "lead_id") REFERENCES "leads"("company_id", "id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "appointment_participants_company_customer_fkey" FOREIGN KEY ("company_id", "customer_id") REFERENCES "customers"("company_id", "id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_appointment_participants_appt" ON "appointment_participants"("company_id", "appointment_id");

CREATE TABLE "appointment_status_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "from_status" "AppointmentStatus",
    "to_status" "AppointmentStatus" NOT NULL,
    "changed_by_user_id" UUID,
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_status_history_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "appointment_status_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "appointment_status_history_company_appt_fkey" FOREIGN KEY ("company_id", "appointment_id") REFERENCES "appointments"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_appointment_status_hist_appt" ON "appointment_status_history"("company_id", "appointment_id", "created_at" DESC);

CREATE TABLE "appointment_reminders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "channel" "CommunicationChannel" NOT NULL DEFAULT 'WHATSAPP',
    "remind_at" TIMESTAMPTZ(6) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    "status" "AppointmentReminderStatus" NOT NULL DEFAULT 'PENDING',
    "workflow_run_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "appointment_reminders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "appointment_reminders_company_appt_fkey" FOREIGN KEY ("company_id", "appointment_id") REFERENCES "appointments"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_appointment_reminders_company_due" ON "appointment_reminders"("company_id", "status", "remind_at");

CREATE TABLE "appointment_activity_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "activity_type" VARCHAR(64) NOT NULL,
    "summary" VARCHAR(500) NOT NULL,
    "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_activity_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "appointment_activity_logs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "appointment_activity_logs_company_appt_fkey" FOREIGN KEY ("company_id", "appointment_id") REFERENCES "appointments"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_appointment_activity_logs_appt" ON "appointment_activity_logs"("company_id", "appointment_id", "created_at" DESC);

-- 4. Campaign Tables
CREATE TABLE "campaigns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(180),
    "name" VARCHAR(180) NOT NULL,
    "description" VARCHAR(2000),
    "channel" "CommunicationChannel" NOT NULL,
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    "scheduled_at" TIMESTAMPTZ(6),
    "started_at" TIMESTAMPTZ(6),
    "paused_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "template_ref_type" VARCHAR(48),
    "template_ref_id" UUID,
    "legacy_email_campaign_id" UUID,
    "created_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "total_recipients" INTEGER NOT NULL DEFAULT 0,
    "eligible_recipients" INTEGER NOT NULL DEFAULT 0,
    "suppressed_recipients" INTEGER NOT NULL DEFAULT 0,
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "delivered_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "replied_count" INTEGER NOT NULL DEFAULT 0,
    "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_campaigns_company_id" UNIQUE ("company_id", "id"),
    CONSTRAINT "uq_campaigns_company_idempotency" UNIQUE ("company_id", "idempotency_key"),
    CONSTRAINT "chk_campaigns_counts" CHECK (
        "total_recipients" >= 0 AND
        "eligible_recipients" >= 0 AND
        "suppressed_recipients" >= 0 AND
        "sent_count" >= 0 AND
        "delivered_count" >= 0 AND
        "failed_count" >= 0 AND
        "replied_count" >= 0
    ),
    CONSTRAINT "campaigns_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaigns_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "campaigns_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_campaigns_company_status_created" ON "campaigns"("company_id", "status", "created_at" DESC);
CREATE INDEX "idx_campaigns_company_channel_status" ON "campaigns"("company_id", "channel", "status");

CREATE TABLE "campaign_audiences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "name" VARCHAR(140) NOT NULL,
    "filter_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "estimated_count" INTEGER NOT NULL DEFAULT 0,
    "include_leads" BOOLEAN NOT NULL DEFAULT true,
    "include_customers" BOOLEAN NOT NULL DEFAULT false,
    "require_opt_in" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_audiences_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_campaign_audiences_est" CHECK ("estimated_count" >= 0),
    CONSTRAINT "campaign_audiences_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_audiences_company_campaign_fkey" FOREIGN KEY ("company_id", "campaign_id") REFERENCES "campaigns"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_campaign_audiences_campaign" ON "campaign_audiences"("company_id", "campaign_id");

CREATE TABLE "campaign_recipients" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "lead_id" UUID,
    "customer_id" UUID,
    "communication_log_id" UUID,
    "status" "CampaignRecipientStatus" NOT NULL DEFAULT 'PENDING',
    "suppression_reason" VARCHAR(160),
    "idempotency_key" VARCHAR(180),
    "processed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_recipients_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_campaign_recipients_company_idempotency" UNIQUE ("company_id", "idempotency_key"),
    CONSTRAINT "campaign_recipients_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_recipients_company_campaign_fkey" FOREIGN KEY ("company_id", "campaign_id") REFERENCES "campaigns"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_recipients_company_lead_fkey" FOREIGN KEY ("company_id", "lead_id") REFERENCES "leads"("company_id", "id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "campaign_recipients_company_customer_fkey" FOREIGN KEY ("company_id", "customer_id") REFERENCES "customers"("company_id", "id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_campaign_recipients_campaign_status" ON "campaign_recipients"("company_id", "campaign_id", "status");

CREATE TABLE "campaign_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "variant_key" VARCHAR(64) NOT NULL DEFAULT 'default',
    "channel" "CommunicationChannel" NOT NULL,
    "subject" VARCHAR(240),
    "body_preview" VARCHAR(2000) NOT NULL,
    "template_ref_id" UUID,
    "language" VARCHAR(16) NOT NULL DEFAULT 'en',
    "variables_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "uq_campaign_messages_campaign_variant" UNIQUE ("company_id", "campaign_id", "variant_key"),
    CONSTRAINT "campaign_messages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_messages_company_campaign_fkey" FOREIGN KEY ("company_id", "campaign_id") REFERENCES "campaigns"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_campaign_messages_campaign" ON "campaign_messages"("company_id", "campaign_id");

CREATE TABLE "campaign_execution_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "from_status" "CampaignStatus",
    "to_status" "CampaignStatus" NOT NULL,
    "event_type" VARCHAR(64) NOT NULL,
    "workflow_run_id" UUID,
    "notes" VARCHAR(500),
    "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_execution_history_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "campaign_execution_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_execution_history_company_campaign_fkey" FOREIGN KEY ("company_id", "campaign_id") REFERENCES "campaigns"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_campaign_exec_hist_campaign" ON "campaign_execution_history"("company_id", "campaign_id", "created_at" DESC);

CREATE TABLE "campaign_approvals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "workflow_approval_id" UUID,
    "status" "WorkflowApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_user_id" UUID,
    "decided_by_user_id" UUID,
    "decision_notes" VARCHAR(500),
    "expires_at" TIMESTAMPTZ(6),
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_approvals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "campaign_approvals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_approvals_company_campaign_fkey" FOREIGN KEY ("company_id", "campaign_id") REFERENCES "campaigns"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_campaign_approvals_campaign_status" ON "campaign_approvals"("company_id", "campaign_id", "status");

CREATE TABLE "campaign_performance_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "recipient_id" UUID,
    "communication_log_id" UUID,
    "event_type" VARCHAR(64) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_performance_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "campaign_performance_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "campaign_performance_events_company_campaign_fkey" FOREIGN KEY ("company_id", "campaign_id") REFERENCES "campaigns"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_campaign_perf_events_campaign" ON "campaign_performance_events"("company_id", "campaign_id", "occurred_at" DESC);

-- 5. Enable and FORCE PostgreSQL Row-Level Security on ALL 12 Stage 10 tables
DO $$
DECLARE
    tbl TEXT;
    tables TEXT[] := ARRAY[
        'appointments',
        'appointment_participants',
        'appointment_status_history',
        'appointment_reminders',
        'appointment_activity_logs',
        'campaigns',
        'campaign_audiences',
        'campaign_recipients',
        'campaign_messages',
        'campaign_execution_history',
        'campaign_approvals',
        'campaign_performance_events'
    ];
BEGIN
    FOREACH tbl IN ARRAY tables LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', tbl || '_tenant_isolation', tbl);
        EXECUTE format(
            'CREATE POLICY %I ON %I USING (
                current_setting(''app.is_super_admin'', true) = ''true''
                OR (
                    NULLIF(current_setting(''app.current_company_id'', true), '''') IS NOT NULL
                    AND company_id = NULLIF(current_setting(''app.current_company_id'', true), '''')::uuid
                )
            ) WITH CHECK (
                current_setting(''app.is_super_admin'', true) = ''true''
                OR (
                    NULLIF(current_setting(''app.current_company_id'', true), '''') IS NOT NULL
                    AND company_id = NULLIF(current_setting(''app.current_company_id'', true), '''')::uuid
                )
            )',
            tbl || '_tenant_isolation',
            tbl
        );
    END LOOP;
END $$;
