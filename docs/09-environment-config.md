# 09. Environment Configuration Structure

## 1. Configuration Principles
- Zero secrets committed to Git. Only `.env.example` is tracked.
- All configuration validated at startup (Zod in `apps/web/src/lib/env.ts`, Pydantic `BaseSettings` in `services/ai/app/core/config.py`).
- Missing required secrets fail fast with explicit diagnostic errors.

## 2. Environment Variable Groups

| Group | Variables | Scope |
| :--- | :--- | :--- |
| **Database** | `DATABASE_URL`, `DIRECT_URL` | Next.js + Prisma + FastAPI (read) |
| **Security** | `SESSION_SECRET`, `INTERNAL_SERVICE_SECRET`, `ENCRYPTION_MASTER_KEY` | Next.js & FastAPI |
| **App URLs** | `NEXT_PUBLIC_APP_URL`, `AI_SERVICE_URL` | Next.js |
| **Redis / Celery** | `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` | Next.js + FastAPI + Celery |
| **Ollama / AI** | `OLLAMA_BASE_URL`, `OLLAMA_DEFAULT_MODEL`, `EMBEDDING_MODEL_NAME` | FastAPI |
| **WhatsApp (Stage 4)** | `WHATSAPP_API_VERSION`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | Next.js (per-tenant tokens stored encrypted in DB) |
| **Email (Stage 5)** | `DEFAULT_SMTP_HOST`, `DEFAULT_SMTP_PORT`, `DEFAULT_SMTP_FROM` | Next.js / Celery |
| **Voice / SIP (Stage 6)** | `ASTERISK_ARI_URL`, `THUNAIVI_GATEWAY_URL`, `WHISPER_MODEL`, `PIPER_VOICE_PATH` | FastAPI / Voice worker |

## 3. Hosting Separation
- **Vercel (`apps/web`)**: Receives `DATABASE_URL` (pooled), `SESSION_SECRET`, `INTERNAL_SERVICE_SECRET`, `ENCRYPTION_MASTER_KEY`, `AI_SERVICE_URL`, `REDIS_URL`, `NEXT_PUBLIC_APP_URL`.
- **Persistent AI Host (`services/ai` + `celery` + `ollama`)**: Receives `AI_SERVICE_HOST`, `AI_SERVICE_PORT`, `INTERNAL_SERVICE_SECRET`, `DATABASE_URL`, `REDIS_URL`, `OLLAMA_BASE_URL`.
