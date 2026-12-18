-- Stage 3: Enterprise CRM Schema Extensions, Indexes & RLS

-- Expand LeadStatus for full 9-stage CRM pipeline
ALTER TYPE "LeadStatus" ADD VALUE IF NOT EXISTS 'INTERESTED';
ALTER TYPE "LeadStatus" ADD VALUE IF NOT EXISTS 'NEGOTIATION';
ALTER TYPE "LeadStatus" ADD VALUE IF NOT EXISTS 'FOLLOW_UP';

-- New CRM enums
CREATE TYPE "LeadPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');
CREATE TYPE "LeadIntent" AS ENUM ('BUY', 'RENT', 'INVEST');
CREATE TYPE "FollowUpType" AS ENUM ('CALL', 'WHATSAPP', 'EMAIL', 'SITE_VISIT', 'MEETING', 'OTHER');
CREATE TYPE "LeadActivityType" AS ENUM (
    'CREATED',
    'UPDATED',
    'STATUS_CHANGED',
    'ASSIGNED',
    'NOTE_ADDED',
    'CONVERTED',
    'ARCHIVED',
    'RESTORED',
    'FOLLOW_UP_CREATED',
    'FOLLOW_UP_COMPLETED',
    'PROPERTY_INTEREST_LINKED'
);

-- Extend customers table
ALTER TABLE "customers"
    ADD COLUMN "company_name" VARCHAR(160),
    ADD COLUMN "address" VARCHAR(240),
    ADD COLUMN "preferred_location" VARCHAR(160),
    ADD COLUMN "budget_min" DECIMAL(14, 2),
    ADD COLUMN "budget_max" DECIMAL(14, 2),
    ADD COLUMN "notes" TEXT,
    ADD COLUMN "archived_at" TIMESTAMPTZ(6);

CREATE INDEX "idx_customers_company_email" ON "customers"("company_id", "email");
CREATE INDEX "idx_customers_company_phone" ON "customers"("company_id", "phone");

-- Extend leads table
ALTER TABLE "leads"
    ADD COLUMN "priority" "LeadPriority" NOT NULL DEFAULT 'MEDIUM',
    ADD COLUMN "intent" "LeadIntent" NOT NULL DEFAULT 'BUY',
    ADD COLUMN "budget_min" DECIMAL(14, 2),
    ADD COLUMN "budget_max" DECIMAL(14, 2),
    ADD COLUMN "preferred_location" VARCHAR(160),
    ADD COLUMN "preferred_property_type" "PropertyType",
    ADD COLUMN "preferred_bhk" INTEGER,
    ADD COLUMN "next_action" VARCHAR(240),
    ADD COLUMN "next_follow_up_at" TIMESTAMPTZ(6),
    ADD COLUMN "notes" TEXT,
    ADD COLUMN "archived_at" TIMESTAMPTZ(6);

CREATE INDEX "idx_leads_company_archived" ON "leads"("company_id", "archived_at", "created_at" DESC);
CREATE INDEX "idx_leads_company_priority" ON "leads"("company_id", "priority", "status");

-- Extend follow_ups table
ALTER TABLE "follow_ups"
    ADD COLUMN "customer_id" UUID,
    ADD COLUMN "follow_up_type" "FollowUpType" NOT NULL DEFAULT 'CALL',
    ADD COLUMN "priority" "LeadPriority" NOT NULL DEFAULT 'MEDIUM',
    ADD COLUMN "notes" TEXT,
    ADD COLUMN "outcome" TEXT,
    ADD CONSTRAINT "follow_ups_customer_id_fkey"
        FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "idx_follow_ups_company_lead" ON "follow_ups"("company_id", "lead_id", "due_at");

-- Lead activity history table
CREATE TABLE "lead_activities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "customer_id" UUID,
    "actor_user_id" UUID,
    "activity_type" "LeadActivityType" NOT NULL,
    "summary" VARCHAR(300) NOT NULL,
    "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_activities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lead_activities_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "lead_activities_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "lead_activities_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "lead_activities_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "idx_lead_activities_company_lead" ON "lead_activities"("company_id", "lead_id", "created_at" DESC);
CREATE INDEX "idx_lead_activities_company_customer" ON "lead_activities"("company_id", "customer_id", "created_at" DESC);

-- Lead property interests table
CREATE TABLE "lead_property_interests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "notes" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_property_interests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lead_property_interests_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "lead_property_interests_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "lead_property_interests_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_lead_property_interest" ON "lead_property_interests"("lead_id", "property_id");
CREATE INDEX "idx_lead_prop_interest_company_lead" ON "lead_property_interests"("company_id", "lead_id");

-- RLS policies for new CRM tables
ALTER TABLE "lead_activities" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_lead_activities" ON "lead_activities"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "lead_property_interests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_lead_property_interests" ON "lead_property_interests"
    USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));
