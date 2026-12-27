# EstateAI Production TLS Reverse Proxy

This directory contains the Nginx reverse-proxy template ([estateai.conf.template](estateai.conf.template)) used by `infra/docker/docker-compose.prod.yml` when started with `--profile edge`.

## Prerequisites Before Enabling `--profile edge`

TLS is **not** operational until real DNS records and certificates are provisioned:

1. **DNS:** Point your production hostname (`TLS_DOMAIN`, e.g., `app.example.com`) `A`/`AAAA` records to the host/load balancer public IP.
2. **TLS Certificate Provisioning:** Obtain valid certificates (e.g., via Certbot / Let's Encrypt or your cloud CA) and place `fullchain.pem` and `privkey.pem` inside `TLS_CERT_DIR` (default `./nginx/certs`). Do **not** use self-signed or placeholder certificates in production.
3. **Environment Alignment:**
   - Set `NEXT_PUBLIC_APP_URL="https://<your-domain>"` so Next.js issues `Secure` session cookies and `Strict-Transport-Security` headers.
   - Set `TRUSTED_PROXY_IPS` to your proxy/bridge subnet so `extractTrustedClientIp()` trusts only proxy-appended forwarding headers.
4. **Firewall:** Allow inbound TCP `80` (ACME / HTTP->HTTPS redirect) and `443` (HTTPS), and keep `web` (`127.0.0.1:3100`) and `ai` (`8000`) private.
