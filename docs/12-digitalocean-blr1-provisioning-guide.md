# EstateAI Production Provisioning Guide — DigitalOcean Bangalore (`BLR1`)

> **Status:** Planning & preparation guide only. Do **not** provision resources, register domains, or activate live communication/payment providers without explicit authorization.

---

## 1. Approved Production Architecture

- **Cloud Provider & Region:** DigitalOcean — Bangalore (`BLR1`)
- **Compute VM:** `8 vCPU / 16 GB RAM`, SSD (`100 GB+` recommended)
- **Database:** Existing Supabase Mumbai (`ap-south-1`, PostgreSQL `17.12`, `pgvector`, migrations `0001`–`0018` applied, `estateai_app` `NOBYPASSRLS`)
- **Cache / Broker:** DigitalOcean Managed Valkey in `BLR1` with TLS (`rediss://`)
- **LLM:** Managed LLM API initially (`OLLAMA_BASE_URL` / OpenAI-compatible endpoint)
- **Reverse Proxy & TLS:** Nginx `1.27-alpine` (`--profile edge`) + Let's Encrypt
- **Communications & Payments:** `SIMULATED` / disabled by default

---

## 2. DigitalOcean Droplet Provisioning Checklist (`BLR1`)

- [ ] **OS Image:** Select **Ubuntu 24.04 LTS (Noble Numbat)** x64.
- [ ] **Size & Region:** Select `BLR1` (Bangalore), `8 vCPU / 16 GB RAM`, SSD (Premium/Regular NVMe), automated weekly/daily Droplet backups enabled.
- [ ] **Authentication:** Provision using **SSH key authentication only** (Ed25519 key); disable password auth during creation.
- [ ] **Non-Root Deployment User:**
  ```bash
  adduser --disabled-password --gecos "" deploy
  usermod -aG sudo deploy
  mkdir -p /home/deploy/.ssh && cp ~/.ssh/authorized_keys /home/deploy/.ssh/
  chown -R deploy:deploy /home/deploy/.ssh && chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys
  ```
- [ ] **SSH Hardening (`/etc/ssh/sshd_config`):**
  - `PermitRootLogin no`
  - `PasswordAuthentication no`
  - `PubkeyAuthentication yes`
  - `X11Forwarding no`
  - Reload: `systemctl reload ssh`
- [ ] **Docker Engine & Compose v2:** Install official `docker-ce`, `docker-ce-cli`, `containerd.io`, and `docker-compose-plugin`; add `deploy` to `docker` group (`usermod -aG docker deploy`).
- [ ] **Firewall (DigitalOcean Cloud Firewall + UFW):**
  - Inbound allow: `22/tcp` (restricted to admin IP/CIDR), `80/tcp` (`0.0.0.0/0` for ACME + HTTPS redirect), `443/tcp` (`0.0.0.0/0` HTTPS).
  - Deny all other inbound ports (`3000`, `3100`, `8000`, `6379`, `6380` must never be public).
- [ ] **Disk Layout & Capacity:**
  - `/var/lib/docker`: `>= 60 GB` free for images, build cache, and `estateai-prod-ai-artifacts` / `estateai-prod-beat-run`.
  - Docker JSON log rotation (`10m`, `5` files) is enforced in `infra/docker/docker-compose.prod.yml`.
- [ ] **Automated OS Security Updates & Monitoring:**
  - Enable `unattended-upgrades` (`dpkg-reconfigure -plow unattended-upgrades`).
  - Enable DigitalOcean Droplet Monitoring agent for CPU, memory, disk I/O, and bandwidth alerts.

---

## 3. Managed Valkey (`BLR1`) Checklist

- [ ] **Region:** Provision DigitalOcean Managed Valkey in **`BLR1`** (same datacenter as Droplet) and add the Droplet as a **Trusted Source** in Valkey firewall rules.
- [ ] **TLS & Authentication:** Require TLS (`rediss://`, default Managed Valkey port `25061`) and ACL/password authentication (`default:<PASSWORD>`).
- [ ] **Database Separation:**
  - `REDIS_URL="rediss://default:<PASSWORD>@<VALKEY_HOST>:25061/0"` (Next.js auth/webhook rate limiting & cache)
  - `CELERY_BROKER_URL="rediss://default:<PASSWORD>@<VALKEY_HOST>:25061/1"` (Celery queues: `celery`, `ml_predict`, `ml_embed`, `ml_train`, `comms_outbound`, `comms_dlq`)
  - `CELERY_RESULT_BACKEND="rediss://default:<PASSWORD>@<VALKEY_HOST>:25061/2"` (Celery results & heartbeats)
- [ ] **Eviction Policy & Pool Sizing:** Configure `noeviction` so Celery broker keys and distributed locks are never evicted under memory pressure; use `>= 1 GB` node for production concurrency.
- [ ] **Connectivity Verification (From Droplet):**
  ```bash
  redis-cli --tls -u "rediss://default:<PASSWORD>@<VALKEY_HOST>:25061/0" PING
  ```
- [ ] **Failover & Backup:** Enable multi-node standby if HA is required; verify automated RDB/AOF snapshots in DigitalOcean console.

---

## 4. Domain, DNS & HTTPS Checklist (Let's Encrypt)

