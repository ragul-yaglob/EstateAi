# 10. Development, Testing & Backup Strategy

## 1. Zero-Cost Local Development Strategy (₹0)
- **PostgreSQL 16 + pgvector** & **Redis 7**: Local Docker containers via `infra/docker/docker-compose.yml`.
- **Ollama**: Local binary or Docker container pulling open-source weights (`qwen2.5:7b` / `llama3.1:8b` / `nomic-embed-text`).
- **Next.js**: Local `npm run dev` on `http://localhost:3000`.
- **FastAPI**: Local `uvicorn app.main:app --reload` on `http://localhost:8000`.

## 2. Automated Testing Pyramid
1. **Unit Tests (Vitest & Pytest)**
   - Password hashing & constant-time verification.
   - RBAC permission matrix across all 5 roles.
   - Tenant isolation guards & HMAC signature generation/verification.
   - Zod & Pydantic schema validation.
2. **Integration Tests**
   - Auth endpoints (`/api/v1/auth/register`, `login`, `logout`, `me`) against repository/DB layer.
   - Cross-tenant denial checks (Company A actor attempting to access Company B audit/team resources).
   - FastAPI `/health`, `/ready`, and HMAC-protected `/api/v1/internal/ping`.
3. **Build & Type Verification**
   - `tsc --noEmit`, `eslint`, `next build`, `prisma validate`.
4. **End-to-End Tests (introduced progressively from Stage 2+)**
   - Playwright browser flows with real PostgreSQL test database.

## 3. Git Checkpoint Workflow
- Each stage runs on a clean Git state with meaningful commits per completed milestone and a stage completion tag (e.g., `stage-1-foundation`).

## 4. Backup & Recovery Plan
- Daily automated `pg_dump --format=custom` backups of PostgreSQL with point-in-time WAL archiving in production.
- Encrypted `.env` / master key escrow stored separately from database backups (`ENCRYPTION_MASTER_KEY` rotation procedure documented before Stage 11).
- Periodic restore drills verifying `pgvector` extension restoration and RLS policy integrity.
