# EstateAI Cloudflare Cron Dispatcher (₹0/Month)

Replaces local Celery Beat for the ₹0/month public demo by sending HMAC-signed `POST` requests to:
- `*/5 * * * *` -> `POST /api/v1/workflows/internal/dispatch-due`
- `0 2 * * *` -> `POST /api/v1/voice/internal/cleanup-recordings`

## Required Secrets (Set via `wrangler secret put` — Never Commit)
- `ESTATEAI_APP_URL` — e.g. `https://<your-site>.netlify.app`
- `INTERNAL_SERVICE_SECRET` — exact 64-char hex secret configured in Netlify
