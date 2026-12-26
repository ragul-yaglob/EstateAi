-- Least-privilege RLS policies for tables enabled by Supabase rls_auto_enable (0001-0006)

-- 1. companies
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "companies" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "companies_tenant_isolation" ON "companies";
CREATE POLICY "companies_tenant_isolation" ON "companies"
    FOR SELECT
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    );
CREATE POLICY "companies_insert_registration" ON "companies"
    FOR INSERT
    WITH CHECK (
        current_setting('app.is_super_admin', true) = 'true'
        OR current_setting('app.auth_registration', true) = 'true'
    );
CREATE POLICY "companies_update_tenant" ON "companies"
    FOR UPDATE
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    )
    WITH CHECK (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    );

-- 2. users
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "users_tenant_isolation" ON "users";
CREATE POLICY "users_select_scoped" ON "users"
    FOR SELECT
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
        OR "email" = NULLIF(current_setting('app.auth_login_email', true), '')
        OR (
            NULLIF(current_setting('app.auth_user_id', true), '') IS NOT NULL
            AND "id" = NULLIF(current_setting('app.auth_user_id', true), '')::uuid
        )
    );
CREATE POLICY "users_insert_scoped" ON "users"
    FOR INSERT
    WITH CHECK (
        current_setting('app.is_super_admin', true) = 'true'
        OR current_setting('app.auth_registration', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    );
CREATE POLICY "users_update_scoped" ON "users"
    FOR UPDATE
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
        OR (
            NULLIF(current_setting('app.auth_user_id', true), '') IS NOT NULL
            AND "id" = NULLIF(current_setting('app.auth_user_id', true), '')::uuid
        )
    )
    WITH CHECK (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
        OR (
            NULLIF(current_setting('app.auth_user_id', true), '') IS NOT NULL
            AND "id" = NULLIF(current_setting('app.auth_user_id', true), '')::uuid
        )
    );

-- 3. sessions
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sessions" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "sessions_tenant_isolation" ON "sessions";
CREATE POLICY "sessions_select_update_scoped" ON "sessions"
    FOR SELECT
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR "token_hash" = NULLIF(current_setting('app.session_token_hash', true), '')
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    );
CREATE POLICY "sessions_insert_scoped" ON "sessions"
    FOR INSERT
    WITH CHECK (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.auth_user_id', true), '') IS NOT NULL
            AND "user_id" = NULLIF(current_setting('app.auth_user_id', true), '')::uuid
        )
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    );
CREATE POLICY "sessions_update_scoped" ON "sessions"
    FOR UPDATE
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR "token_hash" = NULLIF(current_setting('app.session_token_hash', true), '')
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    )
    WITH CHECK (
        current_setting('app.is_super_admin', true) = 'true'
        OR "token_hash" = NULLIF(current_setting('app.session_token_hash', true), '')
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    );

-- 4. global_voice_dnds (read by authenticated tenants/voice checks; write by SUPER_ADMIN only)
ALTER TABLE "global_voice_dnds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "global_voice_dnds" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "global_voice_dnds_read" ON "global_voice_dnds";
CREATE POLICY "global_voice_dnds_read" ON "global_voice_dnds"
    FOR SELECT
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR current_setting('app.voice_global_read', true) = 'true'
        OR NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
    );
CREATE POLICY "global_voice_dnds_super_admin_write" ON "global_voice_dnds"
    FOR ALL
    USING (current_setting('app.is_super_admin', true) = 'true')
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true');

-- 5. platform_voice_controls (read by authenticated tenants/voice checks; write by SUPER_ADMIN only)
ALTER TABLE "platform_voice_controls" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_voice_controls" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "platform_voice_controls_read" ON "platform_voice_controls";
CREATE POLICY "platform_voice_controls_read" ON "platform_voice_controls"
    FOR SELECT
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR current_setting('app.voice_global_read', true) = 'true'
        OR NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
    );
CREATE POLICY "platform_voice_controls_super_admin_write" ON "platform_voice_controls"
    FOR ALL
    USING (current_setting('app.is_super_admin', true) = 'true')
    WITH CHECK (current_setting('app.is_super_admin', true) = 'true');
