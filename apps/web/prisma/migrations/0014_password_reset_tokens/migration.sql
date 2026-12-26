CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "password_reset_tokens_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "password_reset_tokens_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");
CREATE INDEX "idx_password_reset_tokens_company_user"
    ON "password_reset_tokens"("company_id", "user_id", "created_at" DESC);
CREATE INDEX "idx_password_reset_tokens_pending"
    ON "password_reset_tokens"("company_id", "user_id", "expires_at")
    WHERE "consumed_at" IS NULL AND "revoked_at" IS NULL;

ALTER TABLE "password_reset_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "password_reset_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "password_reset_tokens_tenant_isolation" ON "password_reset_tokens"
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR "token_hash" = NULLIF(current_setting('app.password_reset_token_hash', true), '')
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
