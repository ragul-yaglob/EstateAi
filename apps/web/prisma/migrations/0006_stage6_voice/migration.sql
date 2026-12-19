-- Stage 6: AI Voice Automation, Strict Consent/DND Compliance, Multilingual Agent Settings & RLS

ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'VOICE_CONSENT_GRANTED';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'VOICE_OPT_OUT';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'VOICE_CALL_COMPLETED';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'VOICE_CALL_MISSED';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'CALLBACK_REQUESTED';

ALTER TYPE "CommunicationChannel" ADD VALUE IF NOT EXISTS 'VOICE';

ALTER TYPE "VoiceCallStatus" ADD VALUE IF NOT EXISTS 'IN_PROGRESS';
ALTER TYPE "VoiceCallStatus" ADD VALUE IF NOT EXISTS 'COMPLETED';
ALTER TYPE "VoiceCallStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

CREATE TYPE "VoiceCallDirection" AS ENUM ('INBOUND', 'OUTBOUND');
CREATE TYPE "VoiceLanguage" AS ENUM ('EN', 'TA', 'BILINGUAL');
CREATE TYPE "VoiceHandoverStatus" AS ENUM ('NONE', 'REQUESTED', 'CALLBACK_SCHEDULED', 'TRANSFERRED', 'COMPLETED', 'FAILED');
CREATE TYPE "VoiceDndScope" AS ENUM ('TENANT_OPT_OUT', 'TENANT_DND', 'GLOBAL_DND', 'COMPLAINT', 'MANUAL');
CREATE TYPE "VoiceTurnSpeaker" AS ENUM ('CUSTOMER', 'AI_AGENT', 'SYSTEM');

