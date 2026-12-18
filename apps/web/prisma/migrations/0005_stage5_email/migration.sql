-- Stage 5: Enterprise Email Automation, Templates, Campaigns, Suppressions & RLS

ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'EMAIL_UNSUBSCRIBE';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'EMAIL_RESUBSCRIBE';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'EMAIL_BOUNCED';

ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'DRAFT';
ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'PENDING_APPROVAL';
ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'SCHEDULED';
ALTER TYPE "DeliveryStatus" ADD VALUE IF NOT EXISTS 'BOUNCED';

ALTER TYPE "TemplatePurpose" ADD VALUE IF NOT EXISTS 'PROPERTY_ENQUIRY';
ALTER TYPE "TemplatePurpose" ADD VALUE IF NOT EXISTS 'PROPERTY_RECOMMENDATION';
ALTER TYPE "TemplatePurpose" ADD VALUE IF NOT EXISTS 'PAYMENT_ACK';

CREATE TYPE "EmailCampaignStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'RUNNING', 'COMPLETED', 'PAUSED', 'CANCELLED');
CREATE TYPE "EmailSuppressionReason" AS ENUM ('UNSUBSCRIBE', 'HARD_BOUNCE', 'COMPLAINT', 'MANUAL');

ALTER TABLE "leads"
    ADD COLUMN "email_opt_in" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "email_unsubscribed_at" TIMESTAMPTZ(6);

CREATE INDEX "idx_leads_company_email" ON "leads"("company_id", "email");

ALTER TABLE "conversations"
    ALTER COLUMN "external_contact" TYPE VARCHAR(255),
    ADD COLUMN "subject" VARCHAR(240);

CREATE TABLE "email_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "purpose" "TemplatePurpose" NOT NULL DEFAULT 'CUSTOM',
    "subject_template" VARCHAR(240) NOT NULL,
    "body_text" TEXT NOT NULL,
    "body_html" TEXT,
    "variables_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "status" "TemplateStatus" NOT NULL DEFAULT 'DRAFT',
    "trigger_event" VARCHAR(80),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_email_templates_company_name" ON "email_templates"("company_id", "name");
CREATE INDEX "idx_email_templates_company_status" ON "email_templates"("company_id", "status", "purpose");

CREATE TABLE "email_campaigns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "created_by_user_id" UUID,
    "name" VARCHAR(160) NOT NULL,
    "subject" VARCHAR(240) NOT NULL,
    "status" "EmailCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "segment_filter_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "scheduled_at" TIMESTAMPTZ(6),
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "total_recipients" INTEGER NOT NULL DEFAULT 0,
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_campaigns_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_campaigns_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "email_campaigns_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "email_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "email_campaigns_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_email_campaigns_company_status" ON "email_campaigns"("company_id", "status", "created_at" DESC);

CREATE TABLE "email_suppressions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "reason" "EmailSuppressionReason" NOT NULL DEFAULT 'UNSUBSCRIBE',
    "source" VARCHAR(120),
    "lead_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_suppressions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_suppressions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_email_suppressions_company_email" ON "email_suppressions"("company_id", "email");
CREATE INDEX "idx_email_suppressions_company_created" ON "email_suppressions"("company_id", "created_at" DESC);

ALTER TABLE "communication_logs"
    ADD COLUMN "email_template_id" UUID,
    ADD COLUMN "email_campaign_id" UUID,
    ADD COLUMN "subject" VARCHAR(240),
    ADD COLUMN "from_email" VARCHAR(255),
    ADD COLUMN "to_email" VARCHAR(255),
    ADD COLUMN "cc_emails_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN "html_body" TEXT,
    ADD COLUMN "attachments_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN "requires_approval" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "approved_by_user_id" UUID,
    ADD COLUMN "approved_at" TIMESTAMPTZ(6),
    ADD COLUMN "ai_summary" TEXT,
    ADD COLUMN "retry_count" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "scheduled_at" TIMESTAMPTZ(6),
    ADD COLUMN "sent_at" TIMESTAMPTZ(6),
    ADD COLUMN "bounced_at" TIMESTAMPTZ(6),
    ADD CONSTRAINT "communication_logs_email_template_id_fkey" FOREIGN KEY ("email_template_id") REFERENCES "email_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "communication_logs_email_campaign_id_fkey" FOREIGN KEY ("email_campaign_id") REFERENCES "email_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "communication_logs_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "idx_comm_logs_company_scheduled" ON "communication_logs"("company_id", "channel", "status", "scheduled_at");

-- Row-Level Security Policies
ALTER TABLE "email_templates" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_email_templates" ON "email_templates"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "email_campaigns" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_email_campaigns" ON "email_campaigns"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "email_suppressions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_email_suppressions" ON "email_suppressions"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));
