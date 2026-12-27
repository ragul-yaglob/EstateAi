# EstateAI — Real Estate AI Automation SaaS

Enterprise, multi-tenant Real Estate AI Automation platform combining a centralized CRM, event-driven workflow automation, WhatsApp/Email/AI Voice channels (`SIMULATED` mode by default), and CPU-friendly AI/ML intelligence.

---

## Architecture & Repository Layout

```text
EstateAi/
├── apps/web/                     # Next.js 15 (App Router, TypeScript, Tailwind, Prisma, Enterprise Console)
│   ├── Dockerfile                # Multi-stage non-root production web image
│   └── prisma/                   # schema.prisma + sequential migrations 0001–0016
├── services/ai/                  # Python 3.13 FastAPI + LangGraph + Celery + CPU ML/ONNX service
│   ├── Dockerfile                # Multi-stage non-root FastAPI image
│   ├── Dockerfile.worker         # Multi-stage non-root Celery worker image
│   ├── Dockerfile.beat           # Multi-stage non-root Celery Beat scheduler image
│   ├── requirements.txt          # FastAPI, LangGraph, Celery, Redis, pytest dependencies
│   └── requirements-ml.txt       # CPU ML & ONNX embedding stack (LightGBM, scikit-learn, fastembed, onnxruntime)
├── infra/docker/
│   ├── docker-compose.yml        # Local development infrastructure (PostgreSQL pgvector, Redis, optional Ollama)
│   ├── docker-compose.prod.yml   # Isolated production Compose stack (web, ai, workflow worker, ML worker, beat)
│   └── env.production.example    # Production environment template (placeholders only)
├── docs/                         # Architecture, ERD, security, RBAC, design system & testing docs
└── .env.example                  # Local development environment template
```

### Technology Stack
- **Frontend & API Gateway:** Next.js 15, React 19, TypeScript, Tailwind CSS, Zod, Prisma `6.19.3`
- **AI & ML Service:** Python 3.13, FastAPI, LangGraph, Celery 5, LightGBM, scikit-learn, ONNX Runtime, FastEmbed, Ollama
- **Database & Cache:** PostgreSQL 16/17 with `pgvector` + Row-Level Security (`ENABLE + FORCE RLS`), Redis 7

---

## Prerequisites
- Node.js `>= 22` and npm
- Python `3.13`
- Docker Desktop / Docker Engine with Compose v2
- Optional local LLM runtime: Ollama (`llama3.1:8b` or compatible model)

---

## Local Development Setup

### 1. Environment Configuration
Copy `.env.example` to `.env` (repository root) and `apps/web/.env`:
```bash
cp .env.example .env
cp .env.example apps/web/.env
```
Key variables (use placeholders / generated secrets; never commit `.env*`):
- `DATABASE_URL` / `DIRECT_URL`: PostgreSQL connection strings (`?sslmode=require` for remote Supabase)
- `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND`: Redis DBs `0`, `1`, `2`
- `SESSION_SECRET`, `INTERNAL_SERVICE_SECRET`, `ENCRYPTION_MASTER_KEY`: 64-char hex random secrets
- `NEXT_PUBLIC_APP_URL`, `AI_SERVICE_URL`, `OLLAMA_BASE_URL`, `OLLAMA_DEFAULT_MODEL`

### 2. Local PostgreSQL & Redis (Development Stack)
```bash
docker compose -f infra/docker/docker-compose.yml up -d
```
Local dev exposes PostgreSQL on `5432` and Redis on `6380`.

### 3. Prisma Schema & Migrations (`0001`–`0016`)
```bash
cd apps/web
npm install
npx prisma generate
npx prisma migrate deploy
```

### 4. Next.js Web & API (`apps/web`)
```bash
cd apps/web
npm run dev        # Development server on http://localhost:3000
# or production build & start:
npm run build && npm run start
```

