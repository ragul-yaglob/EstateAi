# 07. Backend Architecture (Next.js API & Core Services)

## 1. Layered Request Lifecycle
Every API route under `apps/web/src/app/api/v1/` follows a strict 5-step pipeline:
1. **Request ID & Logging**: Assigns `X-Request-Id` for correlation across Next.js, PostgreSQL, and FastAPI.
2. **Validation**: Parses and validates body/query via Zod schemas (`400 Bad Request` with structured field errors on failure).
3. **Authentication & Tenant Binding**: `requireAuth()` resolves user & `companyId` from `sessions` table (`401 Unauthorized` / `403 Forbidden`).
4. **Authorization (RBAC)**: `requirePermission(ctx, permission)` verifies role capability before touching data.
5. **Service / Repository Execution**: Business logic runs in `apps/web/src/server/services/`, executing Prisma queries scoped to `ctx.companyId`, emitting `audit_logs` and `automation_events` inside the same DB transaction where applicable.

## 2. Standardized API Response Envelope
All endpoints return consistent JSON:
```json
// Success
{
  "ok": true,
  "data": { ... },
  "meta": { "requestId": "req_...", "page": 1, "pageSize": 25, "total": 100 }
}

// Error
{
  "ok": false,
  "error": {
    "code": "FORBIDDEN_INSUFFICIENT_ROLE",
    "message": "Your role cannot modify company integrations.",
    "details": {}
  },
  "meta": { "requestId": "req_..." }
}
```

## 3. Centralized Automation Outbox
When a CRM mutation occurs (e.g., `lead.created` in Stage 3), the service writes to `automation_events` inside the same PostgreSQL transaction as the mutation. A background dispatcher / Celery worker consumes pending events idempotently, ensuring reliable trigger execution without slowing down synchronous user requests.

## 4. Service-to-Service Communication (Next.js → FastAPI)
Next.js communicates with the Python AI Backend via `apps/web/src/server/clients/ai-service.ts`, signing every request with:
- `X-Service-Timestamp`: Unix epoch seconds
- `X-Company-Id`: Verified tenant UUID
- `X-Actor-User-Id`: Verified actor UUID
- `X-Service-Signature`: `HMAC-SHA256(INTERNAL_SERVICE_SECRET, "{timestamp}.{companyId}.{body}")`
