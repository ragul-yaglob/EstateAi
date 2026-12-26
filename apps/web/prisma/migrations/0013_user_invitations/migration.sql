CREATE TABLE "user_invitations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "invited_by_user_id" UUID NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "full_name" VARCHAR(140) NOT NULL,
    "role" "UserRole" NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_invitations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "user_invitations_role_allowed" CHECK ("role" IN ('COMPANY_ADMIN', 'SALES_MANAGER', 'SALES_REP')),
    CONSTRAINT "user_invitations_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "user_invitations_invited_by_user_id_fkey"
        FOREIGN KEY ("invited_by_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "user_invitations_token_hash_key" ON "user_invitations"("token_hash");
CREATE UNIQUE INDEX "uq_user_invitations_pending_company_email"
    ON "user_invitations"("company_id", "email")
    WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
CREATE INDEX "idx_user_invitations_company_email"
    ON "user_invitations"("company_id", "email", "created_at" DESC);

ALTER TABLE "user_invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_invitations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "user_invitations_tenant_isolation" ON "user_invitations"
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR "token_hash" = NULLIF(current_setting('app.invitation_token_hash', true), '')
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
