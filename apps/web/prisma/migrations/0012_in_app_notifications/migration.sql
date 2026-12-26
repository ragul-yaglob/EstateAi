CREATE TYPE "NotificationType" AS ENUM ('SYSTEM', 'FOLLOW_UP', 'APPOINTMENT', 'WORKFLOW', 'CAMPAIGN');

CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "href" VARCHAR(500),
    "dedupe_key" VARCHAR(180),
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notifications_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "notifications_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_notifications_company_user_dedupe"
    ON "notifications"("company_id", "user_id", "dedupe_key");
CREATE INDEX "idx_notifications_user_available"
    ON "notifications"("company_id", "user_id", "available_at", "created_at" DESC);
CREATE INDEX "idx_notifications_user_unread"
    ON "notifications"("company_id", "user_id", "read_at", "available_at", "created_at" DESC);

ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
CREATE POLICY "notifications_tenant_isolation" ON "notifications"
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    )
    WITH CHECK (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    );