### 5. Python FastAPI AI Service (`services/ai`)
```bash
cd services/ai
python -m venv .venv
# Windows: .venv\Scripts\activate  |  Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt -r requirements-ml.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

### 6. Celery Workers & Beat Scheduler (`services/ai`)
Run workflow and ML queues with isolated workers, plus a single Beat scheduler:
```bash
cd services/ai
# Windows local dev requires --pool=solo; Linux supports --concurrency=2
celery -A app.worker.celery_app worker --pool=solo -Q celery,ml_predict,ml_embed,ml_train --loglevel=INFO
celery -A app.worker.celery_app beat --loglevel=INFO
```

---

## Supabase Production Database Configuration

### 1. Connection URLs (Mumbai Session Pooler)
- Use `aws-1-ap-south-1.pooler.supabase.com:5432` with `?sslmode=require` and project-qualified usernames:
  - `DATABASE_URL="postgresql://estateai_app.<project-ref>:<APP_PASSWORD>@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require"`
  - `DIRECT_URL="postgresql://postgres.<project-ref>:<ADMIN_PASSWORD>@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require"`

### 2. Migrations `0001`–`0016` & `NOBYPASSRLS` Runtime Role
- Apply migrations `0001`–`0016` using `postgres.<project-ref>` (`DIRECT_URL`). Migration `0016_noby_pass_rls_policies` enforces least-privilege `ENABLE + FORCE ROW LEVEL SECURITY` on `companies`, `users`, `sessions`, `global_voice_dnds`, and `platform_voice_controls`.
- Create a dedicated `NOBYPASSRLS` runtime role (`estateai_app`) with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`, grant `USAGE` on `public, extensions`, DML on `public` tables, `USAGE, SELECT` on `public` sequences, and revoke all privileges on `public._prisma_migrations` so runtime queries cannot bypass RLS or alter migration history.

---

## Production Dockerfiles & Compose

### 1. Dockerfiles
- `apps/web/Dockerfile`: Multi-stage `node:22-alpine` build running as non-root `nextjs` (`uid 1001`) on port `3000`.
- `services/ai/Dockerfile`: Multi-stage `python:3.13-slim` FastAPI image running as non-root `appuser` (`uid 1001`) on port `8000`.
- `services/ai/Dockerfile.worker`: Non-root Celery worker image (`-Q celery,ml_predict,ml_embed,ml_train --concurrency=2`).
- `services/ai/Dockerfile.beat`: Non-root Celery Beat scheduler image with persistent `/app/run` schedule state.

### 2. Production Compose (`infra/docker/docker-compose.prod.yml`)
1. Prepare `.env.production` at repository root from `infra/docker/env.production.example` (never commit `.env.production`). Use managed Redis (`rediss://...`), external/managed `OLLAMA_BASE_URL`, `https://` `NEXT_PUBLIC_APP_URL`, and `TRUSTED_PROXY_IPS`.
2. Validate configuration:
   ```bash
   docker compose -f infra/docker/docker-compose.prod.yml --env-file .env.production config --quiet
   ```
3. Build & run isolated stack (`estateai-prod`, web bound to `127.0.0.1:3100:3000`, FastAPI internal-only `8000`, with 30s worker shutdown grace period and JSON log rotation):
   ```bash
   docker compose -p estateai-prod -f infra/docker/docker-compose.prod.yml --env-file .env.production up -d --build
   ```
4. For public HTTPS/TLS edge termination (`--profile edge`), provision real DNS records and TLS certificates (`fullchain.pem`, `privkey.pem`) as documented in `infra/docker/nginx/README.md`.

### 3. Health & Readiness Probes
- Web Public Liveness: `GET /api/v1/health` (shallow `200 OK` status without exposing internal dependencies)
- Web Deep Readiness: `GET /api/v1/ready` (checks PostgreSQL and AI service; detailed dependency status requires `X-Internal-Service-Secret` or `SUPER_ADMIN`/`COMPANY_ADMIN` session)
- AI Service: `GET /health` and `GET /ready` (verifies FastAPI, Ollama, Redis, and Celery workflow heartbeat)
- Workers: `celery -A app.worker.celery_app inspect ping`
- Beat: `/app/run/celerybeat.pid` presence and 30s Redis heartbeat (`estateai:workflow_worker:heartbeat`)

