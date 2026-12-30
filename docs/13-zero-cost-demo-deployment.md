# EstateAI Zero-Cost Public Demo Deployment Guide (`₹0/Month`)

> **Architecture:** Netlify Free (Starter) + Supabase Mumbai Free + Upstash Redis Free (`rediss://`) + Cloudflare Worker Cron Trigger + `DETERMINISTIC_V1` AI fallback (`SIMULATED` communications & billing).

---

## 1. Provider Stack & Limits

| Component | Provider (`₹0/mo`, No Credit Card) | Key Free Limits |
|---|---|---|
| **Next.js 15 + API + SSR** | **Netlify Free (Starter)** | `300` credits/mo hard stop (zero overage charges); `1024 MB` Node.js 22 functions; commercial demo allowed |
| **PostgreSQL + `pgvector`** | **Supabase Free (Mumbai `ap-south-1`)** | `500 MB` DB, `5 GB` egress/mo, pauses after `7` days inactivity, manual `pg_dump` backups |
| **Redis (`rediss://`)** | **Upstash Redis Free** | `256 MB`, `500,000` commands/mo (used for rate limiting & cache only — no Celery polling) |
| **Scheduled Workflows** | **Cloudflare Workers Cron** | `100,000` req/day free (`infra/cloudflare-cron/`); replaces local Celery Beat |
| **AI / ML** | **Built-in `DETERMINISTIC_V1`** | Zero external cost; local Ollama + FastAPI preserved for local development |
| **Comms & Billing** | **SIMULATED Mode** | Zero external WhatsApp, Email, Voice, or Stripe/Razorpay charges |

---

## 2. Deployment Steps (When Authorized)

1. **Netlify Site Setup:**
   - Connect GitHub repository `ragul-yaglob/EstateAi` (`main` branch).
   - Netlify automatically reads root [netlify.toml](../../netlify.toml) (`base = "apps/web"`, `command = "npx prisma generate && npm run build"`, `NODE_VERSION = "22"`, `@netlify/plugin-nextjs`).
   - Configure all environment variables from [env.demo.example](../../infra/docker/env.demo.example) in Netlify Site Settings (keep `DISABLE_PUBLIC_REGISTRATION="true"` for invite-only demos, `AI_FALLBACK_MODE="deterministic"`, `AI_SERVICE_URL="disabled"`, `TRUSTED_PROXY_IPS="*"`, and `NEXT_PUBLIC_APP_URL="https://<your-site>.netlify.app"`).
2. **Cloudflare Scheduled Worker (`infra/cloudflare-cron/`):**
   - Deploy from `infra/cloudflare-cron/` using Wrangler (`wrangler deploy`).
   - Set secrets via `wrangler secret put`:
     - `ESTATEAI_APP_URL` = `https://<your-site>.netlify.app`
     - `INTERNAL_SERVICE_SECRET` = exact secret configured in Netlify
   - Crons execute every `5` minutes (`/api/v1/workflows/internal/dispatch-due`) and daily at `02:00 UTC` (`/api/v1/voice/internal/cleanup-recordings`).
3. **Post-Deploy Verification:**
   - `GET https://<your-site>.netlify.app/api/v1/health` -> `200 OK` (`status: "ok"`).
   - `GET /api/v1/ready` with `X-Internal-Service-Secret` -> `database: "connected"`, `aiService.status: "deterministic_fallback"`.
   - Verify `POST /api/v1/auth/register` returns `403 PUBLIC_REGISTRATION_DISABLED` when `DISABLE_PUBLIC_REGISTRATION="true"`.

---

## 3. Known Free-Tier Limitations

- **Not 24/7 Production SLA:** Supabase Free pauses after `7` days of zero activity; Netlify Free pauses if `300` monthly credits are exhausted (`15` credits per deploy, `20` credits/GB bandwidth, `~10` credits/GB-hour compute).
- **No Continuous Celery / Local Ollama:** Heavy ML model training (`LightGBM` / `ONNX`) and local `llama3.1:8b` require running `services/ai` locally or provisioning a cloud VM (Phase 12 DigitalOcean `BLR1` guide).
- **Manual Backups:** Automated PITR is unavailable on Supabase Free; run `pg_dump -Fc` manually before schema changes.