- [ ] **Domain Registration:** Register primary domain (e.g., `estateai.in` / `estateai.app`). *(Do not register or modify DNS without authorization.)*
- [ ] **DNS Records:**
  - `A` record: `app.<domain>` -> `<DROPLET_PUBLIC_IPV4>` (TTL `300s`)
  - `AAAA` record (if IPv6 enabled): `app.<domain>` -> `<DROPLET_PUBLIC_IPV6>`
  - Optional `A` record: `webhooks.<domain>` -> `<DROPLET_PUBLIC_IPV4>` (or CNAME to `app.<domain>`)
- [ ] **Let's Encrypt Certificate Issuance (On Droplet, before starting `--profile edge`):**
  ```bash
  sudo apt-get install -y certbot
  sudo certbot certonly --standalone -d app.<domain> --agree-tos -m ops@<domain> --non-interactive
  sudo mkdir -p /opt/estateai/certs
  sudo cp /etc/letsencrypt/live/app.<domain>/fullchain.pem /opt/estateai/certs/fullchain.pem
  sudo cp /etc/letsencrypt/live/app.<domain>/privkey.pem /opt/estateai/certs/privkey.pem
  ```
- [ ] **Automatic Renewal Hook:** Configure Certbot deploy hook to copy renewed certs to `/opt/estateai/certs/` and run `docker exec estateai-prod-proxy nginx -s reload`.
- [ ] **Nginx & Trusted Proxy Verification:**
  - Set `TLS_DOMAIN="app.<domain>"` and `TLS_CERT_DIR="/opt/estateai/certs"`.
  - Set `NEXT_PUBLIC_APP_URL="https://app.<domain>"` (enables `Secure` cookies and HSTS).
  - Inspect actual Docker bridge subnet (`docker network inspect estateai-prod-network -f '{{range .IPAM.Config}}{{.Subnet}}{{end}}'`) and set `TRUSTED_PROXY_IPS` to that exact subnet (e.g., `172.18.0.0/16`) so `extractTrustedClientIp()` trusts only `estateai-prod-proxy`.

---

## 5. Production Environment Configuration Summary

Prepare `.env.production` on the target server (from `infra/docker/env.production.example`, never committed to Git):

| Variable | Target Value / Requirement | Notes |
|---|---|---|
| `DATABASE_URL` | `postgresql://estateai_app.<project-ref>:<APP_PW>@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require` | Runtime `NOBYPASSRLS` role |
| `DIRECT_URL` | `postgresql://postgres.<project-ref>:<ADMIN_PW>@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require` | Migration-only role (omit on runtime-only nodes if desired) |
| `REDIS_URL` / `CELERY_*` | `rediss://default:<PW>@<VALKEY_HOST>:25061/{0,1,2}` | TLS Managed Valkey (`BLR1`) |
| `OLLAMA_BASE_URL` | `https://<managed-llm-endpoint>` | Managed LLM API endpoint + secret if required |
| `NEXT_PUBLIC_APP_URL` | `https://app.<domain>` | Activates `Secure` cookies & HSTS |
| `TRUSTED_PROXY_IPS` | `<docker-proxy-subnet>` | Verified from `estateai-prod-network` |
| `SESSION_SECRET`, `INTERNAL_SERVICE_SECRET`, `ENCRYPTION_MASTER_KEY` | Fresh 64-char random hex values (`openssl rand -hex 32`) | Default/dev values rejected in production |
| `WHATSAPP_*`, `DEFAULT_SMTP_*` | Empty / disabled | Keeps communications & billing `SIMULATED` |

---

## 6. Deployment, Verification & Incident Recovery Runbook

1. **Initial Server Setup & Checkout:** Clone repository to `/opt/estateai` as `deploy` user; copy `.env.production` (`chmod 600 .env.production`).
2. **Validate & Build Images:**
   ```bash
   docker compose -f infra/docker/docker-compose.prod.yml --env-file .env.production config --quiet
   IMAGE_TAG=v1.0.0 docker compose -p estateai-prod -f infra/docker/docker-compose.prod.yml --env-file .env.production --profile edge build
   ```
3. **Start Stack:**
   ```bash
   IMAGE_TAG=v1.0.0 docker compose -p estateai-prod -f infra/docker/docker-compose.prod.yml --env-file .env.production --profile edge up -d
   ```
4. **Post-Deploy Verification:**
   - Containers: `docker compose -p estateai-prod ps` (all 6 services `healthy`).
   - HTTPS & Headers: `curl -I https://app.<domain>/api/v1/health` -> `200 OK`, `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options: DENY`.
   - HTTP Redirect: `curl -I http://app.<domain>/` -> `301 Moved Permanently` to `https://`.
   - Deep Readiness (Internal): `curl -H "X-Internal-Service-Secret: $INTERNAL_SERVICE_SECRET" https://app.<domain>/api/v1/ready` -> `database: connected`, `aiService.status: ok`.
   - Workers: `docker exec estateai-prod-worker-workflows celery -A app.worker.celery_app inspect ping`.
5. **Backup Verification:** Verify Supabase daily backup/PITR status in dashboard and run an isolated `pg_restore --list` check on scheduled `pg_dump` archives.
6. **Rollback Procedure:** Set `IMAGE_TAG=<previous-good-tag>` and run `docker compose -p estateai-prod ... up -d --no-build`.
7. **Incident Recovery Checklist:**
   - Check `/console/operations` (`GET /api/v1/operations/reliability`) for DB/AI/Redis/Celery/DLQ status.
   - Inspect container logs (`docker compose -p estateai-prod logs --tail=200 <service>`).
   - Use `/console/operations` safe recovery (`POST /api/v1/operations/recover`) for stuck approvals/events/AI runs.
