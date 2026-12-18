-- Stage 2: Enterprise Dashboard Core Entities, Indexes & Tenant RLS

CREATE TYPE "LeadSource" AS ENUM ('WEBSITE', 'WHATSAPP', 'FACEBOOK', 'INSTAGRAM', 'VOICE_CALL', 'CSV_IMPORT', 'REFERRAL', 'MANUAL');
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'SITE_VISIT', 'CONVERTED', 'LOST');
CREATE TYPE "PropertyType" AS ENUM ('APARTMENT', 'VILLA', 'PLOT', 'COMMERCIAL', 'PENTHOUSE', 'STUDIO');
CREATE TYPE "PropertyStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'SOLD', 'INACTIVE');
CREATE TYPE "FollowUpStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED');
CREATE TYPE "CommunicationChannel" AS ENUM ('WHATSAPP', 'EMAIL');
CREATE TYPE "MessageDirection" AS ENUM ('INBOUND', 'OUTBOUND');
CREATE TYPE "DeliveryStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'OPENED', 'CLICKED', 'REPLIED', 'FAILED');
CREATE TYPE "VoiceCallStatus" AS ENUM ('INITIATED', 'ANSWERED', 'NO_ANSWER', 'BUSY', 'FAILED');
CREATE TYPE "IntegrationChannel" AS ENUM ('WHATSAPP', 'EMAIL', 'VOICE');
CREATE TYPE "IntegrationStatus" AS ENUM ('DISCONNECTED', 'CONNECTED', 'ERROR');

CREATE TABLE "customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "full_name" VARCHAR(140) NOT NULL,
    "email" VARCHAR(255),
    "phone" VARCHAR(32),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "customers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_customers_company_created" ON "customers"("company_id", "created_at" DESC);

CREATE TABLE "properties" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "location" VARCHAR(160) NOT NULL,
    "property_type" "PropertyType" NOT NULL DEFAULT 'APARTMENT',
    "bhk" INTEGER,
    "price" DECIMAL(14, 2),
    "status" "PropertyStatus" NOT NULL DEFAULT 'AVAILABLE',
    "enquiry_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "properties_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "properties_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "idx_properties_company_status" ON "properties"("company_id", "status", "created_at" DESC);

CREATE TABLE "leads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "assigned_to_user_id" UUID,
    "customer_id" UUID,
    "interested_property_id" UUID,
    "full_name" VARCHAR(140) NOT NULL,
    "email" VARCHAR(255),
    "phone" VARCHAR(32),
    "source" "LeadSource" NOT NULL DEFAULT 'WEBSITE',
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "qualified_at" TIMESTAMPTZ(6),
    "converted_at" TIMESTAMPTZ(6),
    "lost_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leads_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "leads_assigned_to_user_id_fkey" FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "leads_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "leads_interested_property_id_fkey" FOREIGN KEY ("interested_property_id") REFERENCES "properties"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_leads_company_created" ON "leads"("company_id", "created_at" DESC);
CREATE INDEX "idx_leads_company_status" ON "leads"("company_id", "status", "created_at" DESC);
CREATE INDEX "idx_leads_company_source" ON "leads"("company_id", "source", "created_at" DESC);
CREATE INDEX "idx_leads_company_assignee" ON "leads"("company_id", "assigned_to_user_id", "status");

CREATE TABLE "follow_ups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "assigned_to_user_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "completed_at" TIMESTAMPTZ(6),
    "status" "FollowUpStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follow_ups_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "follow_ups_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "follow_ups_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "follow_ups_assigned_to_user_id_fkey" FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_follow_ups_company_status_due" ON "follow_ups"("company_id", "status", "due_at");
CREATE INDEX "idx_follow_ups_company_assignee" ON "follow_ups"("company_id", "assigned_to_user_id", "status");

CREATE TABLE "communication_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID,
    "channel" "CommunicationChannel" NOT NULL,
    "direction" "MessageDirection" NOT NULL,
    "status" "DeliveryStatus" NOT NULL,
    "opened_at" TIMESTAMPTZ(6),
    "clicked_at" TIMESTAMPTZ(6),
    "replied_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "communication_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "communication_logs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "communication_logs_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_comm_logs_company_channel" ON "communication_logs"("company_id", "channel", "created_at" DESC);
CREATE INDEX "idx_comm_logs_company_status" ON "communication_logs"("company_id", "channel", "status", "created_at");

CREATE TABLE "voice_call_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID,
    "status" "VoiceCallStatus" NOT NULL,
    "duration_seconds" INTEGER NOT NULL DEFAULT 0,
    "qualified_from_call" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_call_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "voice_call_logs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "voice_call_logs_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_voice_calls_company_status" ON "voice_call_logs"("company_id", "status", "created_at" DESC);

CREATE TABLE "integrations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "channel" "IntegrationChannel" NOT NULL,
    "provider" VARCHAR(80) NOT NULL,
    "status" "IntegrationStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "last_synced_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "integrations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_integrations_company_channel" ON "integrations"("company_id", "channel");
CREATE INDEX "idx_integrations_company_status" ON "integrations"("company_id", "status");

-- Row-Level Security Policies
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_customers" ON "customers"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "properties" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_properties" ON "properties"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "leads" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_leads" ON "leads"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "follow_ups" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_follow_ups" ON "follow_ups"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "communication_logs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_communication_logs" ON "communication_logs"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "voice_call_logs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_voice_call_logs" ON "voice_call_logs"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "integrations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_integrations" ON "integrations"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));
