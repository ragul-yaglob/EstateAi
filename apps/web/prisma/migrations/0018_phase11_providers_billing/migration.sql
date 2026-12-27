-- Phase 11: External Communication & Payment Provider Integrations
-- Prepared additive migration ONLY. Do NOT apply without explicit database approval.

CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED');
CREATE TYPE "BillingProviderMode" AS ENUM ('SIMULATED', 'STRIPE', 'RAZORPAY');
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'OPEN', 'PAID', 'VOID', 'UNCOLLECTIBLE');
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED');
CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');
CREATE TYPE "CommunicationDlqStatus" AS ENUM ('PENDING', 'RETRIED', 'RESOLVED', 'DISCARDED');

CREATE TABLE "subscription_plans" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "plan_tier" "PlanTier" NOT NULL DEFAULT 'STARTER',
  "monthly_price_minor" INTEGER NOT NULL DEFAULT 0,
  "currency" VARCHAR(8) NOT NULL DEFAULT 'INR',
  "trial_days" INTEGER NOT NULL DEFAULT 14,
  "limits_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "subscription_plans_code_key" ON "subscription_plans"("code");

CREATE TABLE "tenant_subscriptions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  "provider_mode" "BillingProviderMode" NOT NULL DEFAULT 'SIMULATED',
  "external_customer_id" VARCHAR(160),
  "external_subscription_id" VARCHAR(160),
  "status" "SubscriptionStatus" NOT NULL DEFAULT 'TRIALING',
  "trial_ends_at" TIMESTAMPTZ(6),
  "current_period_start" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "current_period_end" TIMESTAMPTZ(6) NOT NULL,
  "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
  "cancelled_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "tenant_subscriptions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tenant_subscriptions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE,
  CONSTRAINT "tenant_subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "tenant_subscriptions_company_id_key" ON "tenant_subscriptions"("company_id");
CREATE INDEX "idx_tenant_subscriptions_status_period" ON "tenant_subscriptions"("status", "current_period_end");

CREATE TABLE "billing_invoices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "subscription_id" UUID,
  "invoice_number" VARCHAR(80) NOT NULL,
  "status" "InvoiceStatus" NOT NULL DEFAULT 'OPEN',
  "amount_due_minor" INTEGER NOT NULL,
  "amount_paid_minor" INTEGER NOT NULL DEFAULT 0,
  "currency" VARCHAR(8) NOT NULL DEFAULT 'INR',
  "provider_mode" "BillingProviderMode" NOT NULL DEFAULT 'SIMULATED',
  "external_invoice_id" VARCHAR(160),
  "period_start" TIMESTAMPTZ(6) NOT NULL,
  "period_end" TIMESTAMPTZ(6) NOT NULL,
  "paid_at" TIMESTAMPTZ(6),
  "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "billing_invoices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "billing_invoices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE,
  CONSTRAINT "billing_invoices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "tenant_subscriptions"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX "billing_invoices_invoice_number_key" ON "billing_invoices"("invoice_number");
CREATE INDEX "idx_billing_invoices_company_created" ON "billing_invoices"("company_id", "created_at" DESC);

CREATE TABLE "payment_transactions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "invoice_id" UUID,
  "subscription_id" UUID,
  "provider_mode" "BillingProviderMode" NOT NULL DEFAULT 'SIMULATED',
  "idempotency_key" VARCHAR(160) NOT NULL,
  "external_payment_id" VARCHAR(160),
  "amount_minor" INTEGER NOT NULL,
  "currency" VARCHAR(8) NOT NULL DEFAULT 'INR',
  "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  "failure_reason" VARCHAR(300),
  "paid_at" TIMESTAMPTZ(6),
  "metadata_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE,
  CONSTRAINT "payment_transactions_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "billing_invoices"("id") ON DELETE SET NULL,
  CONSTRAINT "payment_transactions_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "tenant_subscriptions"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX "uq_payment_transactions_company_idempotency" ON "payment_transactions"("company_id", "idempotency_key");
CREATE INDEX "idx_payment_transactions_company_created" ON "payment_transactions"("company_id", "created_at" DESC);

