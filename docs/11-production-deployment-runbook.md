# EstateAI Production Deployment, Migration & Recovery Runbook

> **Status:** Prepared for Phase 12 production rollout. Do **not** execute database migrations, push commits, or activate external providers without explicit operational authorization.

---

## 1. Git Release Preparation & Recommended Commit Sequence

Before tagging or deploying, verify `git fsck --no-progress`, `WORKTREE_SECRET_HITS=0`, and commit the pending Phase 10–12 changes in three dependency-ordered local commits on `main`:

1. **Commit A — Production Edge, CI/CD & Compose Hardening (Phase 10 & 12):**
   - `.github/workflows/ci.yml`
   - `apps/web/Dockerfile`, `apps/web/next.config.ts`, `apps/web/src/lib/env.ts`
   - `apps/web/src/server/security/rate-limit.ts`, `apps/web/src/server/http/api-response.ts`
   - `apps/web/src/app/api/v1/auth/{login,register,password-reset/complete,invitations/accept}/route.ts`
   - `apps/web/src/app/api/v1/{health,ready}/route.ts`
   - `infra/docker/docker-compose.prod.yml`, `infra/docker/env.production.example`, `infra/docker/nginx/*`
   - `services/ai/app/core/config.py`, `apps/web/src/server/security/__tests__/phase10-hardening.test.ts`, `services/ai/tests/test_phase10_config.py`
2. **Commit B — Database Migrations `0017`–`0018` & Phase 11 Provider/Billing Architecture:**
   - `apps/web/prisma/schema.prisma`
   - `apps/web/prisma/migrations/0017_force_rls_early_tables/migration.sql`
   - `apps/web/prisma/migrations/0018_phase11_providers_billing/migration.sql`
   - `apps/web/src/server/security/{crypto,webhook-security}.ts`
   - `apps/web/src/server/services/{provider-infra,billing,email,whatsapp}.service.ts`
   - `apps/web/src/server/{billing,email,voice,whatsapp}/provider.ts`
   - `apps/web/src/app/api/v1/{billing,integrations/dlq,voice/internal,webhooks}/**`
   - `apps/web/src/app/console/{billing,integrations}/page.tsx`
   - `services/ai/app/worker/{celery_app,comms_tasks}.py`
   - `apps/web/src/server/services/__tests__/phase11-providers-billing.test.ts`, `services/ai/tests/test_phase11_comms_tasks.py`
3. **Commit C — Documentation & Master Status:**
   - `README.md`, `docs/11-production-deployment-runbook.md`, `ESTATEAI_DEVELOPMENT_MASTER_STATUS.md`

### Release Checklist
- [ ] `npx prisma validate && npx tsc --noEmit && npm run lint && npx vitest run` (`apps/web`)
- [ ] `pytest -q` (`services/ai` with Redis reachable)
- [ ] `docker compose -f infra/docker/docker-compose.prod.yml --env-file infra/docker/env.production.example config --quiet`
- [ ] `docker build --check` on all 4 Dockerfiles
- [ ] Confirm `.env`, `apps/web/.env`, `.env.production` are git-ignored and `0` secrets exist in `git diff`
- [ ] Tag release (e.g., `v1.0.0-rc1`) and push `main` to `origin/main` only when authorized

---

## 2. Database Migration Runbook (`0017`–`0018` on Supabase Mumbai)

### Pre-Migration Backup (Mandatory)
```bash
pg_dump "$DIRECT_URL" -Fc --no-owner --no-acl -f estateai_pre_0017_0018_$(date +%Y%m%d_%H%M%S).dump
pg_restore --list estateai_pre_0017_0018_*.dump | head -n 40
```

### Execute Migrations (`DIRECT_URL` `postgres` Role)
```bash
cd apps/web
npx prisma migrate deploy
npx prisma migrate status
```

