-- Stage 4: Enterprise WhatsApp Automation, Conversations, Templates, Webhooks & RLS

ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'WHATSAPP_OPT_OUT';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'WHATSAPP_OPT_IN';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'AI_QUALIFIED';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'HUMAN_HANDOVER';

CREATE TYPE "ConversationStatus" AS ENUM ('OPEN', 'AI_HANDLING', 'HUMAN_HANDOVER', 'RESOLVED', 'OPTED_OUT');
CREATE TYPE "TemplateCategory" AS ENUM ('UTILITY', 'MARKETING', 'AUTHENTICATION');
CREATE TYPE "TemplatePurpose" AS ENUM ('WELCOME', 'NEW_LEAD_ACK', 'QUALIFICATION', 'FOLLOW_UP_REMINDER', 'SITE_VISIT_CONFIRM', 'HUMAN_HANDOVER', 'CUSTOM');
CREATE TYPE "TemplateStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');
CREATE TYPE "WebhookEventStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'DUPLICATE_IGNORED', 'FAILED');

ALTER TABLE "leads"
    ADD COLUMN "purchase_timeline" VARCHAR(80),
    ADD COLUMN "whatsapp_opt_in" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "whatsapp_opted_out_at" TIMESTAMPTZ(6);

CREATE INDEX "idx_leads_company_phone" ON "leads"("company_id", "phone");

ALTER TABLE "integrations"
    ADD COLUMN "phone_number_id" VARCHAR(80),
    ADD COLUMN "waba_id" VARCHAR(80),
    ADD COLUMN "credentials_enc" TEXT,
    ADD COLUMN "config_json" JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX "idx_integrations_channel_phone_id" ON "integrations"("channel", "phone_number_id");

CREATE TABLE "conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID,
    "customer_id" UUID,
    "assigned_to_user_id" UUID,
    "channel" "CommunicationChannel" NOT NULL DEFAULT 'WHATSAPP',
    "external_contact" VARCHAR(64) NOT NULL,
    "contact_name" VARCHAR(140),
    "status" "ConversationStatus" NOT NULL DEFAULT 'AI_HANDLING',
    "ai_enabled" BOOLEAN NOT NULL DEFAULT true,
    "handover_reason" VARCHAR(240),
    "unread_count" INTEGER NOT NULL DEFAULT 0,
    "last_customer_message_at" TIMESTAMPTZ(6),
    "last_message_at" TIMESTAMPTZ(6),
    "last_message_preview" VARCHAR(240),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "conversations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "conversations_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "conversations_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "conversations_assigned_to_user_id_fkey" FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_conversations_company_channel_contact" ON "conversations"("company_id", "channel", "external_contact");
CREATE INDEX "idx_conversations_company_status" ON "conversations"("company_id", "status", "last_message_at" DESC);
CREATE INDEX "idx_conversations_company_assignee" ON "conversations"("company_id", "assigned_to_user_id", "last_message_at" DESC);

CREATE TABLE "whatsapp_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "category" "TemplateCategory" NOT NULL DEFAULT 'UTILITY',
    "language" VARCHAR(16) NOT NULL DEFAULT 'en',
    "purpose" "TemplatePurpose" NOT NULL DEFAULT 'CUSTOM',
    "body_text" TEXT NOT NULL,
    "variables_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "status" "TemplateStatus" NOT NULL DEFAULT 'DRAFT',
    "provider_template_id" VARCHAR(120),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "whatsapp_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_whatsapp_templates_company_name_lang" ON "whatsapp_templates"("company_id", "name", "language");
CREATE INDEX "idx_whatsapp_templates_company_status" ON "whatsapp_templates"("company_id", "status", "purpose");

CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "channel" "CommunicationChannel" NOT NULL DEFAULT 'WHATSAPP',
    "external_event_id" VARCHAR(180) NOT NULL,
    "event_type" VARCHAR(80) NOT NULL,
    "payload_hash" VARCHAR(64) NOT NULL,
    "status" "WebhookEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "webhook_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_webhook_events_dedup" ON "webhook_events"("company_id", "channel", "external_event_id");
CREATE INDEX "idx_webhook_events_company_created" ON "webhook_events"("company_id", "created_at" DESC);

ALTER TABLE "communication_logs"
    ADD COLUMN "conversation_id" UUID,
    ADD COLUMN "template_id" UUID,
    ADD COLUMN "provider_message_id" VARCHAR(160),
    ADD COLUMN "body_text" TEXT,
    ADD COLUMN "error_message" TEXT,
    ADD COLUMN "is_ai_generated" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "delivered_at" TIMESTAMPTZ(6),
    ADD COLUMN "read_at" TIMESTAMPTZ(6),
    ADD COLUMN "failed_at" TIMESTAMPTZ(6),
    ADD CONSTRAINT "communication_logs_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "communication_logs_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "whatsapp_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "idx_comm_logs_company_provider_msg" ON "communication_logs"("company_id", "provider_message_id");
CREATE INDEX "idx_comm_logs_conversation_created" ON "communication_logs"("conversation_id", "created_at");

-- Row-Level Security Policies
ALTER TABLE "conversations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_conversations" ON "conversations"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "whatsapp_templates" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_whatsapp_templates" ON "whatsapp_templates"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "webhook_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_webhook_events" ON "webhook_events"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));