CREATE TABLE "billing_refunds" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "payment_transaction_id" UUID NOT NULL,
  "amount_minor" INTEGER NOT NULL,
  "currency" VARCHAR(8) NOT NULL DEFAULT 'INR',
  "status" "RefundStatus" NOT NULL DEFAULT 'PENDING',
  "reason" VARCHAR(240),
  "idempotency_key" VARCHAR(160) NOT NULL,
  "external_refund_id" VARCHAR(160),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "billing_refunds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "billing_refunds_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE,
  CONSTRAINT "billing_refunds_payment_transaction_id_fkey" FOREIGN KEY ("payment_transaction_id") REFERENCES "payment_transactions"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "uq_billing_refunds_company_idempotency" ON "billing_refunds"("company_id", "idempotency_key");
CREATE INDEX "idx_billing_refunds_company_created" ON "billing_refunds"("company_id", "created_at" DESC);

CREATE TABLE "usage_meter_records" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "channel" "CommunicationChannel" NOT NULL,
  "usage_date" DATE NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  "cost_minor" INTEGER NOT NULL DEFAULT 0,
  "currency" VARCHAR(8) NOT NULL DEFAULT 'INR',
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "usage_meter_records_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "usage_meter_records_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "uq_usage_meter_company_channel_date" ON "usage_meter_records"("company_id", "channel", "usage_date");
CREATE INDEX "idx_usage_meter_company_date" ON "usage_meter_records"("company_id", "usage_date" DESC);

CREATE TABLE "communication_dlq_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "channel" "CommunicationChannel" NOT NULL,
  "target_address" VARCHAR(255) NOT NULL,
  "payload_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "idempotency_key" VARCHAR(160),
  "retry_count" INTEGER NOT NULL DEFAULT 0,
  "max_retries" INTEGER NOT NULL DEFAULT 3,
  "status" "CommunicationDlqStatus" NOT NULL DEFAULT 'PENDING',
  "last_error" TEXT,
  "next_retry_at" TIMESTAMPTZ(6),
  "resolved_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "communication_dlq_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "communication_dlq_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE
);
CREATE INDEX "idx_comms_dlq_company_status" ON "communication_dlq_items"("company_id", "status", "created_at" DESC);

-- Enable & Force RLS across all new Phase 11 tables
ALTER TABLE "subscription_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscription_plans" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "subscription_plans_read" ON "subscription_plans";
CREATE POLICY "subscription_plans_read" ON "subscription_plans"
  FOR SELECT USING ("is_active" = true OR current_setting('app.is_super_admin', true) = 'true');
DROP POLICY IF EXISTS "subscription_plans_admin_write" ON "subscription_plans";
CREATE POLICY "subscription_plans_admin_write" ON "subscription_plans"
  FOR ALL USING (current_setting('app.is_super_admin', true) = 'true')
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true');

ALTER TABLE "tenant_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_subscriptions" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_subscriptions_tenant_isolation" ON "tenant_subscriptions";
CREATE POLICY "tenant_subscriptions_tenant_isolation" ON "tenant_subscriptions"
  USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "billing_invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "billing_invoices" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "billing_invoices_tenant_isolation" ON "billing_invoices";
CREATE POLICY "billing_invoices_tenant_isolation" ON "billing_invoices"
  USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "payment_transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_transactions" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "payment_transactions_tenant_isolation" ON "payment_transactions";
CREATE POLICY "payment_transactions_tenant_isolation" ON "payment_transactions"
  USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "billing_refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "billing_refunds" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "billing_refunds_tenant_isolation" ON "billing_refunds";
CREATE POLICY "billing_refunds_tenant_isolation" ON "billing_refunds"
  USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "usage_meter_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "usage_meter_records" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "usage_meter_records_tenant_isolation" ON "usage_meter_records";
CREATE POLICY "usage_meter_records_tenant_isolation" ON "usage_meter_records"
  USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

ALTER TABLE "communication_dlq_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "communication_dlq_items" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "communication_dlq_items_tenant_isolation" ON "communication_dlq_items";
CREATE POLICY "communication_dlq_items_tenant_isolation" ON "communication_dlq_items"
  USING (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true))
  WITH CHECK (current_setting('app.is_super_admin', true) = 'true' OR "company_id"::text = current_setting('app.current_company_id', true));

-- NOBYPASSRLS webhook integration lookup policy (narrow SELECT-only via transaction-local GUC)
DROP POLICY IF EXISTS "integrations_webhook_lookup" ON "integrations";
CREATE POLICY "integrations_webhook_lookup" ON "integrations"
  FOR SELECT
  USING (current_setting('app.webhook_lookup', true) = 'true');