ALTER TABLE "leads"
    ADD COLUMN "voice_opt_in" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "voice_consent_source" VARCHAR(120),
    ADD COLUMN "voice_consent_evidence" VARCHAR(500),
    ADD COLUMN "voice_consent_recorded_at" TIMESTAMPTZ(6),
    ADD COLUMN "voice_consent_recorded_by_user_id" UUID,
    ADD COLUMN "voice_opted_out_at" TIMESTAMPTZ(6),
    ADD CONSTRAINT "leads_voice_consent_recorded_by_user_id_fkey"
        FOREIGN KEY ("voice_consent_recorded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "voice_call_logs"
    ADD COLUMN "customer_id" UUID,
    ADD COLUMN "assigned_to_user_id" UUID,
    ADD COLUMN "direction" "VoiceCallDirection" NOT NULL DEFAULT 'OUTBOUND',
    ADD COLUMN "provider_call_id" VARCHAR(160),
    ADD COLUMN "provider_mode" VARCHAR(40) NOT NULL DEFAULT 'SIMULATED',
    ADD COLUMN "from_number" VARCHAR(32),
    ADD COLUMN "to_number" VARCHAR(32),
    ADD COLUMN "language" "VoiceLanguage" NOT NULL DEFAULT 'EN',
    ADD COLUMN "active_language" VARCHAR(16) NOT NULL DEFAULT 'en',
    ADD COLUMN "customer_claimed_data_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN "verified_crm_data_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN "recommended_property_ids_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN "ai_summary" TEXT,
    ADD COLUMN "handover_status" "VoiceHandoverStatus" NOT NULL DEFAULT 'NONE',
    ADD COLUMN "handover_reason" VARCHAR(240),
    ADD COLUMN "consent_recorded" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "recording_consent_evidence" VARCHAR(300),
    ADD COLUMN "recording_storage_key" VARCHAR(255),
    ADD COLUMN "recording_retention_until" TIMESTAMPTZ(6),
    ADD COLUMN "error_message" TEXT,
    ADD COLUMN "started_at" TIMESTAMPTZ(6),
    ADD COLUMN "ended_at" TIMESTAMPTZ(6),
    ADD CONSTRAINT "voice_call_logs_customer_id_fkey"
        FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "voice_call_logs_assigned_to_user_id_fkey"
        FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "idx_voice_calls_company_direction" ON "voice_call_logs"("company_id", "direction", "created_at" DESC);
CREATE INDEX "idx_voice_calls_company_assignee" ON "voice_call_logs"("company_id", "assigned_to_user_id", "created_at" DESC);
CREATE INDEX "idx_voice_calls_company_provider_call" ON "voice_call_logs"("company_id", "provider_call_id");

CREATE TABLE "voice_agent_configs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "agent_name" VARCHAR(100) NOT NULL DEFAULT 'Priya Voice Assistant',
    "personality" VARCHAR(240) NOT NULL DEFAULT 'Professional, warm, concise real-estate advisor',
    "language" "VoiceLanguage" NOT NULL DEFAULT 'BILINGUAL',
    "greeting_en" TEXT NOT NULL,
    "greeting_ta" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "business_info" TEXT NOT NULL DEFAULT '',
    "working_hours_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "calling_schedule_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "escalation_rules_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "max_call_duration_sec" INTEGER NOT NULL DEFAULT 300,
    "daily_call_limit" INTEGER NOT NULL DEFAULT 50,
    "outbound_cooldown_minutes" INTEGER NOT NULL DEFAULT 180,
    "silence_max_retries" INTEGER NOT NULL DEFAULT 2,
    "recording_enabled" BOOLEAN NOT NULL DEFAULT false,
    "recording_retention_days" INTEGER NOT NULL DEFAULT 30,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_agent_configs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "voice_agent_configs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "voice_agent_configs_company_id_key" ON "voice_agent_configs"("company_id");

CREATE TABLE "voice_call_turns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "call_id" UUID NOT NULL,
    "turn_index" INTEGER NOT NULL,
    "speaker" "VoiceTurnSpeaker" NOT NULL,
    "language" VARCHAR(16) NOT NULL DEFAULT 'en',
    "utterance_text" TEXT NOT NULL,
    "was_interrupted" BOOLEAN NOT NULL DEFAULT false,
    "was_silence_timeout" BOOLEAN NOT NULL DEFAULT false,
    "customer_claimed_signals_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_call_turns_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "voice_call_turns_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "voice_call_turns_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "voice_call_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_voice_turns_company_call_idx" ON "voice_call_turns"("company_id", "call_id", "turn_index");

CREATE TABLE "voice_opt_outs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "reason" "VoiceDndScope" NOT NULL DEFAULT 'TENANT_OPT_OUT',
    "source" VARCHAR(120) NOT NULL DEFAULT 'console',
    "evidence" VARCHAR(300),
    "lead_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_opt_outs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "voice_opt_outs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_voice_opt_outs_company_phone" ON "voice_opt_outs"("company_id", "phone");
CREATE INDEX "idx_voice_opt_outs_company_created" ON "voice_opt_outs"("company_id", "created_at" DESC);

CREATE TABLE "global_voice_dnds" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "phone" VARCHAR(32) NOT NULL,
    "reason" VARCHAR(120) NOT NULL DEFAULT 'GLOBAL_DND',
    "source" VARCHAR(120) NOT NULL DEFAULT 'platform_admin',
    "added_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "global_voice_dnds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "global_voice_dnds_added_by_user_id_fkey" FOREIGN KEY ("added_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "global_voice_dnds_phone_key" ON "global_voice_dnds"("phone");

CREATE TABLE "platform_voice_controls" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'default',
    "outbound_calling_disabled" BOOLEAN NOT NULL DEFAULT false,
    "all_voice_calling_disabled" BOOLEAN NOT NULL DEFAULT false,
    "reason" VARCHAR(300),
    "updated_by_user_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_voice_controls_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_voice_controls_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

INSERT INTO "platform_voice_controls" ("id", "outbound_calling_disabled", "all_voice_calling_disabled")
VALUES ('default', false, false)
ON CONFLICT ("id") DO NOTHING;

-- Row-Level Security Policies
ALTER TABLE "voice_agent_configs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_voice_agent_configs" ON "voice_agent_configs"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "voice_call_turns" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_voice_call_turns" ON "voice_call_turns"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "voice_opt_outs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_voice_opt_outs" ON "voice_opt_outs"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));