### Post-Migration SQL Verification Queries (Read-Only)
```sql
-- 1. Confirm 18/18 migrations applied
SELECT migration_name, finished_at, rolled_back_at
FROM _prisma_migrations
ORDER BY finished_at DESC LIMIT 5;

-- 2. Confirm FORCE RLS on 0001-0007 + 0018 tables
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relkind = 'r'
  AND relname IN (
    'leads','customers','properties','integrations','workflows',
    'subscription_plans','tenant_subscriptions','billing_invoices',
    'payment_transactions','billing_refunds','usage_meter_records','communication_dlq_items'
  )
ORDER BY relname;

-- 3. Confirm estateai_app runtime role attributes and NOBYPASSRLS
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'estateai_app';

-- 4. Confirm integrations_webhook_lookup policy exists
SELECT policyname, cmd FROM pg_policies WHERE tablename = 'integrations';
```

### Rollback Considerations
- `0017_force_rls_early_tables`: Strictly `ALTER TABLE ... FORCE ROW LEVEL SECURITY`; reversible via `NO FORCE ROW LEVEL SECURITY` if needed.
- `0018_phase11_providers_billing`: Purely additive new tables/enums plus `integrations_webhook_lookup` policy; if a rollback is required before production writes, drop the new policy/tables/types in reverse order or restore from the pre-migration `pg_dump` snapshot into an isolated database.

---

## 3. Production Deployment & Rollback (`estateai-prod`)

1. Provision target host `.env.production` from `infra/docker/env.production.example`:
   - `NEXT_PUBLIC_APP_URL="https://<your-domain>"`
   - `REDIS_URL="rediss://..."`, `CELERY_BROKER_URL="rediss://..."`, `CELERY_RESULT_BACKEND="rediss://..."`
   - `TRUSTED_PROXY_IPS="<proxy-cidr-or-ip>"`
   - `OLLAMA_BASE_URL="https://<internal-llm-endpoint>"`
   - `DATABASE_URL` (`estateai_app` `NOBYPASSRLS`) and `DIRECT_URL` (`postgres` migration role)
2. Mount valid TLS certificates (`fullchain.pem`, `privkey.pem`) into `TLS_CERT_DIR` (`./nginx/certs`).
3. Start stack with edge TLS:
   ```bash
   docker compose -p estateai-prod -f infra/docker/docker-compose.prod.yml --env-file .env.production --profile edge up -d --build
   ```
4. **Rollback:** Re-deploy previous `IMAGE_TAG` (`IMAGE_TAG=<prev> docker compose -p estateai-prod ... up -d --no-build`) and restore DB snapshot only if a breaking data migration occurred.

---

## 4. Monitoring, Error Tracking, Logs & Disaster Recovery

- **Uptime Checks:** Poll `GET https://<domain>/api/v1/health` (public shallow liveness, `200 OK`) every 30–60s; alert on 2 consecutive non-200 responses.
- **Internal Deep Readiness:** Poll `GET /api/v1/ready` with `X-Internal-Service-Secret` from internal monitoring to track PostgreSQL and FastAPI AI status without exposing topology publicly.
- **Centralized Logs:** Docker `json-file` rotation (`10m`, `5` files) is configured on every service; ship container stdout/stderr via Vector/Promtail/CloudWatch agent in production.
- **Error Tracking & Alerts:** Configure Sentry/OpenTelemetry DSN at deployment time and alert on:
  - `/api/v1/ready` `503` (`database: unavailable`)
  - Celery worker heartbeat expiry (`estateai:workflow_worker:heartbeat` or `estateai:ml_worker:heartbeat:*`)
  - `CommunicationDlqItem` pending count spike or circuit-breaker `OPEN` state on `/console/operations`
- **Supabase PITR & Restore Drill (Monthly/Pre-Launch):**
  1. Enable automated daily backups + PITR in Supabase dashboard.
  2. Restore latest `pg_dump` or PITR snapshot to an isolated staging database.
  3. Run post-restore row-count and `FORCE RLS` / `NOBYPASSRLS` checks before signing off.
