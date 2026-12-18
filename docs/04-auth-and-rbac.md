# 04. Authentication & Authorization (RBAC) Design

## 1. Authentication Flow

### Registration (Company Onboarding)
1. User submits `companyName`, `fullName`, `email`, `password` (minimum 10 characters, complexity validated).
2. Server checks email uniqueness, hashes password via `scrypt`, generates unique URL-safe `company.slug`.
3. Inside a single database transaction:
   - Creates `companies` row (`status = 'ACTIVE'`, `plan_tier = 'STARTER'`).
   - Creates `users` row (`role = 'COMPANY_OWNER'`, `status = 'ACTIVE'`).
   - Creates `sessions` row (7-day TTL) and writes `audit_logs` (`auth.company_registered`).
4. Sets `estateai_session` HttpOnly cookie and returns sanitized user + company metadata (never `passwordHash`).

### Login & Logout
- **Login**: Verifies email + password in constant time. Updates `last_login_at`, creates new `sessions` record, writes `audit_logs` (`auth.login_success` or `auth.login_failed`).
- **Session Verification (`GET /api/v1/auth/me`)**: Validates cookie token hash against `sessions` where `revoked_at IS NULL AND expires_at > NOW()`, checks `user.status == 'ACTIVE'` and `company.status == 'ACTIVE'`.
- **Logout (`POST /api/v1/auth/logout`)**: Sets `revoked_at = NOW()` on current session, clears cookie, logs `auth.logout`.

## 2. Role-Based Access Control (RBAC) Matrix

Five strictly hierarchical/scoped roles are enforced server-side via `requirePermission(ctx, permission)`:

| Permission | `SUPER_ADMIN` | `COMPANY_OWNER` | `COMPANY_ADMIN` | `SALES_MANAGER` | `SALES_REP` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `platform:tenants:manage` | Yes | No | No | No | No |
| `company:settings:write` | Yes | Yes | Yes | No | No |
| `company:billing:manage` | Yes | Yes | No | No | No |
| `team:users:manage` | Yes | Yes | Yes | No | No |
| `team:users:read` | Yes | Yes | Yes | Yes | Limited |
| `leads:read:all` | Yes | Yes | Yes | Yes | Assigned only |
| `leads:write` | Yes | Yes | Yes | Yes | Assigned only |
| `properties:write` | Yes | Yes | Yes | Yes | No |
| `properties:read` | Yes | Yes | Yes | Yes | Yes |
| `workflows:manage` | Yes | Yes | Yes | Yes | No |
| `ai_agents:manage` | Yes | Yes | Yes | No | No |
| `integrations:manage` | Yes | Yes | Yes | No | No |
| `campaigns:manage` | Yes | Yes | Yes | Yes | No |
| `audit_logs:read` | Yes | Yes | Yes | No | No |
| `reports:read` | Yes | Yes | Yes | Yes | Own metrics |

## 3. Server-Side Enforcement Pattern
```ts
const auth = await requireAuth(request);
requireRole(auth, ["COMPANY_OWNER", "COMPANY_ADMIN"]);
// Or fine-grained:
requirePermission(auth, "audit_logs:read");
```
Frontend navigation hides unavailable links for usability, while **every API route and Server Component independently checks `requirePermission()`** before querying or mutating data.