---

## Security, Backup & Recovery Guidance
- **Security:** Keep `SESSION_SECRET`, `INTERNAL_SERVICE_SECRET`, and `ENCRYPTION_MASTER_KEY` out of source control (`.gitignore` and `.dockerignore` exclude `.env`, `.env.*`, `*.dump`, `*.bak`, `*.pem`, `*.key`). Production mode rejects default `ENCRYPTION_MASTER_KEY` and `dev_only_` secrets. Public auth routes (`/api/v1/auth/login`, `/register`, `/password-reset/complete`, `/invitations/accept`) enforce Redis-backed rate limiting with spoof-resistant proxy IP extraction (`TRUSTED_PROXY_IPS`). Keep external WhatsApp, Email, Voice, and Billing in `SIMULATED` / read-only mode until provider onboarding.
- **Supabase Backup & PITR Requirements:** Enable Supabase automated daily backups and Point-in-Time Recovery (PITR) on the production project (recommended minimum 7–30 day PITR retention depending on compliance). *Note: PITR activation and live Supabase restore drills are operational prerequisites and are not claimed as active until verified in the Supabase dashboard.*
- **`pg_dump` Procedure (Using `DIRECT_URL` `postgres` Role):**
  ```bash
  pg_dump "$DIRECT_URL" -Fc --no-owner --no-acl -f estateai_backup_$(date +%Y%m%d_%H%M%S).dump
  pg_restore --list estateai_backup_*.dump | head -n 40
  ```
- **Restore Procedure (To Isolated Target Database — Never Overwrite Production Blindly):**
  ```bash
  pg_restore --dbname="$RESTORE_TARGET_DIRECT_URL" --clean --if-exists --no-owner --no-acl estateai_backup_YYYYMMDD_HHMMSS.dump
  ```
- **Recovery Verification Checklist:**
  1. Confirm `pg_restore --list` succeeds with zero archive errors before any migration or release.
  2. Restore into an isolated staging/recovery database and verify row counts on `companies`, `users`, `leads`, `properties`, `workflows`, and `_prisma_migrations`.
  3. Verify `ENABLE` and `FORCE ROW LEVEL SECURITY` policies remain intact and `estateai_app` retains `NOBYPASSRLS`.
  4. Verify `GET /api/v1/ready` with `X-Internal-Service-Secret` returns `database: connected`.
  5. Use `/console/operations` (`POST /api/v1/operations/recover`) for audited recovery of overdue approvals, abandoned automation events, and stale AI runs.

---

## Testing Commands
```bash
# Web TypeScript, ESLint, Prisma & Vitest (from apps/web)
npx prisma validate
npx tsc --noEmit
npm run lint
npm test

# Python AI & ML Suite (from services/ai)
.venv/Scripts/python -m pytest   # or pytest
```

---

## Architecture & Design Documentation
- [01. System Architecture](docs/01-architecture.md)
- [02. Database Entity Relationship Design](docs/02-database-erd.md)
- [03. Multi-Tenant Security Design](docs/03-multi-tenant-security.md)
- [04. Authentication & RBAC Design](docs/04-auth-and-rbac.md)
- [05. Enterprise Design System](docs/05-design-system.md)
- [06. Reusable Component Architecture](docs/06-component-architecture.md)
- [07. Backend Architecture](docs/07-backend-architecture.md)
- [08. AI Service Architecture](docs/08-ai-service-architecture.md)
- [09. Environment Configuration](docs/09-environment-config.md)
- [10. Development, Testing & Backup Strategy](docs/10-dev-and-testing-strategy.md)
