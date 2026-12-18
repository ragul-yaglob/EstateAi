# 03. Multi-Tenant Security Design

## 1. Threat Model & Non-Negotiables
In a multi-tenant real estate SaaS, the highest-severity risk is **Cross-Tenant Data Leakage (IDOR / BOLA)**—a user in Company A reading or mutating leads, conversations, or credentials belonging to Company B.

Security controls are enforced exclusively on the **server side** across three independent layers (defense-in-depth).

## 2. Three-Layer Tenant Isolation Architecture

### Layer 1: Authenticated Session & Tenant Context Binding
- Every authenticated API request resolves the user from an **HttpOnly, Secure, SameSite=Lax** session cookie backed by a SHA-256 hashed token stored in PostgreSQL `sessions`.
- The user's `company_id` and `role` are loaded from the database—never trusted from request headers (`X-Company-Id`), query strings, or JSON body fields unless the actor is a verified `SUPER_ADMIN` performing an audited administrative scope action.
- Inactive companies (`status != 'ACTIVE'`) and suspended users (`status != 'ACTIVE'`) are rejected at the auth middleware boundary (`403 Forbidden`).

### Layer 2: Tenant-Scoped Repository / Data Access Pattern
- Application code accesses tenant-owned tables exclusively through tenant-scoped helper functions (`withTenantContext(authContext, ...)`).
- Every `SELECT`, `UPDATE`, and `DELETE` explicitly binds `where: { companyId: ctx.companyId, ... }`.
- Updates and deletes verify record ownership (`updateMany`/`deleteMany` with `{ id, companyId }` or transactional lookup + ownership check) so guessing a UUID never reveals whether a record exists in another tenant (`404 Not Found`).

### Layer 3: PostgreSQL Row-Level Security (RLS)
- Database migrations define RLS policies on tenant-scoped tables:
  ```sql
  ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation_audit_logs ON audit_logs
    USING (
      current_setting('app.is_super_admin', true) = 'true'
      OR company_id::text = current_setting('app.current_company_id', true)
    );
  ```
- Inside `runInTenantTransaction(companyId, isSuperAdmin, fn)`, Prisma sets transaction-local variables (`SET LOCAL app.current_company_id = ...`) before executing queries.

## 3. Additional Application Security Controls

| Control | Implementation |
| :--- | :--- |
| **Password Hashing** | Node `crypto.scrypt` with per-user 16-byte random salt (`N=16384, r=8, p=1`), constant-time `timingSafeEqual` verification. |
| **Session Tokens** | 32-byte cryptographically random opaque token (`crypto.randomBytes(32).toString('base64url')`); only `SHA-256(token)` is stored in `sessions.token_hash`. |
| **Internal Service Auth** | Next.js ↔ FastAPI requests signed with HMAC-SHA256 (`X-Service-Timestamp`, `X-Service-Signature`, `X-Company-Id`) using `INTERNAL_SERVICE_SECRET` and 60s replay window. |
| **Input Validation** | Strict Zod schemas on every API route; unknown keys stripped; payload size limits enforced. |
| **Security Headers** | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, CSP baseline. |
| **Secret Storage** | Integration secrets (WhatsApp tokens, SMTP passwords, SIP keys) encrypted at rest using AES-256-GCM with `ENCRYPTION_MASTER_KEY` before DB persistence. |
| **Audit Logging** | Logins, failed logins, registrations, role changes, tenant mutations, and AI tool executions emit immutable `audit_logs` rows. |
