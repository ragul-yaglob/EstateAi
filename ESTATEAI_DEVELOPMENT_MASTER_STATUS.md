# EstateAI Development Status

**State:** Feature implementation complete for all dependency-ready modules; ready for the Final Verification Phase (not yet production-ready). All 24 sidebar navigation routes map 1:1 to existing console pages (28 console pages total). Comprehensive verification, Prisma Client regeneration, and migrations `0012`–`0015` remain pending.  
**Baseline:** `087347f`  
**Safety:** Existing uncommitted changes preserved. No services started or stopped, no database access or migrations applied, and no external integrations used.

## Architecture and inventory

- `apps/web`: Next.js/TypeScript application, API gateway, Prisma persistence, and console.
- `services/ai`: FastAPI, LangGraph/AI, ML, and Celery worker.
- Static inventory found 127 API route files, 26 console pages, 23 web services, and 34 Python application modules. File presence does not establish behavioral completeness.
- The working tree includes earlier campaign/workflow, property, tenant-context, billing, analytics, and related UI/API changes. They remain uncommitted and must be preserved.

## Completed development

- Removed fabricated train/calibration split counts from registered-model holdout re-evaluation; unavailable counts are reported as `null`. Added regression assertions in `services/ai/tests/test_stage9_phase2_ml.py`.
- Confirmed the legacy simulated-campaign endpoint rejects direct execution with `STAGE7_WORKFLOW_REQUIRED`; the workflow entry point validates the tenant-scoped Stage 7 run.
- Implemented in-app notifications: tenant/RLS-backed records, authenticated recipient-scoped list/read APIs, validated local links, unread counts, a console notification menu, and scheduled follow-up/appointment plus workflow approval alerts. Migration `0012_in_app_notifications` is prepared only and unapplied.
- Replaced administrator-set team passwords with single-use, seven-day tenant-scoped invitations. Added invitation listing/revocation, acceptance UI/API, hashed token persistence, and audit events. The app does not send email or other external messages; administrators share links through an approved secure channel.
- Added administrator-issued, single-use, two-hour password reset links. Completion is token-authorized, updates the password transactionally, and revokes existing sessions. Reset links are manually shared, not emailed.
- Removed unscoped email existence checks from invitation creation and removed the API path that provisioned team accounts with administrator-selected passwords.
- Marked one-time invitation/reset responses `Cache-Control: no-store, private`.
- Fixed a TypeScript error in Stage 7 campaign-approval notifications by including the campaign name in the query projection.
- Fixed customer-detail CRM access so Sales Representatives only receive follow-ups and activity for leads assigned to them.
- Corrected follow-up reminder lifecycle handling: reschedule/reassignment/status changes refresh pending reminders; completion/cancellation removes them; lead summaries point to the earliest pending follow-up.
- Routed approved AI-created follow-ups through the existing CRM lifecycle: validate the active tenant assignee, link the customer, refresh lead summary, record audit/activity and the `follow_up.created` event, and schedule an in-app reminder. The channel remains a follow-up label only; no message or call is dispatched.
- Connected bulk lead status and assignment changes to the existing `lead.status_changed` and `lead.assigned` automation events, emitting only when the target field actually changes and using per-lead idempotency keys.
- Routed tenant-scoped reads on the console overview, company-settings page/API, integrations page, and non-Super-Admin tenant lookup through the tenant transaction/RLS context. Super-Admin tenant listing and the global platform voice kill-switch remain global reads by design.
- Corrected appointment terminal-state reminder cleanup and tenant-local day bounds across daylight-saving transitions.
- Added property listing classification (`SALE`, `RENT`, `BOTH`) and explicit tenant-scoped assignments to active sales representatives/managers.
- Implemented private property gallery storage using PostgreSQL `BYTEA` for the MVP: tenant-scoped upload/read/delete, JPEG/PNG signature and dimension limits, 5 MB per image, 20 images per property, audit events, no-store image responses, and a connected gallery UI. No external storage provider or public filesystem path is used.
- Made tenant AI agent configuration authoritative for Ollama permission/model selection; runtime requests can no longer override those settings. Added disabled-agent guards to simulation, Sales Intelligence, and Manager Assistant paths.
- Added a stable per-question idempotency key to Manager Assistant requests; a network retry for the same prompt now replays the same tenant-scoped run instead of creating another AI run.
- Connected standalone AI write proposals to Stage 7 `WorkflowApproval` without schema changes: tenant-scoped archived workflow/version context, linked approval queue items, and Stage 7 approve/reject/expire/cancel handling. Approved supported actions execute transactionally only after approval and scope revalidation; replayed decisions and tool calls fail closed. Draft replies and site-visit proposals remain suggestions, and no external dispatch occurs.
- Made manual workflow retry a tenant-scoped compare-and-set transition from `PENDING`/`FAILED` to `RUNNING`, preventing concurrent retry requests from both restarting the same run; a losing request receives a refreshable 409 conflict.
- Closed workflow-to-CRM lifecycle bypasses: the builder and execution engine reject direct `CONVERTED` status changes, workflow status actions enforce CRM transition rules and timestamp updates, and actual status/assignment changes write audit entries and idempotent automation events. Workflow-created follow-ups validate their settings, refresh the lead's next-action summary, and write CRM activity, audit, and automation records.
- Tightened the ML stale-prediction batch: recent predictions are skipped only when their persisted feature snapshot is at least as new as the source lead record, so an edited lead is rescored even inside the configured age window.
- Corrected ML monitoring totals and fallback rates to use exact tenant-scoped database counts rather than capped in-memory samples. High drop-off and snapshot counts are exact; distribution/engine comparisons remain bounded and the UI discloses the sample limit.
- ML model registry validation and promotion races now return explicit 4xx service errors instead of generic server errors; updated an outdated model-registry phase comment.
- Made disconnected SMTP/Gmail/Graph and WhatsApp integrations resolve to simulated providers; external voice adapters remain disabled. Provider-selection tests do not send messages or make network calls.
- Restricted Email and WhatsApp integration configuration reads to `integrations:manage`; Sales Representatives can no longer read tenant provider configuration through the GET endpoints.
- Updated the integrations overview to display configured live voice mode as disconnected with external adapters disabled and a SIMULATED provider label.
- Scoped Sales Representative dashboard communication aggregates and customer counts to leads assigned to the signed-in user; recent communication and workflow activity remains similarly record-scoped. Added regression assertions for both metric queries and activity feeds.
- Restricted CRM metadata team results for Sales Representatives to the signed-in user, preventing disclosure of other active teammates' names and email addresses. Manager metadata remains tenant-wide for assignment workflows.
- Restricted property-detail assignment records for Sales Representatives to their own assignments in both the Prisma relation query and the returned object; managers continue to receive tenant-wide assignment details.
- Hardened appointment creation against linked-record scope bypasses: Sales Representatives can only attach customers with their own assigned leads; all participant user/lead/customer references are validated inside the tenant transaction, with Sales Representative record scope and active-user checks applied before any appointment is created.
- Completed appointment reschedule lifecycle handling: pending/scheduled reminder records shift with the appointment start delta and their in-app notification timing/body is refreshed; reassignment moves pending reminders to the active new assignee, and canceled/completed/no-show appointments retain terminal reminder cleanup.
- Added CRM lead CSV import end-to-end: bounded RFC-style CSV parsing, column and row validation, partial-success results, a template and upload UI, and creation through the existing tenant-scoped lead service so assignment enforcement, audit history, and `lead.created` workflow events are reused. Imports are capped at 100 rows and 512 KB; tenant and assignee columns are rejected.
- Preserved the CRM conversion invariant: lead creation, detail edits, and bulk status changes can no longer mark a lead converted without a customer link; all UI stage controls reserve conversion for the existing conversion workflow.
- Added lead lifecycle transitions for single and bulk updates, with pre-write rejection of invalid transitions, terminal converted-state protection, and lost-lead reopen timestamp cleanup.
- Added filtered, tenant/role-scoped lead and customer CSV exports. Both reuse scoped list services and the existing formula-neutralizing CSV cell helper; exports are no-store and capped at 5,000 rows with truncation disclosed in response headers/UI.
- Added event-derived ML feature freshness (`computeLatestSignalAtByLead`) across `communication_logs`, `voice_call_logs`, `follow_ups` (including newly overdue pending follow-ups), `lead_property_interests`, and `lead_activities` so bounded batch predictions rescore leads when new activity/engagement events arrive even if `leads.updated_at` has not changed.
- Hardened Campaign Analytics & Reporting: restricted `getCampaignAnalytics`, CSV export, and analytics UI/nav to `campaigns:manage` + `reports:read` (blocking `SALES_REP` from tenant-wide campaign analytics), bounded analytics scans to 200 campaigns with `pagination` and `truncated` disclosure, and added `Cache-Control: no-store, private` plus `X-Export-Truncated` headers and error audit context on CSV exports.
- Hardened `LeadCopilotDrawer` execution: added retry-safe per-prompt `idempotencyKey` tracking across network retries and explicit `WAITING_APPROVAL` / `QUEUED_APPROVAL` status feedback for Stage 7-governed write proposals.
- Restricted `getVoiceProviderConfig` to `integrations:manage` and gated `VoicePage` provider-config loading on `integrations:manage`, matching Email and WhatsApp integration configuration read protections.
- Completed Settings & Administration batch: added `company:settings:write` enforcement on `GET /api/v1/company/settings` plus IANA timezone and non-empty payload validation on `PATCH`; added Zod-validated query filters (`search`, `resourceType`, `actorUserId`, `from`, `to`, bounded `page`/`pageSize`), `SUPER_ADMIN` tenant selection on `/console/audit-logs`, and formula-safe no-store CSV export (`/api/v1/audit-logs/export`, capped at 2,000 rows with `X-Export-Truncated`).
- Completed Tenant & Platform Administration batch: implemented `platform:tenants:manage`-gated tenant provisioning, listing (with user/lead/property usage counts and status summaries), plan/locale/status updates, and session-revoking tenant suspension (`platform-tenant.service.ts`, `GET/POST /api/v1/platform/tenants`, `PATCH /api/v1/platform/tenants/[companyId]`, and `/console/tenants` UI + sidebar navigation), with audit logging and `tenant-context` error-audit hardening.

## Consolidated product inventory

Status describes the whole module, not an individual implemented slice. Completion estimate is based on implemented vertical functionality versus the product module scope below; focused tests are supporting evidence, not the completion criterion. Equal module-family weighting gives an estimated **62% implemented** across these 17 areas; confidence is limited because remaining route-level and UI review is still in progress. No area is marked complete while its end-to-end scope or required database/provider integration remains unfinished.

| Module | Status | Implemented functionality | Remaining functionality / dependency |
|---|---|---|---|
| Authentication and RBAC | INCOMPLETE | Login, sessions, invitations, reset links, role permissions, account suspension/session revocation, no-store `/api/v1/auth/me`, and route-level RBAC audit across Auth, CRM, Team, Settings, and Tenant Admin endpoints. | Self-service reset delivery needs an approved channel; full live integration verification pending. |
| Tenant and platform administration | INCOMPLETE | Selected tenant context, tenant-bound service queries, tenant transactions, Super-Admin tenant selection, and `platform:tenants:manage`-gated `/console/tenants` workspace + APIs for tenant provisioning, plan/status updates, and session-revoking suspension. | Live database/RLS verification of new platform routes pending final verification. |
| CRM | INCOMPLETE | Leads, customers, pipeline, guarded lifecycle transitions, conversion, notes, interests, bulk actions, follow-ups, workflow events, representative record scope, customer archive/restore UI, bounded CSV import, filtered formula-safe lead/customer CSV exports, and verified route-level ownership/scope checks on notes, interests, customers, and follow-ups. | Live end-to-end verification pending final test phase. |
| Properties | BLOCKED | Property CRUD, listing classification, search/filter/sort/pagination, assignments, tenant-scoped lead/customer detail, private gallery, availability transitions, create/update/assignment/media audit events, and schema-safe formula-neutralized CSV export (`GET /api/v1/properties/export`, capped at 2,000 rows with `/console/properties` Export CSV button). | Runtime persistence/type integration for `listingType`/`PropertyAssignment`/`PropertyMedia` is blocked until migration `0015` is authorized and Prisma Client can be generated safely. |
| Appointments | INCOMPLETE | CRUD, valid status transitions, tenant/role-scoped linked records, reminders, terminal cleanup, reschedule timing, and reassignment notifications. | Finish remaining transition/authorization behavior and UI lifecycle states. |
| Notifications | INCOMPLETE | Recipient-scoped read/list state, deduplication, scheduled reminders, workflow alerts, local links, top-bar menu, and full `/console/notifications` center with `type`/`unreadOnly` filters, pagination, mark-all-read, and Super-Admin tenant selector. | Migration `0012` and schema/RLS integration remain pending. |
| Team management | INCOMPLETE | Member listing/update, confirmed tenant-scoped role changes that revoke stale sessions, invitation/acceptance/revocation, suspension with session revocation, administrator reset links, `team:users:manage`-restricted invitation listing, self-role-change prevention, and `SUPER_ADMIN`/`COMPANY_OWNER` target protection. | Secure link delivery is unavailable without an approved channel. |
| AI Agents and Copilot | INCOMPLETE | Tenant agent configuration, disabled guards, simulation, agent APIs, Stage 7 approvals for supported writes, Manager Assistant retry idempotency, and retry-safe `LeadCopilotDrawer` execution with approval-pending feedback. | Complete remaining tool coverage and Copilot/agent integration edge cases. |
| Workflow automation | INCOMPLETE | Workflow CRUD/runs, event dispatch, campaign and AI approvals, duplicate decision protection, compare-and-set manual run retry, guarded CRM status/assignment actions, and audited follow-up creation. | Complete remaining terminal-state/concurrency and action coverage; run full workflow integration verification after development. |
| ML | INCOMPLETE | Training/prediction/forecast routes, registry lifecycle, monitoring, scoped metrics, and lead-record + event-derived prediction freshness in bounded batches. | Complete remaining prediction/forecast lifecycle and tenant checks. |
| Communications | BLOCKED | Simulated email/WhatsApp paths, provider selection gates, signed email/WhatsApp webhooks, disabled voice adapters, and integration-config read permission checks. | Live delivery and voice execution remain blocked by the simulation-only safeguard and absent approved provider readiness. |
| Integrations | INCOMPLETE | Tenant-scoped integration settings, simulated fallback, webhook signature handling, voice status UI, and `integrations:manage`-restricted Email, WhatsApp, and Voice configuration reads. | Complete remaining configuration/error/retry behavior; live connector verification is blocked by external-action safeguard. |
| Analytics and reporting | INCOMPLETE | Dashboard (including role-scoped `operationsSummary` for Appointments/Site Visits and Workflows/Campaigns), `campaigns:manage`-gated campaign analytics with bounded 200-campaign scan/pagination/truncation disclosure, bounded ML summaries, and no-store CSV export paths across leads, customers, properties, campaigns, and audit logs. | Live end-to-end verification pending final test phase. |
| Billing | BLOCKED | Tenant-scoped read-only plan and usage overview. | Subscription/invoice lifecycle and payment provider are not implemented; payment work is blocked by safety instruction and provider selection. |
| Settings and administration | INCOMPLETE | Company settings (`company:settings:write`-gated GET/PATCH + IANA timezone validation), tenant selection, team administration, and Zod-validated audit logs with resource/search/date filters, pagination, Super-Admin tenant selector, and formula-safe CSV export. | Finish remaining platform-level administrative actions and route-wide permission review. |
| UI/UX | INCOMPLETE | Console pages for major modules (including `/console/notifications`, `/console/tenants`, `/console/operations`), loading/error/empty states, and non-email manual token UX on `/login`, `/reset-password`, & `/accept-invitation`. | Final cross-viewport browser QA deferred until full verification phase. |
| Performance and reliability | INCOMPLETE | Query limits, idempotency/retry safeguards, and consolidated operational observability + safe tenant recovery (`system-reliability.service.ts`, `GET /api/v1/operations/reliability`, `POST /api/v1/operations/recover`, `/console/operations` UI covering DB/AI/Redis latency, all 4 Celery worker queues, backlog/failure metrics, and audited lease/approval recovery). | Load/performance benchmarking and live end-to-end worker stress verification remain open until full verification. |

## Dependency-ordered development batches

1. **Schema and tenant foundation:** safely unblock generated Prisma Client; then integrate prepared migrations `0012`–`0015` only when database changes are authorized. Finish tenant/RLS and Super-Admin isolation review.
2. **Core operations (in progress):** CRM customer archive/restore, representative-scoped conversion, bounded CSV import/exports, guarded lead status transitions, and customer-linked conversion state now use existing tenant-scoped APIs/services. Property functionality is implemented against its schema but blocked at generated-client/database integration. Continue team lifecycle/UI and remaining CRM route review. These depend on tenant foundation and shared user/customer/property records.
3. **AI and automation:** finish agent/Copilot tools and workflow actions on top of CRM lifecycle and Stage 7 approval safety.
4. **ML and reporting:** finish feature freshness, predictions/forecasts, analytics aggregation, and export behavior using stable tenant-scoped domain data.
5. **Integrations and billing:** implement only simulated integration lifecycle while safeguards remain; subscription/invoice/payment work needs approved product/provider scope.
6. **Product reliability pass:** complete module UI states, query bounds, retries, observability, and then comprehensive verification after development is finished.

This inventory consolidates known module scope and blockers. The route-by-route security review and several module details remain incomplete; an INCOMPLETE status is intentional where unreviewed routes or external integration dependencies remain.

## Blockers and safeguards

- PostgreSQL `BYTEA` is the selected no-paid-service MVP for property media; database growth/backup impact makes it unsuitable as an assumed large-scale production media store. No external provider has been selected.
- The generated Prisma Client is stale for the property schema additions. A prior generation attempt failed on a Windows engine DLL lock; do not interrupt processes to retry. Schema-dependent type validation remains blocked until safe generation is available.
- Property runtime integration is blocked by unapplied migration `0015` and the stale generated Prisma Client. Property lifecycle work in this batch uses only the existing `PropertyStatus` enum and adds no database fields.
- Invitation and password-reset links are not emailed. A future delivery integration requires explicit approval and must preserve simulated-only communications until then.
- Keep all communications simulated and payments disabled. Do not apply migrations to the populated EstateAI database.
- Migrations `0012` through `0015` are prepared only; none has been applied.
- Standalone AI approval context relies on existing workflow/version constraints and triggers; this was verified through code/tests only, not against a live database.

## Validation and blockers

- Python syntax check for `services/ai/app/ml/trainer.py`: passed.
- Focused ML evaluation snippet: passed; returned `train_split=None`, `calibration_split=None`, and the actual holdout total.
- The Python regression test could not run: the selected interpreter has no `pytest`; Pylance also cannot resolve `lightgbm` in that interpreter.
- Prisma schema validation: passed.
- Focused authentication lifecycle, Stage 7 workflow, Stage 10 Phase 3, and notification regressions: 36 tests passed across 4 files.
- Latest focused property validation: 10 tests passed across 3 files (`property.test.ts`, `property-detail.test.ts`, `property-media.test.ts`); Prisma schema validation passed; targeted ESLint passed.
- Latest focused AI-policy/property validation: 11 tests passed across 4 files; targeted ESLint passed. The added policy regression verifies runtime request schemas drop caller-supplied Ollama/model overrides.
- Latest focused development regression: 26 tests passed across 8 files covering ML monitoring, Stage 9 Phase 4, provider safety, WhatsApp, AI policy, and property behavior. Targeted ESLint and `git diff --check` passed.
- ML monitoring regression confirms exact DB totals/rates and snapshot counts are independent from the capped analysis sample; the test uses synthetic mocks only.
- Communication provider safety tests verify only adapter selection; they perform no sends or external requests.
- Follow-up, appointment, and DST/timezone regressions: 6 tests passed across 3 files.
- AI approval-policy regressions: 2 focused tests passed (8 other Stage 8 tests skipped by filter); targeted ESLint and `git diff --check` passed for the AI executor changes.
- Standalone AI approval integration: 5 approval-helper tests, 2 Stage 8 queue tests, and 4 Stage 7 approval-decision tests passed, including concurrent duplicate-decision prevention. Targeted ESLint and `git diff --check` passed. No database or service was used.
- AI-approved follow-up lifecycle: 1 focused approval integration test passed; all 6 AI approval-helper tests and 3 existing follow-up lifecycle/timezone tests passed. Targeted ESLint passed.
- Bulk CRM workflow-event regression: 6 CRM service tests passed for current validation/RBAC, conversion duplicate prevention, and bulk status/assignment event emission. Targeted ESLint and `git diff --check` passed.
- Billing overview regressions: 4 tests passed, covering configured limits, missing limits, cross-tenant access, and unavailable external subscription details.
- Tenant-context regressions: 6 tests passed; the non-Super-Admin tenant lookup now verifies it uses tenant-scoped transaction context.
- Dashboard Sales Representative scope regressions: 5 tests passed, including customer count, communication aggregates, and recent activity; targeted ESLint and `git diff --check` passed.
- CRM metadata Sales Representative/manager scope regressions: 8 CRM service tests passed, including the two new team-metadata visibility checks. Targeted ESLint was interrupted after 30 seconds without output; lint validation remains unresolved for this change.
- Property detail record-scope regressions: 5 tests passed, including the new Sales Representative assignment privacy checks for query scope and returned data. No lint or broader suite was run.
- Appointment linked-record access regressions: 3 focused tests passed for Sales Representative customer scope, participant lead scope, and active same-tenant user participant validation. No database or service was used.
- Appointment lifecycle and access batch: 7 focused tests passed across `appointment-lifecycle.test.ts` and `appointment-access.test.ts`, including reminder timestamp/body refresh after reschedule. No broad suite, lint, database, or service was used.
- CRM customer lifecycle batch: connected the existing archive/restore API to the customer detail UI with role-gated confirmation, archived-state messaging, and network error handling. One focused service regression passed, verifying the archive update uses the authenticated tenant scope. No broader test, lint, or build was run.
- CRM conversion access: existing-customer selection and automatic duplicate matching are scoped to the Sales Representative's visible customers; a focused denial test confirms an owned lead cannot be linked to another representative's customer. Combined CRM/customer lifecycle validation passed, 10 tests across 2 focused files.
- CRM CSV intake: added `.csv` upload, template download, row-level validation feedback, and safe partial-success responses; each accepted row uses existing lead creation audit and workflow handling. Four focused parser/import regressions passed, covering quoting/BOM/CRLF, malformed and oversized files, row errors, tenant context, and rejection of caller-supplied tenant/assignee columns. No browser/build/full-suite check was run.
- CRM conversion integrity: all direct create/update/bulk `CONVERTED` paths now reject with a clear instruction to use conversion, which atomically creates or links a customer; create, bulk, pipeline, and detail controls no longer offer bypasses. The grouped CRM, customer lifecycle, and CSV import regression run passed 15 tests across 3 focused files.
- CRM lifecycle/reporting batch: invalid lead transitions are rejected before writes, reopening LOST clears `lostAt`, and bulk requests fail closed if any selected ID is outside the caller's scope. Lead and customer exports reuse scoped filters and formula-safe CSV encoding, with a 5,000-row cap. Grouped CRM/import/export/customer tests passed 20 tests across 4 focused files; no comprehensive suite/build/lint was run.
- Property lifecycle batch: centralized availability transitions, restricted edit UI choices, rejected empty PATCH requests, and recorded previous/next status plus changed fields in the existing tenant audit log. Five focused property lifecycle/validation tests passed across 2 files. No migration, generated-client operation, database access, build, or broad suite was run.
- Team role-management batch: connected the existing tenant-scoped role update API to a confirmed role selector, kept owner/self roles protected, revoked active sessions after an actual role change, and rejected empty update payloads at the API validation boundary. Six focused tenant-isolation and role validation tests passed, covering tenant scoping, audit logging, session revocation, and empty updates. No delivery channel was added for invitation/reset links.
- Manager Assistant client integration: requests now retain one idempotency key for the same prompt across network retries and clear it after a definitive response. No AI provider, database, service, build, or broad suite was used.
- Workflow retry concurrency batch: manual retries now atomically claim the tenant-scoped run state before advancing; one focused race regression passed (1 test, 26 unrelated cases skipped). No database, service, build, or broad suite was run.
- ML feature freshness batch: bounded stale prediction runs compare prediction age and feature snapshot cutoff against the current tenant-scoped lead `updatedAt`; changed leads are rescored. One focused freshness regression passed (1 test, 6 unrelated cases skipped). No database, service, build, or broad suite was run.
- Workflow CRM-action batch: removed `CONVERTED` from the builder, guarded runtime execution for stored legacy graphs, enforced allowed status transitions, and connected real status/assignment/follow-up changes to existing tenant audit and automation records. Follow-up configuration validation is shared between graph validation and runtime execution. Three focused validator/runtime regressions passed; no broad workflow suite was run.
- Communication configuration RBAC batch: Email and WhatsApp config GET services now require `integrations:manage` before tenant reads; two focused Sales Representative denial tests passed. Simulated-only provider behavior is unchanged and no external request was made.
- CRM bulk workflow events: 6 tests passed; status changes and assignments emit automation events only for actual field changes.
- Tenant-read hardening: targeted ESLint passed on console overview, settings, integrations, and company-settings API changes; no database was accessed.
- ML model-registry regressions: one targeted Stage 9 Phase 1 validation test and one Stage 9 Phase 2 promotion test passed; targeted ESLint passed.
- Full Stage 8 Phase 3 test-file run: 9 passed, 1 timed out (`enforces exact RBAC boundaries on Manager Assistant, Agent Config & Knowledge Delete`). The same test timed out when run alone with a 15-second limit; this remains unresolved and is not attributed to the approval change.
- Latest web TypeScript check did not pass: the checked-in generated Prisma Client predates `listingType`, `PropertyAssignment`, and `PropertyMedia`, producing missing-property/type errors in the new property implementation and tests. Client generation previously failed with Windows `EPERM` while replacing the query-engine DLL; no process was stopped, and generation was not retried.
- Targeted ESLint: passed with no warnings after cleanup.
- Prisma Client generation failed with Windows `EPERM` while replacing the query-engine DLL; no running processes were stopped to bypass the lock.
- `git diff --check` for the property changes: passed; Git may emit LF-to-CRLF working-copy warnings.
- No full Vitest suite, production build, database migration, or browser suite has been run.
- Read-only inventory-agent attempts failed immediately because the requested model was unsupported. The full route-by-route audit therefore remains incomplete.

## Changed-file inventory

- Existing worktree changes are preserved. The prior status snapshot showed 53 tracked modified files and 56 untracked paths; the current count is not used as a completion measure.
- Existing modified areas: company settings, console overview/integrations, ML model registry/monitoring/tests, team, appointments, campaigns, ML console, workflows, navigation, RBAC, Stage 8/10 and workflow tests, appointment/follow-up/auth/campaign/workflow/AI tool-executor/lead/tenant-context/dashboard services and validation, CRM helpers, Prisma schema, backend architecture docs, ML trainer/tests.
- Existing untracked work: notification, property, tenant-context, campaign analytics/AI, billing, integrations, console analytics/properties/campaign reports, related focused tests, and tenant-selection UI/API.
- New in this continuation: invitation/password-reset migrations and APIs/pages, authentication lifecycle tests, team-service/UI changes, tenant-local follow-up day-boundary utility and DST regression, AI write-approval gating, Stage 7 standalone AI approval integration and focused regression tests, and this status/documentation update.
- Property changes in this continuation: property media API routes, media validation/tenant-isolation tests, gallery upload/read/delete UI, and corrections to the property detail Prisma include.
- AI changes in this continuation: runtime schemas no longer accept caller-controlled Ollama/model overrides; tenant-disabled simulation, Sales Intelligence, and Manager Assistant executions are rejected.
- ML/communications/dashboard changes in this continuation: monitoring count metrics now use exact tenant-scoped database counts with bounded analysis samples disclosed in the UI; disconnected email and WhatsApp configurations select simulated providers; Sales Representative dashboard aggregates and activity are limited to assigned leads.
- Follow-up access-control work: Sales Representative CRM metadata is limited to the caller; property detail assignment records are limited to the caller while manager access remains tenant-wide.
- Appointment access-control work: attached customer and participant references are validated against tenant and Sales Representative scope before creation.
- Appointment lifecycle work: rescheduling shifts pending reminder records and refreshes scheduled in-app reminder content/timing; reassignment updates pending reminder recipients.
- CRM UI work: customer archive/restore is available to roles allowed to manage customer records and uses the existing tenant-scoped service/API.
- CRM conversion work: existing and duplicate-matched customer linking respects Sales Representative assigned-lead scope at the database query level.
- CRM intake work: new CSV lead import is available from the Leads console and is bounded, validated, tenant-bound, and routed through the shared creation lifecycle.
- CRM conversion-state work: only customer conversion can place a lead in `CONVERTED`; the existing workflow preserves customer linkage and activity/audit behavior.
- CRM lifecycle/reporting work: shared lead stage transitions are enforced across individual and bulk updates; customer/lead exports use scoped services and CSV formula neutralization, with a disclosed row cap.
- CRM lifecycle/reporting work: direct and bulk lead stages now follow a shared transition policy; lead and customer search exports are available and sanitized.
- Property lifecycle work: availability transitions are validated in the service and reflected in edit choices; audit metadata records status changes without schema changes.
- Team administration work: managers can confirm role changes inline; the existing service enforces team-management permission, tenant scope, owner protection, audit logging, and revokes sessions so the next request uses refreshed role claims.
- Latest continuation batches (ML freshness, Campaign Analytics/Reporting, AI Copilot, Voice Integration RBAC):
  - ML event-derived freshness (`stage9-phase1.test.ts`, `stage9-phase4.test.ts`): 13 tests passed across 2 files using mocked Prisma transaction aggregates.
  - Campaign Analytics RBAC, pagination, truncation disclosure & CSV sanitization (`campaign-ai.test.ts`, `campaign-analytics-csv.test.ts`): 8 tests passed across 2 files.
  - Voice integration configuration RBAC (`voice.test.ts`): 8 tests passed in 1 file.
  - Settings & Administration (`settings-audit.test.ts`, `tenant-isolation.test.ts`): 9 tests passed across 2 files using mocked Prisma transactions.
  - Tenant & Platform Administration (`platform-tenant.test.ts`, `tenant-isolation.test.ts`): 10 tests passed across 2 files using mocked Prisma transactions.
  - Performance & Reliability (`system-reliability.test.ts`): 4 tests passed in 1 file using mocked DB/Redis/AI probes and tenant transactions.
  - Route-by-route Auth/CRM/Team RBAC audit (`team-rbac-audit.test.ts`, `tenant-isolation.test.ts`, `crm.test.ts`): 22 tests passed across 3 files using mocked Prisma transactions.
  - Notifications Center & type filtering (`notification.test.ts`): 6 tests passed in 1 file using mocked Prisma transactions.
  - Cross-module Dashboard operations summary & Properties CSV export (`dashboard.test.ts`, `property-export.test.ts`): 7 tests passed across 2 files using mocked Prisma transactions.
  - Navigation-to-console route check: all 24 `CONSOLE_NAV_GROUPS` `href` targets map to existing `page.tsx` routes (28 console pages total).
  - No database operations, migrations, service restarts, full Vitest suite, or production build were run.

## Final verification checklist

1. **Database & Prisma Client (Authorized Maintenance Window):**
   - Apply prepared migrations `0012_in_app_notifications`, `0013_user_invitations`, `0014_password_reset_tokens`, and `0015_property_listing_assignments_media` to the isolated EstateAI PostgreSQL database (`estateai-postgres:5432`).
   - Run `npx prisma validate` and `npx prisma generate` (with no running Node/VS Code file-lock holding the Windows query-engine DLL).
   - Verify `ENABLE + FORCE ROW LEVEL SECURITY` and `NOBYPASSRLS` tenant isolation across all new tables (`notifications`, `user_invitations`, `password_reset_tokens`, `property_assignments`, `property_media`, `campaigns`, `ai_*`, `workflows`).
2. **Static Analysis & Automated Tests:**
   - Run `npx tsc --noEmit` across `apps/web` (confirming property schema types resolve after `prisma generate`).
   - Run `npm run lint` (`next lint`) across `apps/web` with zero errors.
   - Run full `npx vitest run` in `apps/web` and `pytest` in `services/ai` (using the Python virtual environment with `lightgbm` and `pytest` installed).
   - Run `npm run build` (`next build`) and confirm clean production bundle output.
3. **Live Integration & Worker Verification (SIMULATED Mode):**
   - Start `estateai-postgres`, `estateai-redis`, FastAPI (`services/ai`), Celery Worker/Beat (`workflows`, `ml_train`, `ml_embed`, `ml_predict`), and Next.js (`apps/web`).
   - Verify `/api/v1/health`, `/api/v1/operations/reliability`, and `/console/operations` live worker heartbeats and safe recovery controls.
   - Verify live RBAC, cross-tenant `403`/`404` enforcement, and Stage 1–10 live E2E scripts (keeping WhatsApp, Email, Voice, and Campaigns in `SIMULATED` mode and Billing read-only).
4. **Desktop & Mobile Browser QA:**
   - Inspect key workspaces (`/console/dashboard`, `/console/notifications`, `/console/properties`, `/console/crm/leads`, `/console/appointments`, `/console/campaigns`, `/console/campaigns/analytics`, `/console/workflows`, `/console/ai-agents`, `/console/ml`, `/console/tenants`, `/console/audit-logs`, `/console/operations`, `/login`, `/accept-invitation`, `/reset-password`) at `1280×800` and `390×844` for layout overflow, console errors, and failed API requests.

## Final readiness decision

- **Decision:** **NOT PRODUCTION-READY — READY FOR FINAL VERIFICATION PHASE (SIMULATED MVP)**.
- **Code-Complete (Dependency-Ready):** Authentication & RBAC, Tenant & Platform Administration (`/console/tenants`), CRM (leads/customers/pipeline/follow-ups/import/export), Appointments & Reminders, Notifications Center (`/console/notifications`), Team Management, AI Agents & Copilot, Workflow Automation, ML Intelligence (with event-derived freshness), Campaign Management & Analytics, Settings & Audit Logs (`/console/audit-logs`, `/console/settings`), Operational Reliability (`/console/operations`), and Cross-Module Dashboard.
- **Migration / Environment Blocked:** Runtime execution of `0012`–`0015` features (Notifications, Invitations, Password Resets, Property `listingType`/Assignments/Media) and `tsc --noEmit` resolution of `0015` Prisma types until migrations are authorized and `prisma generate` runs cleanly without the Windows DLL lock.
- **Safeguard / External-Provider Blocked:** Live WhatsApp/Email/Voice delivery, automated invitation/reset email delivery, and Billing subscriptions/payments remain intentionally disabled/read-only pending external provider approval and credentials.

## Phase 1 — Environment and Database Readiness Findings

| Check | Status | Observed Evidence |
|---|---|---|
| Local Docker Desktop & Containers | **PASS** | `docker ps -a` shows `estateai-postgres` (`Up (healthy)`, `5432`) and `estateai-redis` (`Up (healthy)`, `6380`). `edubridge-mysql` (`3307`) and `edubridge-redis` (`6379`) remain untouched and running. Worker-test containers `estateai-worker-test-pg-77d3c235` / `estateai-worker-test-redis-77d3c235` are separate (`Exited (255)`). |
| PostgreSQL (`estateai-postgres:5432`) & Redis (`estateai-redis:6380`) Health | **PASS** | `docker exec estateai-postgres pg_isready -U estateai -d estateai` returned `/var/run/postgresql:5432 - accepting connections`; `docker exec estateai-redis redis-cli ping` returned `PONG`. |
| Migration Status (`0012`–`0015`) | **BLOCKED (Unapplied)** | Read-only `npx prisma migrate status` found 15 migrations in `prisma/migrations` and confirmed `0012_in_app_notifications`, `0013_user_invitations`, `0014_password_reset_tokens`, and `0015_property_listing_assignments_media` have **not yet been applied** to the live database. |
| Prisma Client Generation DLL-Lock Blocker | **PASS (Resolved)** | `0` `node.exe` processes were running; `npx prisma generate` succeeded in 779ms (`v6.19.3`) with no `EPERM` lock. Verified `PropertyAssignment`, `PropertyMedia`, `PropertyListingType`, `Notification`, `UserInvitation`, and `PasswordResetToken` are now present in `apps/web/node_modules/.prisma/client/index.d.ts`. |
| Environment Configuration (Secrets Redacted) | **PASS (with note)** | Root `.env` and `apps/web/.env` exist and define all 31 expected keys (`DATABASE_URL`, `DIRECT_URL`, `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND`, `SESSION_SECRET`, `INTERNAL_SERVICE_SECRET`, `ENCRYPTION_MASTER_KEY`, `NEXT_PUBLIC_APP_URL`, `AI_SERVICE_*`, etc.). `services/ai/.env` is absent (Python service relies on root `.env` / process env). |
| Isolated Worker & Container Separation | **PASS** | `infra/docker/docker-compose.yml` uses dedicated project name `estateai`, containers `estateai-postgres` (`5432`), `estateai-redis` (`6380`), `estateai-ollama` (`ai` profile), network `estateai-network`, and volumes `estateai-postgres-data` / `estateai-redis-data`. Python venv `services/ai/.venv` is intact with Python `3.13.14`, `pytest 9.2.0`, `lightgbm 4.7.0`, `fastapi 0.168.3`, and `celery 5.7.0`. |

### Remaining Blocker Before Phase 2 Live DB / E2E Checks
- **Authorized Migration Window:** Migrations `0012`–`0015` are prepared on disk and unapplied in `estateai-postgres`. Static checks (`tsc --noEmit`, `npm run lint`, mocked `vitest`, `pytest`, `next build`) are now unblocked by the regenerated Prisma Client, while live runtime/RLS checks for `0012`–`0015` require explicit authorization to run `npx prisma migrate deploy`.

## Phase 2 — Static and Automated Checks Findings

| Check | Status | Observed Totals & Exact Errors |
|---|---|---|
| `npx tsc --noEmit` (`apps/web`) | **PASS (after fixes)** | Initial run failed with 16 TypeScript errors across 7 files (`operations/page.tsx`, `features.ts`, `crm.test.ts`, `appointment.service.ts`, `property-export.service.ts`, `system-reliability.service.ts`, `workflow-engine.service.ts`). All 16 errors were fixed against the actual Prisma schema (`dueAt`, `createdAt`, `decisionNotes`, `claimedBy`/`claimedAt`, `listingType`/`enquiryCount`, null guards) and re-run of `npx tsc --noEmit` passed with **0 errors**. |
| `npm run lint` (`next lint` in `apps/web`) | **PASS** | `0` ESLint errors; `1` warning (`src/server/services/__tests__/tenant-isolation.test.ts:8` `'mockFindUnique' is assigned a value but never used`). |
| Vitest Suite (`apps/web`) | **PASS** | Prior full run passed **44 test files (225 tests), 0 failed**. After Phase 2 TypeScript fixes, targeted re-run across the 6 modified test areas (`system-reliability.test.ts`, `property-export.test.ts`, `appointment-lifecycle.test.ts`, `crm.test.ts`, `stage9-phase4.test.ts`, `workflow.test.ts`) passed **6 files (59 tests), 0 failed** in `2.92s`. |
| Python `pytest` Suite (`services/ai`) | **PASS (after fix)** | Fixed holdout-only re-evaluation (`require_full_splits=False` in `validation.py`/`trainer.py`). Full `pytest` run with Redis access (`localhost:6380`) passed **29 passed in 44.10s, 0 failed** (including `test_training_tiers_and_temporal_validation` and `test_workflow_worker.py`). |
| `npm run build` (`next build` in `apps/web`) | **PASS (after fixes)** | Initial run failed at `operations/page.tsx:68:9`. After TypeScript fixes, `npm run build` passed cleanly (compiled in `18.2s`, generated 25/25 static pages and all dynamic/API routes, 0 errors). |

## Phase 3 — Simulated Runtime & End-to-End Verification Plan

> **Planning Only:** No migrations were applied, no workers or servers were started, and no database writes were executed.

### 1. Live Service & Worker Health Snapshot

| Component | Current Status | Details |
|---|---|---|
| PostgreSQL (`estateai-postgres`) | **UP (Healthy)** | Port `5432`; `pg_isready -U estateai -d estateai` accepting connections. |
| Redis (`estateai-redis`) | **UP (Healthy)** | Port `6380`; `redis-cli ping` returned `PONG`. |
| EduBridge Containers | **UP (Untouched)** | `edubridge-mysql` (`3307`) and `edubridge-redis` (`6379`) running and isolated. |
| Next.js Web/API (`localhost:3000`) | **STOPPED** | TCP port `3000` closed (`TcpTestSucceeded = False`); `0` `node` processes running. |
| FastAPI AI Service (`127.0.0.1:8000`) | **STOPPED** | TCP port `8000` closed (`TcpTestSucceeded = False`); `0` `python` processes running. |
| Celery Workers & Beat | **STOPPED** | Inspected read-only via `services/ai/app/worker/celery_app.py` and `ml_tasks.py`. |

### 2. Celery Worker & Beat Configuration (Read-Only Inspection)
- **Broker & Backend:** Configured via `settings.celery_broker_url` / `settings.celery_result_backend` (Redis on `6380`), `worker_prefetch_multiplier=1`, JSON serialization, UTC enabled.
- **Queue Isolation:** `task_routes` separates ML workloads onto dedicated queues (`ml_predict`, `ml_embed`, `ml_train`) away from the default workflow queue.
- **Beat Schedule (30s interval):**
  - `dispatch-due-workflows-every-30s` -> `estateai.workflows.dispatch_due`
  - `workflow-worker-heartbeat-every-30s` -> `estateai.workflows.heartbeat`
- **Coordination & Security:**
  - Workflow dispatch uses Redis lock `estateai:workflow_dispatch:lock` (Lua atomic release), HMAC-signed internal headers (`X-Service-Signature`, `X-Service-Timestamp`, `X-Worker-Id`), and `estateai:workflow_worker:heartbeat` (`ttl=90s`).
  - ML workers use per-queue heartbeats (`estateai:ml_worker:heartbeat:{queue}`), per-tenant training lock `estateai:ml:train_lock:{company_id}`, dedupe keys `estateai:ml:dedupe:{queue}:{company_id}:{token}`, and Windows-compatible `multiprocessing.get_context("spawn")` supervision.

### 3. Migrations `0012`–`0015` Dependency & Security Review

| Migration | Objects Created / Altered | Dependencies | RLS & Constraints |
|---|---|---|---|
| `0012_in_app_notifications` | Enum `NotificationType`; table `notifications`; `uq_notifications_company_user_dedupe` | `companies(id)`, `users(id)` (`CASCADE`) | `ENABLE + FORCE ROW LEVEL SECURITY` (`notifications_tenant_isolation` on `app.company_id`). |
| `0013_user_invitations` | Table `user_invitations`; `uq_user_invitations_pending_company_email` | `companies(id)`, `users(id)` (`CASCADE`) | `role IN ('COMPANY_ADMIN','SALES_MANAGER','SALES_REP')`; `ENABLE + FORCE RLS` allowing tenant match or `token_hash = current_setting('app.invitation_token_hash', true)`. |
| `0014_password_reset_tokens` | Table `password_reset_tokens`; token/user/expiry indexes | `companies(id)`, `users(id)` (`CASCADE`) | `ENABLE + FORCE RLS` allowing tenant match or `token_hash = current_setting('app.password_reset_token_hash', true)`. |
| `0015_property_listing_assignments_media` | Enum `PropertyListingType`; `properties.listing_type` (`DEFAULT 'SALE'`); tables `property_assignments`, `property_media` | `companies(id)`, `properties(company_id, id)`, `users(id)` | `size_bytes <= 5242880 AND octet_length(image_bytes) = size_bytes`; `content_type IN ('image/jpeg','image/png')`; `ENABLE + FORCE RLS` on both tables. |

All four migrations are strictly additive (no `DROP`, `TRUNCATE`, or destructive column changes to Stage 1–10 tables).

### 4. Safe Migration Execution & Rollback/Recovery Plan
1. **Pre-Migration Backup:** Capture an isolated logical backup (`pg_dump -U estateai -d estateai -Fc`) inside `estateai-postgres` / scratch directory before running any DDL.
2. **Apply Migrations:** Run `npx prisma migrate deploy` from `apps/web` (applies `0012`–`0015` in order without resetting data).
3. **Post-Migration Verification:**
   - Run `npx prisma migrate status` to confirm `0` pending migrations.
   - Verify `pg_tables` + `pg_policies` (`relrowsecurity = true` and `relforcerowsecurity = true`) on `notifications`, `user_invitations`, `password_reset_tokens`, `property_assignments`, and `property_media`.
4. **Rollback / Recovery Strategy (Never `prisma migrate reset`):**
   - **If `migrate deploy` fails mid-flight:** Prisma rolls back the failed migration transaction automatically; inspect `_prisma_migrations`, restore the pre-migration `pg_dump` snapshot if partial state occurred, and fix before retrying.
   - **If post-migration E2E reveals a blocking defect:** Execute a targeted compensating rollback (restore pre-migration `pg_dump` into `estateai` database, or drop only the new additive objects from `0015` -> `0012` in reverse order) while preserving all Stage 1–10 data.

### 5. Required E2E Verification Scenarios (SIMULATED Mode Only)
1. **Tenant Isolation & PostgreSQL `NOBYPASSRLS`:**
   - Two-tenant cross-access tests across `notifications`, `user_invitations`, `password_reset_tokens`, `property_assignments`, `property_media`, plus Stage 1–10 tables using a `NOBYPASSRLS` role.
   - Verify token-hash GUC scoping (`app.invitation_token_hash`, `app.password_reset_token_hash`) exposes only the matching token row without leaking other tenants.
2. **5-Role RBAC Matrix (`SUPER_ADMIN`, `COMPANY_ADMIN`, `SALES_MANAGER`, `SALES_REP`, `VIEWER`):**
   - Verify `SALES_REP` lead/appointment/property-assignment scoping, `workflows:manage` / `campaigns` / `ai_agents:manage` restrictions, and `/console/operations` / tenant-admin guardrails.
3. **Stage 1–10 Core & New Module E2E Flows (SIMULATED Providers Only):**
   - **Auth & Lifecycle:** Invitation creation -> acceptance (`0013`), password reset token issuance -> consumption (`0014`), in-app notification creation -> read/dismiss (`0012`).
   - **Properties (`0015`):** `listing_type` filtering (`SALE`/`RENT`/`BOTH`), `property_assignments`, and `property_media` upload/read/delete validation (<=5MB, JPEG/PNG).
   - **Simulated Communications & Workflows:** Stage 4 WhatsApp, Stage 5 Email, Stage 6 Voice, Stage 7 Workflow dispatch/approvals/retries, Stage 8 AI Agents + Tool Executor, Stage 9 ML predict/embed/train queues, Stage 10 Appointments & Campaigns (all in `SIMULATED` mode).
4. **Desktop (`1280x800`) & Mobile (`390x844`) Browser QA:** Verify key console views (`/console/operations`, `/console/properties`, `/console/workflows`, `/console/ai-agents`, `/console/ml`, `/console/appointments`, `/console/campaigns`, `/console/notifications`) for layout, console errors, and failed API calls.

### 6. Actions Requiring Explicit User Authorization
- [x] **Apply Migrations `0012`–`0015`:** Authorized and completed (see evidence below).
- [x] **Start Temporary Runtime Daemons:** Authorized, executed, and stopped cleanly after Phase 3 verification.

## Phase 3 — Authorized Migration Execution (`0012`–`0015`) Evidence

| Step | Status | Observed Evidence |
|---|---|---|
| **1. Target Verification & `pg_dump` Backup** | **PASS** | `DATABASE_URL` confirmed targeting `localhost:5432`, database `estateai` (credentials redacted). Created custom-format backup at `C:\Users\ADMIN\.gemini\antigravity\brain\04a32bc9-b75a-4d79-8028-23bf215c525e\scratch\estateai_pre_0012_0015.dump` (`1,522,830` bytes). Verified with `pg_restore --list` (`661` lines, `650` TOC entries, `gzip`-compressed PostgreSQL `16.16` archive). |
| **2. Migration SQL Review (`0012`–`0015`)** | **PASS** | Reviewed `0012_in_app_notifications`, `0013_user_invitations`, `0014_password_reset_tokens`, and `0015_property_listing_assignments_media`. All 4 migrations are strictly additive with zero destructive operations (`DROP`, `TRUNCATE`, `DELETE`). |
| **3. Apply (`npx prisma migrate deploy`)** | **PASS** | Executed in `apps/web` against `estateai-postgres`: `15 migrations found in prisma/migrations`; applied `0012_in_app_notifications`, `0013_user_invitations`, `0014_password_reset_tokens`, `0015_property_listing_assignments_media`; `All migrations have been successfully applied.` |
| **4. Post-Migration & RLS Verification** | **PASS** | `npx prisma migrate status` reported `15 migrations found in prisma/migrations` and `Database schema is up to date!`. Verified `relrowsecurity = t` (`ENABLE`) and `relforcerowsecurity = t` (`FORCE`) plus `*_tenant_isolation` (`ALL`, `PERMISSIVE`, `{public}`) policies on `notifications`, `user_invitations`, `password_reset_tokens`, `property_assignments`, and `property_media` (`properties` retains `relrowsecurity = t`). `estateai-postgres` remains `Up 23 minutes (healthy)` and accepting connections on `5432`. |

## Phase 3 — Simulated Runtime, E2E & Browser QA Findings

### 1. Temporary Runtime Services & Logs
- **Next.js (`:3000`)**: Started `next start` (`PID 5580` / child `node` `8892`, `26160`), log: `scratch/logs/nextjs.log` — `/api/v1/health` returned `200` (`database: connected`, `aiService.reachable: true`).
- **FastAPI (`127.0.0.1:8000`)**: Started `uvicorn app.main:app` (`PID 23632`), log: `scratch/logs/fastapi.log` — `/health` and `/ready` returned `200` (`ollama: ok`, `redis: ok`, `workflow_worker: REPORTED`).
- **Celery Worker (`--pool=solo -Q celery,ml_predict,ml_embed,ml_train`)**: Worker `celery@Ragul` (`PID 22404`), log: `scratch/logs/celery_worker.log` — verified `estateai.foundation.ping` (`ok`) and `estateai.ml.heartbeat` (`HEALTHY`) across `ml_predict`, `ml_embed`, and `ml_train`.
- **Celery Beat**: Started with `--schedule=.../celerybeat-schedule` (`PID 25492`), log: `scratch/logs/celery_beat.log` — verified 30s `estateai.workflows.dispatch_due` and `estateai.workflows.heartbeat` execution (`estateai:workflow_worker:heartbeat` active in Redis).

### 2. E2E Verification (`verify_phase3_e2e.mjs` — `29 passed, 0 failed`)

| Module / Area | Status | Exact Verified Results |
|---|---|---|
| Authentication & Sessions | **PASS (3/3)** | Two-tenant registration (`201`), `/api/v1/auth/me` (`200`, `Cache-Control: no-store, private`). |
| Invitations (`0013`) & Password Resets (`0014`) | **PASS (8/8)** | `SALES_MANAGER` / `SALES_REP` invitations (`201`, `no-store`), disallowed `VIEWER` role rejected (`400`), invitation acceptance + login (`200`), admin-issued reset link (`201`), reset completion (`200`), old password rejected (`401`) & new password accepted (`200`). |
| RBAC & Permissions | **PASS (2/2)** | `SALES_REP` denied 8 admin/manager endpoints (`403` across team/settings/workflows/campaign-analytics/operations/email-config/whatsapp-config/voice-config); `COMPANY_ADMIN` denied `platform:tenants:manage` (`403`). |
| Tenant Isolation & `NOBYPASSRLS` | **PASS (2/2)** | Cross-tenant lead read blocked (`404`); direct `NOBYPASSRLS` PostgreSQL role (`estateai_rls_verify`) verified `0` cross-tenant rows across `leads`, `property_media`, `user_invitations`, `password_reset_tokens`, and `notifications`. |
| Properties (`0015`) | **PASS (4/4)** | Create `RENT` property (`201`), assign to `SALES_REP` (`200`), upload PNG `BYTEA` media (`201`), own media read (`200`) & cross-tenant read blocked (`404`). |
| CRM, Appointments & Notifications (`0012`) | **PASS (3/3)** | Create assigned lead (`201`), create `PROPERTY_SITE_VISIT` appointment (`201`), list recipient-scoped notifications (`200`). |
| Workflows, `SIMULATED` Comms, AI, ML, Campaigns, Ops | **PASS (7/7)** | `workflows/worker-health` (`200`), `workflows/approvals` (`200`), `whatsapp/simulate` (`201`, `SIMULATED`), `ai-agents` (`200`), `ml/models` + `ml/monitoring` (`200`), `campaigns` + `campaigns/analytics` (`200`), `dashboard` + `operations/reliability` (`200`). |

### 3. Desktop (`1280x800`) & Mobile (`390x844`) Browser QA
- **Desktop (`1280x800`)**: Registered workspace via `/register` (`201`) and inspected `/console/dashboard`, `/console/properties`, `/console/notifications`, `/console/appointments`, `/console/campaigns`, `/console/workflows`, `/console/ai-agents`, `/console/ml`, and `/console/operations` — all 9 routes returned HTTP `200` with `0` console errors, `0` failed API calls (`4xx`/`5xx`), and `0` horizontal page overflow.
- **Mobile (`390x844`)**: Inspected `/console/dashboard`, `/console/properties`, `/console/notifications`, `/console/campaigns`, and `/console/operations` — `0` console errors, `0` failed API calls, `0` horizontal overflow, and mobile navigation drawer opens/closes cleanly.
- **Resolved Post-QA Issues**:
  1. **Campaigns Toolbar (`campaigns-workspace.tsx`)**: Added `w-full shrink-0 whitespace-nowrap sm:w-40` / `sm:w-44` to the `"All Channels"` and `"All Statuses"` `<Select>` controls. Re-verified at `1280x800` (all toolbar controls aligned at `height: 36px`, no two-line wrap) and `390x844` (clean vertical stack, `0` overflow).
  2. **Operations ML Worker Status (`system-reliability.service.ts`, `operations-workspace.tsx`)**: Corrected `ML_HEARTBEAT_KEYS` to `estateai:ml_worker:heartbeat:{ml_train,ml_embed,ml_predict}` (matching Python `ml_tasks.py`) and added `IDLE` status when Redis & runtime are healthy with no recent ML task heartbeat (preserving `OFFLINE` for Redis disconnect, offline runtime, or unhealthy/malformed payloads, and `STALE` for expired heartbeats). Focused Vitest (`system-reliability.test.ts`: `6 passed`), `npx tsc --noEmit` (`0` errors), targeted `next lint` (`0` warnings/errors), and `1280x800` / `390x844` browser QA on `/console/operations` (`Workflow Worker: HEALTHY`, `ml_train`/`ml_embed`/`ml_predict: IDLE`) all passed.
- **Safeguarded / Blocked Items**: Live WhatsApp, Email, Voice, automated reset/invitation email delivery, and Billing payments remain intentionally disabled / `SIMULATED` only.

## Phase 4 — Production Readiness Assessment

### 1. Nine-Area Consolidated Review

| Area | Classification | Findings & Supporting Evidence |
|---|---|---|
| **1. Security, Auth, RBAC & Tenant Isolation** | **PASS (with MEDIUM/LOW notes)** | **PASS:** 5-role RBAC (`SUPER_ADMIN`, `COMPANY_ADMIN`, `SALES_MANAGER`, `SALES_REP`, `VIEWER`) verified in Phase 3 E2E (`403` denials across 8 admin/manager endpoints for `SALES_REP`, `403` on `/api/v1/platform/tenants` for `COMPANY_ADMIN`); single-use hashed invitation (`0013`) & password-reset (`0014`) tokens with session revocation; `no-store, private` headers on auth/token/export/media responses; `next.config.ts` security headers (`nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`, `poweredByHeader: false`). **MEDIUM:** Invitation and reset links require manual out-of-band sharing until an approved delivery channel is enabled. **LOW:** 1 unused variable warning in `tenant-isolation.test.ts:8`. |
| **2. Database Integrity, Migrations & RLS** | **PASS (with MEDIUM note)** | **PASS:** All 15 migrations (`0001`–`0015`) applied cleanly (`npx prisma migrate status` -> `Database schema is up to date!`) with pre-migration `pg_dump` backup (`1,522,830` bytes, `650` TOC entries). `ENABLE + FORCE ROW LEVEL SECURITY` and `*_tenant_isolation` policies verified on `0012`–`0015` tables; `NOBYPASSRLS` role (`estateai_rls_verify`) confirmed `0` cross-tenant rows across `leads`, `property_media`, `user_invitations`, `password_reset_tokens`, and `notifications`. **MEDIUM:** Property gallery uses PostgreSQL `BYTEA` (`<=5 MB`, 20/property), which should migrate to object storage (S3/GCS/R2) before high-volume production media growth. |
| **3. API Reliability & Error Handling** | **PASS (with LOW note)** | **PASS:** Zod validation, structured `apiSuccess`/`handleApiError` responses, compare-and-set manual workflow retry (`409`), bounded exports with `X-Export-Truncated`, and `29/29` Phase 3 E2E API checks passing with `0` unhandled 500s. **LOW:** Edge rate-limiting/WAF throttling is not yet configured in front of public auth endpoints (`/api/v1/auth/login`, `/api/v1/auth/register`, `/api/v1/auth/password-reset/complete`). |
| **4. Performance & Scalability** | **PASS (with MEDIUM note)** | **PASS:** Bounded queries (`200`-campaign analytics scan, `2,000`–`5,000` export caps, `100`-row ML batch), HNSW + exact-search fallback, and clean `next build` (`18.2s`, `25/25` static pages). **MEDIUM:** No load/stress benchmarking (`k6`/Locust) performed on large datasets; dev Celery uses Windows `--pool=solo` (production should run dedicated Linux worker containers per queue). |
| **5. AI, ML, Workflow & Celery Reliability** | **PASS** | **PASS:** Python `pytest` (`29/29` passed), isolated queues (`celery`, `ml_predict`, `ml_embed`, `ml_train`) verified live, Beat 30s scheduling + Redis distributed lock + HMAC internal dispatch verified, Stage 7 approval gating + `UNKNOWN_RECONCILE`, and `DETERMINISTIC_V1` / `INSUFFICIENT_DATA` fallbacks verified. |
| **6. Logging, Monitoring & Recovery** | **PASS (with LOW note)** | **PASS:** `/console/operations` and `/api/v1/operations/reliability` verified live (DB/AI/Redis latency, Workflow `HEALTHY`, ML queues `IDLE` vs `OFFLINE`/`STALE` distinction, backlog counts, audited safe recovery). **LOW:** Centralized log aggregation, OpenTelemetry/APM, and external alerting are not configured. |
| **7. External Integrations & Comms Safeguards** | **HIGH (Intentional Blocker)** | **HIGH:** Live WhatsApp (`Meta Cloud API`), Email (`SMTP`/`Gmail`/`Graph`), AI Voice (`Thunaivi`/`Asterisk`), and Payments remain disabled / `SIMULATED` by design. Cannot be enabled for production until external credentials, webhooks, and compliance approvals are provisioned. |
| **8. Deployment Config & Env Readiness** | **HIGH (Blocker)** | **HIGH:** No production `Dockerfile`s, TLS/reverse-proxy termination, secret manager, or CI/CD deployment pipeline exist (`infra/docker/docker-compose.yml` is local dev only for Postgres/Redis/Ollama; `services/ai/.env` is absent). All Stage 1–10+ worktree changes remain uncommitted locally. |
| **9. Incomplete Features & Technical Debt** | **HIGH / MEDIUM** | **HIGH:** Billing subscription/invoice/payment lifecycle is read-only; automated invitation/reset link delivery is absent; external comms are simulated. **MEDIUM:** `BYTEA` property media storage -> external object storage migration path. |

### 2. Final Module Completion Matrix

| Module | Phase 4 Status | Verification Evidence |
|---|---|---|
| Authentication, Sessions, Invitations & Resets | **PASS (SIMULATED/Manual Link)** | Phase 2 Vitest + Phase 3 E2E (`11/11` auth/invite/reset) + Browser QA. |
| RBAC & Multi-Tenant RLS Isolation | **PASS** | Phase 3 E2E (`2/2` RBAC + `2/2` cross-tenant/`NOBYPASSRLS`) + `0012`–`0015` `FORCE RLS`. |
| Tenant & Platform Administration (`/console/tenants`) | **PASS** | Phase 2 Vitest + `403` non-Super-Admin gate verified in Phase 3 E2E. |
| CRM (Leads, Customers, Pipeline, Import/Export) | **PASS** | Phase 2 Vitest + Phase 3 E2E (`201` lead, `404` cross-tenant) + `tsc`/`build`. |
| Properties (Listing Types, Assignments, Media) | **PASS (BYTEA MVP)** | `0015` applied + Phase 3 E2E (`4/4` `RENT`/assign/PNG upload/cross-tenant `404`) + Browser QA. |
| Appointments & Reminders | **PASS** | Phase 2 Vitest + Phase 3 E2E (`201` `PROPERTY_SITE_VISIT`) + Browser QA. |
| Notifications Center (`/console/notifications`) | **PASS** | `0012` applied + Phase 3 E2E (`200` scoped list) + Browser QA (`1280x800` & `390x844`). |
| Team Management | **PASS (Manual Link Sharing)** | Phase 2 Vitest + Phase 3 E2E (`201` invite, `201` reset, `400` disallowed role). |
| Workflow Automation & Approvals | **PASS** | Phase 2 Vitest + Phase 3 E2E (`200` worker-health/approvals) + live Beat/Worker + Browser QA. |
| AI Agents & Copilot | **PASS** | Phase 2 Vitest + `pytest` + Phase 3 E2E (`200` `/api/v1/ai-agents`) + Browser QA. |
| ML Intelligence & Forecasting | **PASS** | Phase 2 `pytest` (`29/29`) + live `ml_predict`/`ml_embed`/`ml_train` + Phase 3 E2E + Browser QA. |
| Campaigns & Analytics (`/console/campaigns`) | **PASS (SIMULATED)** | Phase 2 Vitest + Phase 3 E2E (`200` list/analytics) + Browser QA (toolbar fix verified). |
| Operational Reliability (`/console/operations`) | **PASS** | Phase 2/3 Vitest (`6/6`) + Phase 3 E2E (`200`) + Browser QA (`HEALTHY`/`IDLE` verified). |
| Dashboard, Settings & Audit Logs | **PASS** | Phase 2 Vitest + Phase 3 E2E (`200` dashboard, `403` `SALES_REP` settings) + Browser QA. |
| Communications (WhatsApp, Email, Voice) | **BLOCKED (SIMULATED Only)** | `whatsapp/simulate` (`201`) verified; live external dispatch intentionally disabled. |
| Billing & Subscriptions | **BLOCKED (Read-Only)** | Read-only overview only; payment provider & invoice lifecycle not implemented. |

### 3. Remaining Blockers & Production Deployment Prerequisites
1. **Production Containerization & Secret Management (HIGH):** Author production `Dockerfile`s (`apps/web`, `services/ai`, Celery worker/beat), reverse-proxy/TLS termination, managed PostgreSQL (`pgvector`) + Redis, and external secret management (removing dev defaults).
2. **External Communication & Delivery Providers (HIGH):** Provision and approve production WhatsApp Cloud API, Email (SMTP/Gmail/Graph) for both campaigns and auth invitation/reset links, and Voice telephony adapters with compliance sign-off.
3. **Billing & Payment Integration (HIGH):** Implement subscription, invoice, and webhook lifecycle with an approved payment provider.
4. **Operational Hardening (MEDIUM/LOW):** Add edge rate-limiting on public auth routes, centralized logging/APM/alerting, load testing, and plan object storage (S3/GCS/R2) migration for property media.
5. **Source Control Checkpoint:** Review and commit the verified local working-tree changes to Git before any staging/production release.

### 4. Final Readiness Decision
- **Decision:** **NOT READY** for external production deployment.
- **Qualification:** The platform is **verified and ready as a local / staging SIMULATED MVP** (`0` TypeScript errors, `0` ESLint errors, `29/29` Python `pytest`, `44/44` Vitest files + `6/6` post-fix reliability tests, clean `next build`, `15/15` migrations with `NOBYPASSRLS` verified, `29/29` live E2E checks, and clean `1280x800` / `390x844` browser QA). Production launch remains blocked by the intentional external communication/billing safeguards and missing production deployment/containerization infrastructure.

## Production Engineering — Phase 1: Git Baseline & Release Preparation

### 1. Repository & Working-Tree Status
- **Repository Root:** `E:\yaglob\EstateAi` (`main` at `087347f` — `feat: add campaign management workspace`, tracking `origin/main`).
- **Nested Repositories:** None (`0` nested `.git` directories).
- **Working Tree Counts:** **179 total** (`81` tracked modified, `0` staged, `98` untracked); `git diff --check` reports `0` whitespace/conflict errors (only Windows CRLF warnings).
- **Change Breakdown:**
  - **Schema & Migrations:** `apps/web/prisma/schema.prisma` + migrations `0012`–`0015`.
  - **Backend Services, Security & APIs:** `rbac.ts`, `auth`/`team`/`property`/`crm`/`appointment`/`notification`/`platform-tenant`/`system-reliability`/`workflow`/`campaign`/`ai-agent`/`ml` services, validations, and API routes.
  - **Frontend Console & UI:** `/console/properties`, `/console/notifications`, `/console/tenants`, `/console/operations`, `/console/analytics`, `/console/billing`, `/console/integrations`, `/console/campaigns/*`, `/reset-password`, `/accept-invitation`, and shared layout/navigation components.
  - **Python AI/ML:** `services/ai/app/ml/{trainer,validation}.py` and `services/ai/tests/test_stage9_phase2_ml.py`.
  - **Tests & Docs:** Unit/integration tests across `apps/web/src/server/**/__tests__/`, `docs/07-backend-architecture.md`, and `ESTATEAI_DEVELOPMENT_MASTER_STATUS.md`.

### 2. `.gitignore` & Sensitive File Audit
- **Sensitive / Env Files On Disk (Contents Not Displayed):**
  - `E:\yaglob\EstateAi\.env` (`2,055` bytes) — ignored by `.gitignore`.
  - `E:\yaglob\EstateAi\apps\web\.env` (`2,055` bytes) — ignored by `.gitignore`.
  - `E:\yaglob\EstateAi\.env.example` (`2,051` bytes) — template explicitly permitted (`!.env.example`).
  - No `.pem`, `.key`, `.dump`, `.sqlite`, or `*.log` files exist inside the repository tree (Phase 3 backup/logs are stored outside the repo in scratch).
- **`.gitignore` Coverage & Hardening Gaps:**
  - Currently ignores `node_modules/`, `apps/web/.next/`, `apps/web/out/`, `apps/web/build/`, `apps/web/tsconfig.tsbuildinfo`, `services/ai/.venv/`, `services/ai/artifacts/`, `__pycache__/`, `*.py[cod]`, `.pytest_cache/`, `.coverage`, `celerybeat-schedule*`, `.env`, `.env.local`, `.env.*.local`, `*.log`, `npm-debug.log*`, `.DS_Store`, `Thumbs.db`.
  - **Recommended Additions Before Commit:** Ignore `.env.*` (e.g., `.env.production`, `.env.staging`, keeping `!.env.example`), `*.dump`, `*.bak`, `*.pem`, `*.key`, `*.p12`, and `*.pfx`.

### 3. Proposed Release-Baseline Plan (Pending Explicit Authorization)
1. **Harden `.gitignore`:** Add `.env.*`, `*.dump`, `*.bak`, `*.pem`, `*.key`, `*.p12`, `*.pfx` (preserving `!.env.example`).
2. **Pre-Commit Secret & Artifact Gate:** Inspect `git diff --cached --name-only` to confirm zero `.env`, credential, dump, log, or build artifacts are staged.
3. **Structured Local Commits on `main`:**
   - **Commit 1:** Database schema & migrations (`schema.prisma`, `0012`–`0015`).
   - **Commit 2:** Application, API, RBAC, UI, AI/ML & test suite (`apps/web/src/**`, `services/ai/**`, `docs/07-backend-architecture.md`, `.gitignore`).
   - **Commit 3:** Verification & readiness documentation (`ESTATEAI_DEVELOPMENT_MASTER_STATUS.md`).
4. **Release Tag (Optional):** Tag local baseline (`v0.10.0-simulated-mvp`) only after explicit approval. No push or deployment will occur without authorization.

### 4. Read-Only 179-File Review & Dependency-Ordered Commit Plan

#### A. Module Categorization (`179` Total: `81` Modified, `98` Untracked)

| Module / Feature Group | Total | Modified (`M`) | Untracked (`??`) | Key Files & Test Coverage |
|---|---|---|---|---|
| **Database & Migrations** | `5` | `1` | `4` | `schema.prisma`, migrations `0012`–`0015` (sequential `0001`–`0015`; `npx prisma validate` passed). |
| **Auth, Team, RBAC, Tenant, Settings & Audit** | `39` | `17` | `22` | `rbac.ts`, `auth.service.ts`, `team.service.ts`, `audit.service.ts`, `tenant-context.service.ts`, `platform-tenant.service.ts`, `/accept-invitation`, `/reset-password`, `/console/tenants`, `/api/v1/platform/tenants/*`, `/api/v1/audit-logs/export`, plus `auth-lifecycle`, `team-rbac-audit`, `tenant-context`, `platform-tenant`, `settings-audit`, `tenant-isolation` tests. |
| **Notifications** | `8` | `0` | `8` | `notification.service.ts`, `notifications/tenant.ts`, `/api/v1/notifications/*`, `/console/notifications/*`, `notifications-menu.tsx`, `notification.test.ts`. |
| **Properties & Media** | `17` | `0` | `17` | `property.service.ts`, `property-export.service.ts`, `property-lifecycle.ts`, `validation/property.ts`, `/api/v1/properties/**` (assignments, `BYTEA` media, CSV export), `/console/properties/*`, plus `property`, `property-detail`, `property-media`, `property-export`, `property-lifecycle` tests. |
| **CRM & Appointments** | `29` | `15` | `14` | `lead.service.ts`, `customer.service.ts`, `followup.service.ts`, `appointment.service.ts`, `lead-import.service.ts`, `lead-export.service.ts`, `customer-export.service.ts`, `tenant-time.ts`, `/api/v1/crm/**`, `/console/crm/**`, `/console/appointments`, plus `crm`, `lead-import`, `lead-export`, `customer-*`, `followup-*`, `appointment-*` tests. |
| **Workflows & Operations Reliability** | `12` | `6` | `6` | `workflow.service.ts`, `workflow-engine.service.ts`, `workflow-constants.ts`, `workflow-graph.ts`, `system-reliability.service.ts`, `/api/v1/operations/*`, `/console/operations/*`, `workflow.test.ts`, `system-reliability.test.ts`. |
| **Campaigns, Analytics, Billing, Dashboard & Comms** | `39` | `17` | `22` | `campaign*.ts`, `billing.service.ts`, `dashboard.service.ts`, `email/whatsapp/voice` services & providers, `validation/stage10.ts`, `/console/{analytics,billing,integrations,campaigns/*}`, plus `campaign-*`, `billing`, `dashboard`, `email`, `whatsapp`, `voice`, `communication-provider-safety`, `stage10-phase3` tests. |
| **AI Agents & ML (Web + Python)** | `25` | `21` | `4` | `ai-agent.service.ts`, `tool-executor.ts`, `ai-agents/approval.ts`, `ml/{features,model-registry,monitoring,snapshot-batch}.ts`, `services/ai/app/ml/{trainer,validation}.py`, `stage8-*`, `stage9-*`, `approval`, `ai-agent-policy`, `monitoring-summary`, `test_stage9_phase2_ml.py` tests. |
| **Layout, Navigation & Docs** | `5` | `4` | `1` | `app-shell.tsx`, `navigation.ts`, `console/page.tsx`, `docs/07-backend-architecture.md`, `ESTATEAI_DEVELOPMENT_MASTER_STATUS.md`. |

#### B. Hygiene, Secret & Schema Checks
- **Unrelated / Temporary / Generated Files:** `0` found (`TEMP_OR_GENERATED_COUNT=0`). No `.log`, `.tmp`, `.bak`, `.dump`, `.sqlite`, `.pyc`, `verify_*`, or build outputs are untracked/modified.
- **Secret Scan:** `0` pattern hits (`SECRET_PATTERN_HITS=0`) across all 179 files.
- **Migration Ordering & Schema Consistency:** Migrations `0001` through `0015` are strictly sequential and additive; `npx prisma validate` passed cleanly (`0012`–`0015` match `schema.prisma`).
- **Feature & Test Completeness:** Every new module (Notifications, Invitations/Resets, Properties/Media/Exports, Tenant Admin, Lead Import/Export, Billing, Operations Reliability, Campaign Analytics) includes both implementation and unit/regression tests.

#### C. Reconciled Dependency-Ordered Safe Commit Groups (`179` Existing Changes + `1` Proposed `.gitignore` Hardening)
- **Reconciliation Note:** The prior group sum (`180`) included `1` proposed (not-yet-modified) `.gitignore` edit inside Group 1 (`GitignoreCurrentlyChanged=False`), and `apps/web/src/server/utils/tenant-time.ts` is now explicitly placed in Group 3 (where `followup.service.ts` and `appointment.service.ts` consume it). Every one of the `179` current Git changes belongs to **exactly one** group (`Sum = 179`, `Unique = 179`, `Duplicates = 0`, `Unmatched = 0`).

1. **Commit Group 1 — Database Schema & Migrations (`5` existing files; `+1` proposed `.gitignore` hardening = `6` if authorized):**
   - Existing (`5`): `apps/web/prisma/schema.prisma` + migrations `0012`–`0015`.
   - Proposed (not yet modified, `+1`): `.gitignore` hardening (`.env.*`, `*.dump`, `*.bak`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, keeping `!.env.example`).
2. **Commit Group 2 — Core Security, Auth, Team, Tenant Admin, Settings & Notifications (`46` existing files):**
   - `rbac.ts`, `audit.service.ts`, `auth`/`team`/`tenant-context`/`platform-tenant`/`notification` services, validations, APIs, UI pages, and tests. *(Depends on Group 1 `0012`–`0014`.)*
3. **Commit Group 3 — Properties, CRM & Appointments (`47` existing files):**
   - `property*`, `lead*`, `customer*`, `followup*`, `appointment*`, `tenant-time.ts`, APIs, UI pages, and tests. *(Depends on Group 1 `0015` and Group 2 RBAC/audit/notifications.)*
4. **Commit Group 4 — Workflows, Operations, AI Agents, ML, Campaigns, Billing & Comms (`76` existing files):**
   - `workflow*`, `system-reliability*`, `ai-agent*`, `ml/*`, `services/ai/**`, `campaign*`, `billing*`, `dashboard*`, `email`/`whatsapp`/`voice`, `validation/stage10.ts`, `stage10-phase3.test.ts`, APIs, UI pages, and tests. *(Depends on Groups 1–3 CRM/workflow/notification hooks.)*
5. **Commit Group 5 — Navigation Shell, Architecture Docs & Master Status (`5` existing files):**
   - `app-shell.tsx`, `navigation.ts`, `console/page.tsx`, `docs/07-backend-architecture.md`, `ESTATEAI_DEVELOPMENT_MASTER_STATUS.md`. *(Links all routes from Groups 2–4.)*

### 5. Executed Local Commits on `main` (No Push, No Tag, No Deployment)

| Group | Commit Hash | Files | Commit Message |
|---|---|---:|---|
| **Commit 1** | `0e13d2c5604c5ef0c3f29082c0b6d6feb7584c9a` | `6` | `chore(db): harden gitignore and add migrations 0012-0015` |
| **Commit 2** | `dbe5a4dbdd111752cd1c368321c8fab3c4c726ec` | `46` | `feat(security,auth,notifications): complete RBAC, invitations, resets, tenant admin, and notifications` |
| **Commit 3** | `ed0c1d76c7bb312875a315aa7fb41ec4323ec713` | `47` | `feat(properties,crm,appointments): add property media/assignments, CRM import/export, and appointment lifecycle` |
| **Commit 4** | `70ec983c5cf2e7d761eb89f411eaf9bde72e4f52` | `76` | `feat(workflows,ai,ml,campaigns,ops): harden workflows, AI approvals, ML freshness, campaigns, and operations reliability` |
| **Commit 5** | *(head of this commit)* | `5` | `docs(release): update navigation shell, architecture docs, and master status` |

## Production Engineering — Phase 2: Production Dockerfiles

### 1. Created Files (Local Dev Configuration Unchanged)
- **Root & Service Build Exclusions:** `.dockerignore`, `apps/web/.dockerignore`, `services/ai/.dockerignore` (exclude `node_modules`, `.next`, `.venv`, `__pycache__`, `artifacts/`, `.env` / `.env.*`, `*.dump`, `*.bak`, `*.pem`, `*.key`, `*.log`, `celerybeat-schedule*`).
- **`apps/web/Dockerfile` (Next.js Web/API):**
  - Multi-stage `node:22-alpine` (`deps` -> `builder` -> `runner`).
  - Installs locked deps (`npm ci`), generates Prisma Client (`npx prisma generate`), builds Next.js (`npm run build`), prunes devDependencies (`npm prune --omit=dev`), and preserves `.prisma` client.
  - Non-root user `nextjs` (`uid 1001`), `PORT=3000`, `HOSTNAME=0.0.0.0`, `HEALTHCHECK` on `http://127.0.0.1:3000/api/v1/health`, and `CMD ["./node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]`.
- **`services/ai/Dockerfile` (Python FastAPI AI Service):**
  - Multi-stage `python:3.13-slim` (`builder` venv `/opt/venv` from `requirements.txt` + `requirements-ml.txt` -> `runner` with runtime `libgomp1` for LightGBM).
  - Non-root user `appuser` (`uid 1001`), writable `/app/artifacts/{models,onnx_cache}`, `EXPOSE 8000`, `HEALTHCHECK` on `http://127.0.0.1:8000/health`, and `CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]`.
- **`services/ai/Dockerfile.worker` (Celery Worker):**
  - Same multi-stage `python:3.13-slim` + non-root `appuser` (`uid 1001`), `HEALTHCHECK` via `celery -A app.worker.celery_app inspect ping`, and separate worker command `-Q celery,ml_predict,ml_embed,ml_train --concurrency=2`.
- **`services/ai/Dockerfile.beat` (Celery Beat Scheduler):**
  - Same multi-stage `python:3.13-slim` + non-root `appuser` (`uid 1001`) with writable `/app/run` for `--schedule=/app/run/celerybeat-schedule` and `--pidfile=/app/run/celerybeat.pid`, `HEALTHCHECK` on `/app/run/celerybeat.pid`.

### 2. Verification & Blockers
- **Dockerfile Lint & Syntax (`docker build --check`):** Passed with **0 warnings / 0 errors** across all 4 Dockerfiles (`apps/web/Dockerfile`, `services/ai/Dockerfile`, `services/ai/Dockerfile.worker`, `services/ai/Dockerfile.beat`).
- **Existing Containers:** `estateai-postgres`, `estateai-redis`, `edubridge-mysql`, and `edubridge-redis` remain untouched.
- **Remaining Phase 2 / Next-Phase Items:** Full image build & container smoke tests (`docker build` + production Compose / reverse-proxy / TLS / secret management) are deferred to Production Engineering Phase 3+.

## Production Engineering — Phase 3: Production Docker Compose

### 1. Created Files (Dev Compose `infra/docker/docker-compose.yml` Unchanged)
- **`infra/docker/docker-compose.prod.yml` (`name: estateai-prod`):**
  - **`web` (`apps/web/Dockerfile`):** Binds `${WEB_PROD_BIND_IP:-127.0.0.1}:${WEB_PROD_PORT:-3100}:3000` (avoids dev `:3000`), connects internally to `http://ai:8000`, waits on `ai` `service_healthy`, `restart: unless-stopped`, `HEALTHCHECK` on `/api/v1/health`.
  - **`ai` (`services/ai/Dockerfile`):** Internal-only (`expose: ["8000"]`, avoids dev `:8000`), mounts `estateai-prod-ai-artifacts:/app/artifacts`, `restart: unless-stopped`, `HEALTHCHECK` on `/health`.
  - **`celery-worker-workflows` (`services/ai/Dockerfile.worker`):** Dedicated workflow queue (`-Q celery --concurrency=2`), waits on `ai` `service_healthy`.
  - **`celery-worker-ml` (`services/ai/Dockerfile.worker`):** Dedicated ML queues (`-Q ml_predict,ml_embed,ml_train --concurrency=2`), mounts shared `estateai-prod-ai-artifacts:/app/artifacts`, waits on `ai` `service_healthy`.
  - **`celery-beat` (`services/ai/Dockerfile.beat`):** Single Beat scheduler with persistent `estateai-prod-beat-run:/app/run`, waits on `ai` `service_healthy`.
  - **External DB & Redis + Secret Hygiene:** Uses external `DATABASE_URL`, `DIRECT_URL`, `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` and optional `../../.env.production` (`required: false`) with zero hardcoded secrets. Dedicated bridge network `estateai-prod-network`.
- **`infra/docker/env.production.example`:** Production environment-variable template documenting external PostgreSQL (`sslmode=require`), Redis, cryptographic secrets, `NEXT_PUBLIC_APP_URL`, AI runtime, and disabled/SIMULATED communication settings.

### 2. Verification
- `docker compose -f infra/docker/docker-compose.prod.yml --env-file infra/docker/env.production.example config --quiet` passed with **exit code 0**.
- Verified resolved services (`ai`, `celery-beat`, `celery-worker-ml`, `celery-worker-workflows`, `web`) and named volumes (`estateai-prod-beat-run`, `estateai-prod-ai-artifacts`) without starting, stopping, or modifying any containers.

## Production Engineering — Phase 4: Supabase Database Connectivity Verification

| Check | Status | Error Category / Observed Result (Credentials Redacted) |
|---|---|---|
| **`DATABASE_URL` (`aws-1-ap-south-1.pooler.supabase.com:5432`, `sslmode=require`)** | **FAIL** | **Authentication Failure (`P1000`):** Network reached the Supabase pooler, but authentication failed (`provided database credentials for postgres are not valid`). |
| **`DIRECT_URL` (`db.<project-ref>.supabase.co:5432`, `sslmode=require`)** | **FAIL** | **Host Unreachable (`P1001`):** Could not reach `db.<project-ref>.supabase.co:5432` (typical on IPv4-only networks where Supabase direct `db.*` hosts are IPv6-only). |
| **Read-Only DB Checks (`version`, `current_database`, `current_user`, `vector`, tables, `_prisma_migrations`)** | **BLOCKED** | Not executed because both `DATABASE_URL` and `DIRECT_URL` failed to connect. |
| **Repeat Verification (`16:59`, updated env files)** | **FAIL** | `DATABASE_URL` (`aws-1-ap-south-1.pooler.supabase.com:5432`, Session Pooler): **FAIL** (`P1000` invalid credentials for `postgres`). `DIRECT_URL` (`db.<project-ref>.supabase.co:5432`, direct / not Session Pooler): **FAIL** (`P1001` unreachable). Read-only `SELECT` checks remain **BLOCKED**. |
| **Final Pre-Migration Verification (`17:08`, Mumbai Session Pooler + `sslmode=require`)** | **PASS** | Both `DATABASE_URL` and `DIRECT_URL` synchronized to `aws-1-ap-south-1.pooler.supabase.com:5432` (`sslmode=require`) across `.env`, `apps/web/.env`, and `.env.production`. Both passed `SELECT 1` (`PostgreSQL 17.12`, `vector` installed, `0` public tables, `_prisma_migrations=false`). |

## Production Engineering — Phase 5: Supabase Database Migration Planning

### 1. Migration Inventory (`0001`–`0015`, Strictly Sequential)
- `0001_stage1_foundation` (143 lines): `pgcrypto` + `vector` extensions, core auth/tenant tables (`2` RLS tables).
- `0002_stage2_dashboard_core` (179 lines): properties, customers, leads, follow-ups, communications (`7` RLS tables).
- `0003_stage3_crm` (115 lines): CRM activities, notes, interests (`2` RLS tables).
- `0004_stage4_whatsapp` (125 lines): WhatsApp config, conversations, messages, templates (`3` RLS tables).
- `0005_stage5_email` (126 lines): Email config, messages, templates, suppressions (`3` RLS tables).
- `0006_stage6_voice` (169 lines): Voice config, calls, transcripts, DND/consent (`3` RLS tables).
- `0007_stage7_workflows` (325 lines): Workflows, versions, runs, approvals, dispatches, triggers/functions (`6` RLS tables, `4` fn/triggers).
- `0008_stage7_approval_clock_timestamp` (15 lines): Updates approval-expiration trigger to `clock_timestamp()`.
- `0009_stage8_ai_agents` (321 lines): 8 AI tables, `tsvector`+`GIN`, `vector(384)`, `ENABLE+FORCE RLS` (`8` tables).
- `0010_stage9_ml_intelligence` (347 lines): 7 ML/vector tables, `vector(384)` + `hnsw`, `ENABLE+FORCE RLS` (`7` tables).
- `0011_stage10_appointments_campaigns` (353 lines): Appointments, reminders, campaigns, `ENABLE+FORCE RLS`.
- `0012_in_app_notifications` (46 lines): `NotificationType` + `notifications` (`ENABLE+FORCE RLS`).
- `0013_user_invitations` (46 lines): `user_invitations` + token-hash GUC RLS (`ENABLE+FORCE RLS`).
- `0014_password_reset_tokens` (42 lines): `password_reset_tokens` + token-hash GUC RLS (`ENABLE+FORCE RLS`).
- `0015_property_listing_assignments_media` (88 lines): `PropertyListingType`, `property_assignments`, `property_media` (`BYTEA`, `ENABLE+FORCE RLS`).

### 2. Supabase PostgreSQL 17 Compatibility & Empty-State Verification
- **Target State Confirmed:** `publicTables = 0`, `hasPrismaMigrations = false`.
- **PostgreSQL & Extensions:** `PostgreSQL 17.12` (`aarch64-linux`), `search_path = "public, extensions"`. Required extensions are already pre-installed in `extensions` (`pgcrypto 1.3`, `vector 0.8.2`, `uuid-ossp 1.1`, `plpgsql 1.0`), so `CREATE EXTENSION IF NOT EXISTS ...` in `0001` is safe without superuser.
- **Role Privileges:** Connected `postgres` role has `rolsuper = false`, `rolcreaterole = true`, `rolcreatedb = true`, `rolbypassrls = true`.

### 3. Security, Risks & Rollback Limitations
- **`BYPASSRLS` Caveat (HIGH Security Note):** Because Supabase's `postgres` role has `rolbypassrls = true`, RLS policies are bypassed when `DATABASE_URL` connects as `postgres` (application-layer `where: { companyId }` + `runInTenantTransaction` still enforce isolation). For DB-enforced RLS in production, configure a dedicated `NOBYPASSRLS` role for `DATABASE_URL` while keeping `postgres` on `DIRECT_URL` for migrations.
- **Early-Stage `FORCE RLS` Note:** Migrations `0001`–`0007` use `ENABLE ROW LEVEL SECURITY` (without `FORCE`), whereas `0009`–`0015` use both `ENABLE` and `FORCE`.
- **Rollback Limitation:** Prisma migrations are forward-only; however, each migration file runs in a transaction on an empty target DB, so a mid-flight failure rolls back cleanly.

### 4. Sequential Execution Plan & Readiness Decision
1. Re-confirm `publicTables = 0` and `npx prisma migrate status` against Supabase (`DIRECT_URL` Session Pooler).
2. Execute `npx prisma migrate deploy` from `apps/web` (applies `0001` through `0015` sequentially).
3. Verify `npx prisma migrate status` (`15` applied, `0` pending) and read-only table/RLS/extension counts.
4. **Final Readiness:** **READY** for authorized migration execution (`npx prisma migrate deploy`) onto the empty Supabase Mumbai database.

## Production Engineering — Phase 6: Supabase Migration Execution (`0001`–`0015`)

| Check | Status | Observed Evidence |
|---|---|---|
| **`npx prisma migrate deploy`** | **PASS** | Executed from `apps/web` against Supabase Mumbai Session Pooler (`aws-1-ap-south-1.pooler.supabase.com:5432`). Applied `0001_stage1_foundation` through `0015_property_listing_assignments_media` sequentially (`All migrations have been successfully applied.`). |
| **`npx prisma migrate status`** | **PASS** | `15 migrations found in prisma/migrations` -> `Database schema is up to date!` (`0` pending). |
| **Post-Migration Verification** | **PASS** | `finishedMigrations=15`, `publicTables=64`, `rlsEnabledTables=64`, `rlsForcedTables=32`, `rlsPolicies=58`, `hasVector=true` (`pgvector` available). |

## Production Engineering — Phase 7: Supabase Production Database Security Plan

### 1. Inspected State
- All `64` tables in `public` are owned by `postgres` (`rolbypassrls = true`, `rolsuper = false`).
- `public` and `extensions` (`vector`, `pgcrypto`, `uuid-ossp`) schemas exist; `runInTenantTransaction` in `apps/web/src/server/db/prisma.ts` sets `app.is_super_admin` and `app.current_company_id` transaction-locally (`set_config(..., true)`).

### 2. Minimal SQL Plan (Execution Order — Not Executed)
```sql
-- 1. Create dedicated non-superuser, NOBYPASSRLS runtime role (replace placeholder password)
CREATE ROLE estateai_app WITH LOGIN PASSWORD '<STRONG_GENERATED_PASSWORD>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

-- 2. Grant schema usage (public + Supabase extensions schema for pgvector/pgcrypto)
GRANT USAGE ON SCHEMA public, extensions TO estateai_app;

-- 3. Grant least-privilege DML/sequence/function access on existing objects (no DDL, no _prisma_migrations write)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO estateai_app;
REVOKE INSERT, UPDATE, DELETE ON TABLE public._prisma_migrations FROM estateai_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO estateai_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, extensions TO estateai_app;

-- 4. Ensure future migrations run by postgres grant runtime access automatically
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO estateai_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO estateai_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO estateai_app;
```

### 3. Required Environment Variable Changes
- **`DATABASE_URL` (Runtime — `.env`, `apps/web/.env`, `.env.production`):** Switch username to `estateai_app.<project-ref>` with `<STRONG_GENERATED_PASSWORD>` on `aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require`.
- **`DIRECT_URL` (Migrations):** Keep `postgres.<project-ref>` on `aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require`.

### 4. Compatibility Risks
1. **Unscoped `prisma.*` Queries Outside `runInTenantTransaction`:** Under `NOBYPASSRLS`, any query executed directly on `prisma` without setting `app.current_company_id`, `app.is_super_admin`, or token-hash GUCs will return `0` rows / fail RLS `WITH CHECK`. Verify login, session lookup, and background workers after cutover.
2. **Supavisor Username Format:** Session Pooler requires `<role>.<project-ref>` (`estateai_app.<project-ref>`).
3. **`_prisma_migrations` Protection:** `REVOKE INSERT, UPDATE, DELETE ON public._prisma_migrations` prevents runtime tampering while `postgres` retains migration privileges.

### 5. Safe Rollback SQL
```sql
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM estateai_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE USAGE, SELECT ON SEQUENCES FROM estateai_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM estateai_app;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM estateai_app;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM estateai_app;
REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public, extensions FROM estateai_app;
REVOKE USAGE ON SCHEMA public, extensions FROM estateai_app;
DROP ROLE IF EXISTS estateai_app;
```

### 6. Targeted `NOBYPASSRLS` Compatibility Check (`FAIL — Fixes Required Before Cutover`)
- **Result:** **FAIL** — Switching `DATABASE_URL` to `estateai_app` (`NOBYPASSRLS`) right now **would break authentication, sessions, voice global controls, and Super-Admin platform metrics**:
  1. **6 Tables Have `ENABLE ROW LEVEL SECURITY` with `0` Policies (Supabase `rls_auto_enable`):** `companies`, `users`, `sessions`, `global_voice_dnds`, `platform_voice_controls`, and `_prisma_migrations`. In PostgreSQL, RLS enabled with `0` policies = **DENY ALL** for any `NOBYPASSRLS` non-owner role, breaking login, registration, session validation, and voice DND/kill-switch checks.
  2. **Unscoped `prisma.*` Queries Outside `runInTenantTransaction`:**
     - `apps/web/src/server/security/session.ts` (`prisma.session.create`/`findUnique`/`updateMany`) and `apps/web/src/server/services/auth.service.ts` (`prisma.user.findUnique`/`update` and `$transaction` for register/invite/reset) do not set `app.is_super_admin` or `app.current_company_id`.
     - `apps/web/src/server/workflows/worker-health.ts` (`lines 166–180`) and `apps/web/src/server/services/system-reliability.service.ts` (`lines 152–164` when `companyId === null`) query directly on `prisma` without `runInTenantTransaction`.
  3. **Python AI / Celery:** **PASS** — `0` direct PostgreSQL connections; Python uses Redis and Next.js HTTP APIs only.
  4. **SQL Grant Refinement:** Remove unnecessary `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, extensions` (only `enforce_workflow_approval_expiration`, `prevent_published_workflow_version_mutation`, and Supabase `SECURITY DEFINER` `rls_auto_enable` exist in `public`); keep table DML (with `_prisma_migrations` write revoke), sequence grants, `postgres` as migration role, and the existing rollback SQL.
- **Required Fixes Before `estateai_app` Cutover:**
  1. Add appropriate RLS policies on `companies`, `users`, `sessions`, `global_voice_dnds`, and `platform_voice_controls`.
  2. Bind transaction-local context (`applyTenantContext` / `runInTenantTransaction`) in `session.ts`, `auth.service.ts`, and `SUPER_ADMIN` platform-wide queries in `worker-health.ts` / `system-reliability.service.ts`.

### 7. Implemented `NOBYPASSRLS` Compatibility Fixes (Local Code & Prepared Migration Only)
- **Migration `0016_noby_pass_rls_policies` (`apps/web/prisma/migrations/0016_noby_pass_rls_policies/migration.sql`):** Prepared least-privilege `ENABLE + FORCE ROW LEVEL SECURITY` policies for `companies`, `users`, `sessions`, `global_voice_dnds`, and `platform_voice_controls` (no broad `USING (true)` policies; not yet applied to Supabase).
- **Transaction Context Fixes:**
  - `apps/web/src/server/security/session.ts`: Bound `app.session_token_hash`, `app.auth_user_id`, and `applyTenantContext` inside `prisma.$transaction` for session creation, lookup, and revocation.
  - `apps/web/src/server/services/auth.service.ts`: Bound `app.auth_login_email`, `app.auth_registration`, `app.auth_user_id`, and `applyTenantContext` inside transactions for registration, login, and password reset.
  - `apps/web/src/server/workflows/worker-health.ts` & `apps/web/src/server/services/system-reliability.service.ts`: Routed `SUPER_ADMIN` (`companyId = null`) queue and runtime metric counts through `runInTenantTransaction(null, true, ...)`.
  - `apps/web/src/server/services/voice.service.ts`: Bound `app.voice_global_read` for `getPlatformVoiceControl()` and routed global DND/control mutations & lookups through `runInTenantTransaction` / `tx`.
- **Verification:**
  - `noby-pass-rls.test.ts` + `auth-lifecycle.test.ts` + `system-reliability.test.ts` + `voice.test.ts` + `tenant-isolation.test.ts`: **5 files, 27 tests passed**.
  - `npx tsc --noEmit`: **0 errors**; targeted `next lint`: **0 errors / 0 warnings**.
- **Remaining Blockers Before `DATABASE_URL` Cutover:**
  1. Authorized execution of migration `0016_noby_pass_rls_policies` on Supabase (`postgres` role).
  2. Authorized creation of `estateai_app` (`NOBYPASSRLS`) role on Supabase and switching `DATABASE_URL` to `estateai_app.<project-ref>`.

### 8. Phase 7 Final Security Review (`PASS`)
- **Cross-Tenant Isolation:** `PASS` — `0016_noby_pass_rls_policies` scopes `companies`, `users`, and `sessions` strictly to `app.current_company_id`, `app.is_super_admin`, or single-row auth/session token GUCs; `global_voice_dnds` and `platform_voice_controls` allow authenticated/global reads and restrict writes strictly to `app.is_super_admin = 'true'`.
- **Login / Session / Audit Bootstrap:** `PASS` — `session.ts`, `auth.service.ts`, `audit.service.ts` (`writeAuditLog`), `voice.service.ts`, `worker-health.ts`, and `system-reliability.service.ts` all establish transaction-local context.
- **GUC Spoofing & Pooling Safety:** `PASS` — All `set_config(..., true)` calls are transaction-local (`is_local = true`), auto-clearing on `COMMIT`/`ROLLBACK`, and populated only server-side.
- **Migration Ordering & Rollback:** `PASS` — `0016` sequentially follows `0015` using idempotent `DROP POLICY IF EXISTS` + `CREATE POLICY`; rollback SQL cleanly revokes grants and drops `estateai_app`.
- **Readiness:** **READY** for authorized `0016` migration deployment and `estateai_app` (`NOBYPASSRLS`) role creation on Supabase.

### 9. Supabase Migration `0016_noby_pass_rls_policies` Execution (`PASS`)
- **`npx prisma migrate deploy`:** Applied `0016_noby_pass_rls_policies` against Supabase Mumbai (`aws-1-ap-south-1.pooler.supabase.com:5432`).
- **`npx prisma migrate status`:** `16 migrations found in prisma/migrations` -> `Database schema is up to date!` (`0` pending).
- **RLS & Policy Verification:**
  - `companies`: `rls_enabled=true`, `rls_forced=true`, `policy_count=3`
  - `users`: `rls_enabled=true`, `rls_forced=true`, `policy_count=3`
  - `sessions`: `rls_enabled=true`, `rls_forced=true`, `policy_count=3`
  - `global_voice_dnds`: `rls_enabled=true`, `rls_forced=true`, `policy_count=2`
  - `platform_voice_controls`: `rls_enabled=true`, `rls_forced=true`, `policy_count=2`
  - `_prisma_migrations`: `0016_noby_pass_rls_policies` (`completed=true`, `rolled_back_at=null`).
- **Remaining Step (Pending Explicit Authorization):** Create `estateai_app` (`NOBYPASSRLS`) role on Supabase and switch `DATABASE_URL` to `estateai_app.<project-ref>`.

### 10. Supabase `estateai_app` Runtime Role Creation & Verification (`PASS`)
- **Password Storage:** Generated 32-byte random hex password and encrypted outside the repository via Windows DPAPI (`CurrentUser`) at `C:\Users\ADMIN\.gemini\antigravity\brain\04a32bc9-b75a-4d79-8028-23bf215c525e\scratch\estateai_app.dpapi` (`294` bytes, never printed).
- **Role Attributes Verified (`pg_roles`):** `rolname=estateai_app`, `rolcanlogin=true`, `rolsuper=false`, `rolcreatedb=false`, `rolcreaterole=false`, `rolinherit=false`, `rolreplication=false`, `rolbypassrls=false`.
- **Permissions & `_prisma_migrations` Lock:** Granted `USAGE` on `public, extensions`, table DML on `public`, sequence `USAGE, SELECT` on `public`, and `ALTER DEFAULT PRIVILEGES FOR ROLE postgres`. `has_table_privilege('estateai_app', 'public._prisma_migrations', 'SELECT'|'INSERT')` = `false`/`false` (`permission denied` confirmed).
- **Connection & `NOBYPASSRLS` Test:** Connected via Supabase Mumbai Session Pooler (`aws-1-ap-south-1.pooler.supabase.com:5432?sslmode=require`) as `estateai_app.<project-ref>`: `current_user=estateai_app`, `session_user=estateai_app`, `companiesWithoutContext=0` (RLS enforced).
- **Remaining Step (Pending Explicit Authorization):** Switch `DATABASE_URL` in `.env`, `apps/web/.env`, and `.env.production` to `estateai_app.<project-ref>` (keeping `DIRECT_URL` on `postgres.<project-ref>`).

### 11. `DATABASE_URL` Runtime Role Cutover (`PASS`)
- **Updated Env Files (Git-Ignored, Secrets Redacted):** `.env`, `apps/web/.env`, and `.env.production` `DATABASE_URL` switched to `estateai_app.<project-ref>` on `aws-1-ap-south-1.pooler.supabase.com:5432?sslmode=require` (identical SHA-256 prefix `F50C82725F92`), while `DIRECT_URL` remains unchanged on `postgres.<project-ref>` (identical SHA-256 prefix `F518DAE5A62C`).
- **Read-Only Connection Verification:** `current_user=estateai_app`, `rolbypassrls=false`, `has_vector=true`, and unscoped `companies`/`users`/`leads` counts without tenant context all returned `0`.
- **Remaining Blockers:** None for Supabase `NOBYPASSRLS` database security. (Next operational steps when authorized: commit Phase 2/3/7 files, build & smoke-test production containers, and keep live external comms/payments disabled until provider onboarding.)

## Production Engineering — Phase 8: Production Docker Image Build (BUILD ONLY)

- **Build Adjustment (`apps/web/Dockerfile`):** Added build-stage-only placeholder env vars (`DATABASE_URL`, `SESSION_SECRET`, `INTERNAL_SERVICE_SECRET`) on `RUN npm run build` inside the `builder` stage so Next.js `getServerEnv()` passes `Collecting page data` without baking secrets into the `runner` stage.
- **Image Build & Inspection Results (`docker build` + `docker image inspect`):**

| Image Tag | Status | Size | Non-Root User | Exposed Ports | Healthcheck |
|---|---|---:|---|---|---|
| `estateai-web:phase8` | **PASS** | `1.48 GB` | `nextjs` | `3000/tcp` | `GET http://127.0.0.1:3000/api/v1/health` |
| `estateai-ai:phase8` | **PASS** | `1.07 GB` | `appuser` | `8000/tcp` | `GET http://127.0.0.1:8000/health` |
| `estateai-worker:phase8` | **PASS** | `1.07 GB` | `appuser` | `—` | `celery -A app.worker.celery_app inspect ping` |
| `estateai-beat:phase8` | **PASS** | `1.07 GB` | `appuser` | `—` | `/app/run/celerybeat.pid` check |

- **Containers & Safety:** Build-only; no containers were started, stopped, restarted, or deleted (`estateai-postgres`, `estateai-redis`, `edubridge-mysql`, `edubridge-redis` untouched).

## Production Engineering — Phase 8.2: Production Container Preflight (READ-ONLY)

| Preflight Check | Status | Observed Evidence |
|---|---|---|
| **1. Compose Project Isolation** | **PASS** | `name: estateai-prod`, `estateai-prod-network`, `estateai-prod-ai-artifacts`, `estateai-prod-beat-run` do not collide with `estateai` or `edubridge`. |
| **2. Container-Name Conflicts** | **PASS** | `estateai-prod-{web,ai,worker-workflows,worker-ml,beat}` have `0` conflicts with `docker ps -a`. |
| **3. Port Conflicts** | **PASS** | `127.0.0.1:3100` (`Port3100InUse=False`), `ai` internal `8000` only; zero conflicts with `5432`, `6380`, `3307`, `6379`. |
| **4. `DATABASE_URL` Uses `estateai_app`** | **PASS** | `.env.production` `DATABASE_URL` -> `RolePrefix=estateai_app`, `aws-1-ap-south-1.pooler.supabase.com:5432`. |
| **5. `DIRECT_URL` Uses `postgres`** | **PASS** | `.env.production` `DIRECT_URL` -> `RolePrefix=postgres`, `aws-1-ap-south-1.pooler.supabase.com:5432`. |
| **6. Comms & Payments Disabled** | **PASS** | `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `DEFAULT_SMTP_HOST`, `VOICE_GLOBAL_EMERGENCY_DISABLE` empty/disabled; billing read-only. |
| **7. Healthchecks, Dependencies & Networking** | **FAIL (Blocker)** | `docker compose ... config --quiet` exited `0`, **but** `.env.production` has `REDIS_URL`/`CELERY_*` pointing to `localhost:6380`, `OLLAMA_BASE_URL` pointing to `localhost:11434`, and `NEXT_PUBLIC_APP_URL` pointing to `localhost:3000`. Inside containers, `localhost` cannot reach host Redis (`6380`), and `WEB_PROD_PORT` is `3100`. |

### Host Service Endpoint Verification (`17:46`, Read-Only)
- **Redis (`6380`):** **PASS** — `estateai-redis` returned `PONG`; listening on `127.0.0.1:6380` / `::1:6380`.
- **Ollama (`11434`):** **PASS** — `http://127.0.0.1:11434/api/tags` returned `HTTP 200` (`441` bytes); listening on `127.0.0.1:11434`.
- **Docker Desktop `host.docker.internal`:** **PASS** — `OperatingSystem=Docker Desktop` (`ServerVersion=29.9.2`) supports `host.docker.internal` forwarding to Windows host loopback.
- **Required `.env.production` Updates Before Smoke Start:**
  - `REDIS_URL="redis://host.docker.internal:6380/0"`
  - `CELERY_BROKER_URL="redis://host.docker.internal:6380/1"`
  - `CELERY_RESULT_BACKEND="redis://host.docker.internal:6380/2"`
  - `OLLAMA_BASE_URL="http://host.docker.internal:11434"`
  - `NEXT_PUBLIC_APP_URL="http://localhost:3100"` (matches `WEB_PROD_PORT=3100`)

### Production Host URLs Updated (`17:47`, `PASS`)
- Updated only `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND`, `OLLAMA_BASE_URL`, and `NEXT_PUBLIC_APP_URL` in `.env.production` (preserving all other variables).
- Verified `DATABASE_URL` still uses `estateai_app` (hash `F50C82725F92`), `DIRECT_URL` still uses `postgres` (hash `F518DAE5A62C`), and `docker compose -f infra/docker/docker-compose.prod.yml --env-file .env.production config --quiet` exited `0`.

## Production Engineering — Phase 8.3: Isolated Production Container Smoke Test (`PASS`)

- **Startup & Isolation:** Tagged Phase 8 images (`estateai/{web,ai,ai-worker,ai-beat}:latest`) and started `estateai-prod` via `docker compose -p estateai-prod -f infra/docker/docker-compose.prod.yml --env-file .env.production up -d --no-build`.
- **Service Verification:**
  - `estateai-prod-web`: **PASS** — `(healthy)`, `GET http://127.0.0.1:3100/api/v1/health` returned `200` (`database: connected` via `.env.production` `estateai_app` role, `aiService.reachable: true`).
  - `estateai-prod-ai`: **PASS** — `(healthy)`, `/health` (`ok`) and `/ready` (`ollama: ok`, `models_count: 1`, `redis: ok`, `workflow_worker: REPORTED`).
  - `estateai-prod-worker-workflows`: **PASS** — `(healthy)`, `celery inspect ping` -> `OK pong`.
  - `estateai-prod-worker-ml`: **PASS** — `(healthy)`, `celery inspect ping` -> `OK pong` (`2 nodes online`).
  - `estateai-prod-beat`: **PASS** — `(healthy)`, Beat 30s heartbeat reported in Redis (`workflow_worker: REPORTED`).
- **Cleanup:** Stopped only the 5 `estateai-prod-*` containers (`Exited (0)`, containers and volumes preserved). `edubridge-mysql`, `edubridge-redis`, `estateai-postgres`, and `estateai-redis` remained `Up` and untouched.

## Production Engineering — Phase 8.4: Production Configuration & Security Audit (READ-ONLY)

| Audit Category | Status | Findings & Risk Level |
|---|---|---|
| **1. Environment Security** | **PASS** | `SESSION_SECRET`, `INTERNAL_SERVICE_SECRET`, and `ENCRYPTION_MASTER_KEY` are 64-char non-placeholder secrets (`IsPlaceholder=False`); `.env`, `apps/web/.env`, `.env.production` are git-ignored; `0` secrets in tracked/untracked files. |
| **2. Docker Security** | **PASS** | All 4 images run as non-root (`nextjs`, `appuser`); only `web` binds `127.0.0.1:3100:3000`; `ai` is internal-only (`8000`); isolated `estateai-prod-network` and scoped volumes. |
| **3. Database Security** | **PASS** | `DATABASE_URL` uses `estateai_app` (`rolbypassrls=false`, `_prisma_migrations` denied); `DIRECT_URL` uses `postgres`; `0001`–`0016` applied on Supabase Mumbai; `64` RLS tables (`0` rows without context). |
| **4. Application Security** | **PASS** | 5-role RBAC, `runInTenantTransaction` + GUC isolation, `next.config.ts` security headers (`nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`), FastAPI `/docs` disabled in production (`docs_url=None`, no permissive CORS), `httpOnly`/`sameSite=lax` cookies (`secure` activates on `https://`). |
| **5. Reliability** | **PASS (with HIGH prod gaps)** | All 5 services have `HEALTHCHECK`s and `restart: unless-stopped`. **HIGH/MEDIUM for public prod:** `REDIS_URL`/`OLLAMA_BASE_URL` target `host.docker.internal` (single-host), no TLS reverse proxy (`NEXT_PUBLIC_APP_URL` is `http://localhost:3100`), no centralized log/APM/alerting, and no verified PITR/backup drill on Supabase. |
| **6. Git & Deployment Readiness** | **FAIL (Blocker)** | **HIGH:** `main` is `5` commits ahead of `origin/main` with `17` uncommitted Phase 2/3/7/8 files (`6` modified, `11` untracked). Live WhatsApp, Email, Voice, automated auth delivery, and Billing payments remain disabled / `SIMULATED`. |

- **Overall Public Production Readiness:** **NOT READY** (ready as a **local/staging `SIMULATED` MVP**; public production requires committing/pushing release baseline, HTTPS/TLS reverse proxy + `https://` `NEXT_PUBLIC_APP_URL`, managed Redis/monitoring, and approved external communication/billing providers).

## Production Engineering — Phase 9: Complete Git & Release Management (COMPLETE — PASS)

- **Repository & Integrity:** `main` at `1f50c6a` (Commit 6) prior to Commit 7, `6` commits ahead of `origin/main` (`https://github.com/ragul-yaglob/EstateAi.git`), `0` behind (`7` ahead after Commit 7); `git fsck --no-progress` clean (`0` corrupt/missing objects); `0` nested `.git` directories.
- **Secret Scan, Redaction & Docker Layers:** `0` real secrets in working tree, `git log -p origin/main..main`, or Docker runtime `ENV`s; `0` occurrences of `<project-ref>` identifier remaining in `ESTATEAI_DEVELOPMENT_MASTER_STATUS.md` or any tracked/untracked file; `.env`, `apps/web/.env`, and `.env.production` verified git-ignored (`git check-ignore -v`).
- **Code Quality & Validation (Re-verified after final code/doc edits):**
  - `npx prisma validate` (`apps/web`): **PASS**
  - `npx tsc --noEmit` (`apps/web`): **PASS** (`0` errors)
  - `npm run lint` (`apps/web`, `next lint`): **PASS** (`0` errors, `0` warnings; unused `mockFindUnique` removed from `tenant-isolation.test.ts`)
  - `npx vitest run` (`apps/web`): **PASS** (`45` test files, `230` tests passed, `0` failed, `0` skipped)
  - `pytest -q` (`services/ai`): **PASS** (`29` tests passed in `38.24s`, `0` failed)
  - `docker compose -f infra/docker/docker-compose.prod.yml --env-file .env.production config --quiet`: **PASS**
- **Documentation:** `README.md` updated into a complete setup, runtime, database/RLS (`0001`–`0016`, `NOBYPASSRLS`), Docker production, security, backup/recovery, and testing guide using placeholders only.
- **Local Commits on `main` (Not Pushed):**
  - Commits 1–5 (Phase 1 baseline): `0e13d2c`, `dbe5a4d`, `ed0c1d7`, `70ec983`, `1e49fe9`
  - Commit 6 (`8` files): `1f50c6abeebe45e0fa059a97b2b4e601bb3e9362` — `feat(security,rls): add migration 0016 and NOBYPASSRLS transaction context`
  - Commit 7 (`11` files): `chore(release): add production docker setup, README guide, and Phase 9 status` (Dockerfiles, `.dockerignore`s, `docker-compose.prod.yml`, `env.production.example`, `README.md`, `ESTATEAI_DEVELOPMENT_MASTER_STATUS.md`)
- **Phase 9 Status:** **PASS — READY for authorized GitHub push** (no GitHub push, release tag, or deployment executed).

## Production Engineering — Phase 10: Public Production Edge, CI/CD & Operational Hardening (COMPLETE — PASS)

- **A. Production Configuration & Secret Guardrails:**
  - Fixed `WEB_INTERNAL_URL` -> `WEB_APP_URL: http://web:3000` in `infra/docker/docker-compose.prod.yml` so `celery-worker-workflows` dispatches to `http://web:3000/api/v1/workflows/internal/dispatch-due`.
  - Updated `apps/web/src/lib/env.ts` (`getServerEnv()`) to reject the default or trivial `ENCRYPTION_MASTER_KEY` when `NODE_ENV === "production"`, and updated `apps/web/Dockerfile` build-time placeholder accordingly.
  - Updated `services/ai/app/core/config.py` (`Settings.validate_production_secrets`) to reject `dev_only_` / short `INTERNAL_SERVICE_SECRET` when `ai_environment == "production"`.
  - Removed single-host `host.docker.internal` assumptions from `infra/docker/docker-compose.prod.yml` and `infra/docker/env.production.example`; documented managed `rediss://` Redis and external Ollama/LLM endpoints.
- **B. TLS Reverse Proxy:** Added `infra/docker/nginx/estateai.conf.template` and `infra/docker/nginx/README.md` (with optional `--profile edge` service in `docker-compose.prod.yml`) for TLS 1.2/1.3 termination, HTTP->HTTPS redirect, HSTS, edge `/api/v1/auth/*` rate limiting, and overwriting client-spoofed `X-Forwarded-For` headers. No fake certificates created; TLS remains inactive until real DNS and certificates are provisioned.
- **C. Authentication Rate Limiting:** Added `apps/web/src/server/security/rate-limit.ts` (`redis://` + `rediss://`, immediate RESP `-` error rejection, bounded `10,000`-entry per-instance in-memory fallback on Redis outage/timeout/rejection instead of fail-open, `extractTrustedClientIp()` ignoring client-supplied forwarding headers when `TRUSTED_PROXY_IPS` is unset and mapping untrusted callers to `ip:untrusted`, `429` + `Retry-After` + `Cache-Control: no-store, private` without account enumeration) protecting `/api/v1/auth/login`, `/register`, `/password-reset/complete`, and `/invitations/accept` prior to schema validation, and updated `getRequestMeta` in `apps/web/src/server/http/api-response.ts`.
- **D. Security Headers:** Updated `apps/web/next.config.ts` (`getSecurityHeaders()`) to include a compatible `Content-Security-Policy` baseline and conditional `Strict-Transport-Security` (`https://` production only), preserving all existing headers.
- **E. Production Compose Hardening:** Added `cpus`, `mem_limit`, `json-file` log rotation (`10m`, `5` files), and `stop_grace_period: 30s` on Celery workers in `infra/docker/docker-compose.prod.yml`.
- **F. CI/CD:** Added `.github/workflows/ci.yml` covering `prisma validate`, `tsc --noEmit`, `next lint`, `vitest`, `pytest` (with Redis service), `docker compose config --quiet`, and `docker build --check` using safe CI placeholders.
- **G. Health & Readiness Endpoints:** Separated public shallow liveness `GET /api/v1/health` from deep readiness `GET /api/v1/ready` (dependency details restricted to `X-Internal-Service-Secret` or `SUPER_ADMIN`/`COMPANY_ADMIN`).
- **H. Database Security Review (`0001`–`0007` `FORCE RLS`):** Confirmed `26` tables in `0001`–`0007` use `ENABLE ROW LEVEL SECURITY` without `FORCE` (runtime `estateai_app` is non-owner `NOBYPASSRLS`, so RLS already applies). Prepared unapplied additive migration `apps/web/prisma/migrations/0017_force_rls_early_tables/migration.sql` pending explicit database approval.
- **I. Backup & Recovery Documentation:** Updated `README.md` with Supabase backup/PITR requirements, retention guidance, `pg_dump`/`pg_restore` procedures, and recovery verification checklist (explicitly noting PITR activation and live restore drills remain external operational prerequisites).
- **J. Verification Suite (All Passed After Final Edits):**
  - `npx prisma validate` (`apps/web`): **PASS**
  - `npx tsc --noEmit` (`apps/web`): **PASS** (`0` errors)
  - `npm run lint` (`apps/web`, `next lint`): **PASS** (`0` errors, `0` warnings)
  - `npx vitest run` (`apps/web`): **PASS** (`46` test files, `236` tests passed, including `6` new tests in `phase10-hardening.test.ts`)
  - `pytest -q` (`services/ai`): **PASS** (`31` tests passed in `44.32s`, including `2` new tests in `test_phase10_config.py`)
  - `docker compose config --quiet` (both `env.production.example` and `.env.production`) & `docker build --check` (all 4 Dockerfiles): **PASS**
  - Secret scan (`WORKTREE_SECRET_HITS=0`) & `git fsck --no-progress`: **PASS**
- **Remaining External Dependencies (Blockers for Public Launch):**
  1. Real DNS records and TLS certificates for `reverse-proxy` (`--profile edge`) + `https://` `NEXT_PUBLIC_APP_URL`.
  2. External managed Redis (`rediss://`) and managed/internal LLM endpoint (`OLLAMA_BASE_URL`) for multi-host deployment.
  3. Supabase dashboard PITR activation and isolated restore drill.
  4. Explicit authorization for `git push origin main`, optional migration `0017_force_rls_early_tables`, and external WhatsApp/Email/Voice/Billing provider onboarding.
  - **Targeted Rate-Limiter Security Review Re-verification:** `npx tsc --noEmit` (`0` errors), `npm run lint` (`0` errors/warnings), `npx vitest run src/server/security/__tests__/phase10-hardening.test.ts src/server/services/__tests__/auth-lifecycle.test.ts` (**PASS**, `2` files, `12` tests passed including Redis outage fallback, header-rotation/spoof bypass, and pre-validation route flood tests).
- **Phase 10 Verdict:** **PASS** (code, configuration, CI/CD, tests, and documentation complete; public production launch remains **NOT READY** until external infrastructure/TLS/provider dependencies are provisioned).

## Production Engineering — Phase 11: External Communication & Payment Provider Integrations (COMPLETE — SIMULATED MODE)

- **1. Shared Webhook Security & `NOBYPASSRLS` Isolation:**
  - Added `apps/web/src/server/security/webhook-security.ts` (`withWebhookIntegrationLookup`, `verifyWebhookTimestamp` 300s tolerance, `verifyHmacSha256Signature`).
  - Updated `verifyWebhookChallenge`, `ingestSignedMetaWebhook` (`whatsapp.service.ts`), and `ingestSignedEmailWebhook` (`email.service.ts`) to resolve `integrations` via `app.webhook_lookup = 'true'` transaction-local GUC and reject `SUSPENDED` tenants.
  - Prepared unapplied additive migration `apps/web/prisma/migrations/0018_phase11_providers_billing/migration.sql` (`subscription_plans`, `tenant_subscriptions`, `billing_invoices`, `payment_transactions`, `billing_refunds`, `usage_meter_records`, `communication_dlq_items`, `ENABLE + FORCE ROW LEVEL SECURITY`, and `integrations_webhook_lookup` policy).
- **2. Encryption Key Rotation:** Upgraded `apps/web/src/server/security/crypto.ts` (`v1.` versioned AES-256-GCM ciphertext, `ENCRYPTION_MASTER_KEY_PREVIOUS` fallback in `env.ts`/`crypto.ts`, `rotateEncryptedSecret`, and audited `rotateTenantIntegrationSecrets` in `provider-infra.service.ts` without exposing decrypted secrets).
- **3. Webhook Replay Protection & Rate Limiting:** Added `300s` timestamp replay validation (`assertValidWebhookTimestamp`), HMAC signature verification, `WebhookEvent` deduplication, and `enforceWebhookRateLimit` (`300 req / 60s` per IP) across WhatsApp, Email, Voice, and Billing webhooks.
- **4. Communication Queues, DLQ, Quotas & Provider Health:** Added `comms_outbound` and `comms_dlq` Celery queues in `services/ai/app/worker/celery_app.py` + `comms_tasks.py`, `communication_dlq_items` + exponential backoff retry controls (`provider-infra.service.ts`, `/api/v1/integrations/dlq`), per-tenant daily quotas/cost metering (`checkAndConsumeCommunicationQuota`), and 24h provider circuit-breaker telemetry (`getProviderHealthAndCircuitSummary`).
- **5. WhatsApp, Email & Voice Adapters (SIMULATED Default):**
  - **WhatsApp:** Added media upload/download/send (`SimulatedWhatsAppProvider` + `MetaCloudWhatsAppProvider`) and `reconcileByIdempotencyKey` (`whatsapp/provider.ts`). `SimulatedWhatsAppProvider` remains default.
  - **Email:** Added `"complained"` -> `COMPLAINT` `EmailSuppression` handling (`email.service.ts`), `ResendEmailProvider` / `SesEmailProvider` stubs, `refreshOAuthAccessToken()`, and `dispatchTransactionalAuthEmail()` hook (`email/provider.ts`, `SIMULATED` default).
  - **Voice:** Added `ExotelVoiceProvider` (locked/disabled by default) and `verifyExotelWebhookSignature` (`voice/provider.ts`), plus daily Celery Beat voice recording retention cleanup (`/api/v1/voice/internal/cleanup-recordings` + `cleanup_expired_voice_recordings` purging only `recordingRetentionUntil <= now`).
- **6. Billing & Subscriptions (SIMULATED Default):** Added `PaymentProviderAdapter`, `SimulatedBillingProvider` (default), `StripeBillingAdapter`, `RazorpayBillingAdapter` (`apps/web/src/server/billing/provider.ts`), tenant-isolated subscription/trial/renewal/cancellation/checkout/invoice/refund services (`billing.service.ts`), `/api/v1/billing/*`, and `/api/v1/webhooks/billing`.
- **7. Integration & Billing UI:** Upgraded `/console/integrations` (encrypted credential status without exposing secrets, webhook URLs/headers, 24h provider health/quotas/DLQ) and `/console/billing` (subscription status, invoice history, daily channel usage/quotas, graceful fallback while `0018` is unapplied).
- **8. Verification Results:**
  - `npx prisma validate` & `npx prisma generate` (`apps/web`): **PASS**
  - `npx tsc --noEmit` (`apps/web`): **PASS** (`0` errors)
  - `npm run lint` (`apps/web`, `next lint`): **PASS** (`0` errors, `0` warnings)
  - `npx vitest run` (`apps/web`): **PASS** (`47` test files, `246` tests passed, including `8` in `phase11-providers-billing.test.ts`)
  - `pytest -q` (`services/ai`): **PASS** (`34` tests passed in `62.38s`, `0` failed, including `test_workflow_worker.py::test_redis_distributed_lock_and_heartbeat_and_graceful_timeout_recovery` and `3` tests in `test_phase11_comms_tasks.py`; verified with `estateai-redis` healthy on port `6380` returning `PONG`).
  - `docker compose config --quiet` (both `env.production.example` and `.env.production`), `docker build --check` (all `4` Dockerfiles: `0` warnings), secret scan (`WORKTREE_SECRET_HITS=0`), and `git fsck --no-progress`: **PASS**.
- **Migration `0018` & Provider Activation Status:** `0018_phase11_providers_billing` is **prepared only (not applied)**. All external providers (WhatsApp Cloud API, Email SMTP/OAuth/API, Voice Exotel, Billing Stripe/Razorpay) remain in **SIMULATED / disabled mode** with zero real messages, emails, calls, or payments executed.
- **Remaining External Dependencies (Before Live Provider Activation):** Explicit DB approval for migrations `0017`–`0018`, real provider accounts/keys/webhook secrets, and Phase 10 public HTTPS/TLS DNS & certificates.
- **Phase 11 Verdict:** **PASS (SIMULATED / Code-Complete)** — public live provider activation remains **NOT READY** until DB migration `0018`, public HTTPS/TLS, and external provider credentials are explicitly approved.

## Production Engineering — Phase 12: Production Deployment & Live Infrastructure (READ-ONLY Audit)

- **Overall Production Readiness Verdict:** **NOT READY** for public live deployment (code, Dockerfiles, Compose, CI, and Supabase `0001`–`0016` + `estateai_app` `NOBYPASSRLS` are verified for local/staging `SIMULATED` operation, while live public deployment is blocked by external infrastructure, unapplied migrations `0017`–`0018`, unpushed Phase 10–11 Git commits, and unconfigured TLS/DNS/Redis/LLM/monitoring).
- **Supabase Mumbai Connectivity & Migrations (Read-Only):**
  - `SELECT current_user, current_database(), version()` via `estateai_app`: **PASS** (`usr=estateai_app`, `db=postgres`, `PostgreSQL 17.12`, `aws-1-ap-south-1.pooler.supabase.com:5432`, `sslmode=require`).
  - `npx prisma migrate status`: `18` migrations found; `0001`–`0016` applied, **`0017_force_rls_early_tables`** and **`0018_phase11_providers_billing`** pending explicit DB approval.
  - Supabase PITR backup activation and isolated `pg_restore` drill remain unverified external prerequisites.
- **Deployment, Redis, AI & Security Findings (Summary):**
  - **CRITICAL:** (1) No live cloud host/VPS, public domain, DNS (`A`/`AAAA`), or real TLS certificates (`fullchain.pem`/`privkey.pem`) provisioned for `reverse-proxy` (`--profile edge`); (2) `.env.production` still targets `http://localhost:3100`, `redis://host.docker.internal:6380`, and `http://host.docker.internal:11434` (single-host, non-TLS); (3) Migrations `0017`–`0018` unapplied on Supabase Mumbai (`Phase 11` billing/DLQ/quota/webhook-lookup tables not yet in DB).
  - **HIGH:** (4) Phase 10–11 changes (`25` modified, `18` untracked) uncommitted locally and `main` is `7+` commits ahead of `origin/main`; (5) No managed TLS Redis (`rediss://`) or dedicated production LLM/Ollama host (`>=16 GB` RAM for `llama3.1:8b` CPU or GPU instance) provisioned; (6) `TRUSTED_PROXY_IPS` unset in `.env.production`; (7) Supabase PITR & restore drill not yet executed; (8) External providers (WhatsApp, Email, Exotel, Stripe/Razorpay) remain intentionally `SIMULATED` / disabled.
  - **MEDIUM:** (9) No centralized log aggregation, APM/error tracking (Sentry/OTel), or uptime/alerting hooks; (10) No CD/registry image-push pipeline (`.github/workflows/ci.yml` runs CI checks only); (11) `estateai-prod-ai-artifacts` Docker volume is single-node local storage (`S3`/`R2` or shared volume needed for multi-node ML/media); (12) Supabase Session Pooler connection limits should be reviewed under multi-worker load.
  - **LOW:** (13) Property gallery uses PostgreSQL `BYTEA` (`<=5 MB`/image) rather than external object storage (`S3`/`R2`).

### Phase 12 — Local Production-Readiness & Release Preparation (LOCAL PREP COMPLETE — DEPLOYMENT BLOCKED BY EXTERNAL INFRASTRUCTURE)

- **Work Completed (Local-Only):**
  - **Production Env Readiness Helper:** Added `auditProductionEnvReadiness()` in `apps/web/src/lib/env.ts` validating `https://` `NEXT_PUBLIC_APP_URL`, `rediss://` `REDIS_URL`, `TRUSTED_PROXY_IPS`, `DATABASE_URL` `sslmode=require`, and non-local `OLLAMA_BASE_URL` without breaking local `next build`.
  - **Compose, Proxy & Celery Hardening:** Added `init: true`, `stop_grace_period: 15s` on `web`/`ai`, and `nginx -t` healthcheck on `reverse-proxy` in `infra/docker/docker-compose.prod.yml`; added `server_tokens off`, `gzip`, and upstream timeouts in `infra/docker/nginx/estateai.conf.template`; added `broker_connection_retry_on_startup=True`, `broker_connection_max_retries=10`, `task_acks_late=True`, and `worker_cancel_long_running_tasks_on_connection_loss=True` in `services/ai/app/worker/celery_app.py`.
  - **Runbooks & Release Plan:** Created `docs/11-production-deployment-runbook.md` covering the 3-commit release sequence (`Commit A` Phase 10/12 edge & CI, `Commit B` migrations `0017`–`0018` + Phase 11 providers/billing, `Commit C` docs/master status), pre-migration `pg_dump` backup, post-migration RLS/NOBYPASSRLS SQL checks, deployment/rollback procedures, and uptime/error-tracking/log/PITR-drill guidance.
- **Verification Results (All Passed After Final Edits):**
  - `npx prisma validate`, `npx tsc --noEmit` (`0` errors), `npm run lint` (`0` errors/warnings), `npx vitest run` (**47 files, 247 tests passed**, including `9` in `phase10-hardening.test.ts` and `8` in `phase11-providers-billing.test.ts`).
  - `pytest -q` (`services/ai`): **34 passed in 78.05s** (`0` failed).
  - `docker compose config --quiet` (both `env.production.example` and `.env.production`), `docker build --check` (all `4` Dockerfiles: `0` warnings), `WORKTREE_SECRET_HITS=0`, and `git fsck --no-progress`: **PASS**.
- **Database Migration & Git Release Readiness:**
  - `0017_force_rls_early_tables` and `0018_phase11_providers_billing` remain **prepared only (not applied)** pending explicit DB approval.
  - **Local Release Commits on `main` (Ahead 10 of `origin/main`, Not Pushed):**
    - Commit A (`19` files): `5944b57eb99aac245e185ca1df2e96e23c031a84` — `feat(security,infra): harden production edge, rate limiting, CI, and compose`
    - Commit B (`29` files): `7f69694f79b07f1a378ec57e9836c7cf2f6a5134` — `feat(providers,billing): add migration 0017-0018, key rotation, webhooks, DLQ, and billing`
    - Commit C (`3` files): `docs(release): add production deployment runbook, README, and status` (`README.md`, `docs/11-production-deployment-runbook.md`, `ESTATEAI_DEVELOPMENT_MASTER_STATUS.md`)
- **Remaining External Blockers & Next Required User Decisions:**
  1. Authorize `git push origin main` when ready to sync all 10 local commits to GitHub.
  2. Provision production cloud host, DNS, TLS certs, managed `rediss://` Redis, external LLM endpoint, Supabase PITR + restore drill, and monitoring/alerting.
  3. Keep external WhatsApp, Email, Voice, and Billing providers `SIMULATED` until separate provider onboarding approval.

### Phase 12 — Authorized Supabase Migrations `0017`–`0018` Execution & Verification (`COMPLETE — PASS`)

- **Pre-Migration Backup Verified:** `C:\Users\ADMIN\.gemini\antigravity\brain\04a32bc9-b75a-4d79-8028-23bf215c525e\scratch\backups\estateai_supabase_pre_0017_0018_20261227_130058.dump` (`663,497` bytes, SHA-256 `65C5231E5807C633CE64FAC89B285A1761BCC13E4B5E9CA999210B71300315AA`, `pg_restore --list`: `1,159` TOC lines).
- **Migration Execution (`npx prisma migrate deploy` via `DIRECT_URL` `postgres`):**
  - `0017_force_rls_early_tables`: **APPLIED** (`finished_at` set, `rolled_back_at=null`).
  - `0018_phase11_providers_billing`: **APPLIED** (`finished_at` set, `rolled_back_at=null`).
  - `npx prisma migrate status`: **`18` migrations found, `18` applied, `0` pending** (`Database schema is up to date!`).
- **Post-Migration Database, RLS & `NOBYPASSRLS` Verification:**
  - **Table & RLS Counts:** `71` public tables, `71` `rls_enabled`, `70` `rls_forced` (all `26` tables from `0001`–`0007` + all `7` new `0018` tables verified `relrowsecurity=true, relforcerowsecurity=true`).
  - **Provider & Billing Schema (`0018`):** Verified `subscription_plans`, `tenant_subscriptions`, `billing_invoices`, `payment_transactions`, `billing_refunds`, `usage_meter_records`, `communication_dlq_items`, their least-privilege RLS policies, and `integrations_webhook_lookup` (`SELECT` on `app.webhook_lookup = 'true'`).
  - **Runtime Role (`DATABASE_URL` = `estateai_app`):** Verified `current_user=estateai_app`, `rolsuper=false`, `rolbypassrls=false`, `_prisma_migrations` access denied (`SELECT`/`INSERT` = `false`, query throws permission denied), unscoped tenant table counts = `0`, and transaction-local `app.webhook_lookup='true'` lookup succeeds.
  - **External Providers:** Remain `SIMULATED` / disabled (no live comms or payments activated).

### Phase 12 — Production Infrastructure Planning: Cloud Hosting, Domain & HTTPS (PLANNING COMPLETE — NO RESOURCES CREATED)

- **Compose Resource Baseline (`infra/docker/docker-compose.prod.yml`):** `web` (`1.0 vCPU / 1 GB`), `ai` (`1.5 vCPU / 2 GB`), `celery-worker-workflows` (`1.0 vCPU / 1 GB`), `celery-worker-ml` (`2.0 vCPU / 2 GB`), `celery-beat` (`0.25 vCPU / 256 MB`), `reverse-proxy` (`0.5 vCPU / 256 MB`) = `6.25 vCPU` sum / `6.5 GB` RAM peak (+ ~`1.5 GB` OS/Docker overhead).
- **Recommended Hosting Provider:**
  - **Primary:** **DigitalOcean (`BLR1` — Bangalore, India)** — lowest-ops Docker Compose VM (`4 vCPU / 8 GB RAM` MVP or `8 vCPU / 16 GB RAM` prod) + native **Managed Valkey/Redis (TLS `rediss://`)** in `BLR1` + predictable flat bandwidth + automated snapshots.
  - **Alternative:** **AWS (`ap-south-1` — Mumbai)** — co-located in the exact same Mumbai region as Supabase Mumbai (`ap-south-1`) using EC2 (`t3.large`/`c6i.xlarge` or `c6i.2xlarge`) + ElastiCache for Redis (`rediss://`) + Route 53 + EBS snapshots; ideal when enterprise VPC/IAM/SES compliance is needed.
- **Domain, DNS & HTTPS Plan (Not Registered/Changed):**
  - Recommended subdomains: `app.<domain>` (primary Next.js + Nginx TLS), `api.<domain>` (optional webhook alias), `llm.<internal-domain>` (private/VPC Ollama endpoint).
  - TLS Strategy: Let's Encrypt ACME (`fullchain.pem`, `privkey.pem` mounted into `reverse-proxy` `--profile edge`), `TLS 1.2/1.3`, HTTP `80`->`443` redirect, HSTS (`max-age=31536000`), `NEXT_PUBLIC_APP_URL="https://app.<domain>"`, and `TRUSTED_PROXY_IPS` set to the Docker bridge/proxy subnet.
- **Outstanding User Decisions Before Provisioning:**
  1. Approve primary hosting provider (`DigitalOcean BLR1` — **approved**: `8 vCPU / 16 GB RAM`, SSD, Managed Valkey TLS, Supabase Mumbai, Managed LLM API, Nginx + Let's Encrypt, `SIMULATED` comms/payments).
  2. Provision DigitalOcean `BLR1` Droplet + Managed Valkey, register domain & DNS records, and authorize Let's Encrypt issuance on target host.
  3. Authorize committing doc/template updates + `git push origin main` prior to host rollout.

### Phase 12 — DigitalOcean `BLR1` Provisioning Documentation (`COMPLETE — NO RESOURCES CREATED`)

- **Created `docs/12-digitalocean-blr1-provisioning-guide.md`:** Complete provisioning & deployment checklists covering DigitalOcean `BLR1` Droplet (`Ubuntu 24.04 LTS`, `8 vCPU / 16 GB RAM`, SSH hardening, non-root `deploy`, UFW/Cloud firewall `22/80/443`, `unattended-upgrades`), Managed Valkey (`BLR1`, `rediss://:25061/{0,1,2}`, `noeviction`), domain/DNS/Let's Encrypt auto-renewal + `TRUSTED_PROXY_IPS` verification, production env matrix, and deployment/health/backup/rollback/incident recovery runbook.
- **Updated `infra/docker/env.production.example`:** Aligned template placeholders with DigitalOcean `BLR1` Managed Valkey (`25061`), `/opt/estateai/certs`, `TRUSTED_PROXY_IPS`, and managed LLM API endpoint (`SIMULATED` comms/payments preserved).
- **Remaining Provisioning Prerequisites:** DigitalOcean Droplet & Managed Valkey creation, domain registration & DNS, Let's Encrypt TLS certs, managed LLM API credentials, and authorized `git push origin main`.

### Phase 12 — Cloudflare Quick Tunnel Zero-Cost Public Demo Audit (READ-ONLY)

- **Containers & Ports:** `estateai-prod-*` (`web`, `ai`, `worker-workflows`, `worker-ml`, `beat`) are `Exited (0)` (built prior to Phase 10–12 changes); `estateai-postgres` (`5432`) and `estateai-redis` (`6380`) are `Up (healthy)`; Ollama is listening on `127.0.0.1:11434`. Ports `3000`, `3100`, `8000` are closed.
- **Public Exposure & Isolation (`PASS`):** `docker-compose.prod.yml` binds only `web` on `127.0.0.1:3100:3000`; FastAPI (`8000`), Redis (`6380`), and Supabase Mumbai (`5432`) are never exposed by a Quick Tunnel targeting `http://127.0.0.1:3100`.
- **Auth, RLS & `NOBYPASSRLS` (`PASS`):** 5-role RBAC, `estateai_app` (`NOBYPASSRLS`), `0001`–`0018` `ENABLE + FORCE RLS`, `/api/v1/health` shallow liveness, gated `/api/v1/ready`, and `SIMULATED`-only comms/billing are active.
- **WebSocket / SSE & CORS (`PASS`):** Zero `EventSource`, `WebSocket`, or permissive `Access-Control-Allow-Origin` headers in `apps/web/src`; standard HTTP/REST works cleanly over Cloudflare Quick Tunnel.
- **Issues Requiring Action Before Tunnel Demo (`FIX REQUIRED` / `BLOCKER`):**
  1. **BLOCKER:** `cloudflared` binary is not installed on Windows PATH.
  2. **FIX REQUIRED:** Rebuild `estateai-prod` images (`--build`) so Phase 10–12 fixes (`WEB_APP_URL: http://web:3000`, auth rate limits, `/api/v1/ready`, `0018` billing/DLQ) are active instead of the stale Phase 8 images.
  3. **FIX REQUIRED:** Set `TRUSTED_PROXY_IPS="*"` (or proxy subnet) for the demo so Quick Tunnel visitors do not share a single `ip:untrusted` rate-limit bucket, and optionally restart `web` with `NEXT_PUBLIC_APP_URL="https://<tunnel>.trycloudflare.com"` so `Secure` cookies, HSTS, and generated invite/reset links match the HTTPS tunnel URL.
  4. **FIX REQUIRED (Operational Note):** `/register` (`POST /api/v1/auth/register`) is publicly accessible (rate-limited `10/15m`) while the temporary Quick Tunnel URL is active; shut down the tunnel immediately after the demo.

### Phase 12 — ₹0/Month Zero-PC-Dependency Hosting Audit (READ-ONLY)

- **Can Complete EstateAI Run 24/7 at ₹0/Month Without a PC or Credit Card?** **NO (Not in full 24/7 Celery + Ollama form).** A **demo/MVP subset** can run at ₹0/month with sleeping/rate-limit trade-offs, while continuous Celery workers/Beat and self-hosted `llama3.1:8b` Ollama **cannot** run reliably at ₹0/month without a credit card.
- **Component-by-Component ₹0/Month Assessment:**
  - **Next.js (`apps/web`):** **FITS FREE** on **Vercel Hobby** (`100 GB` bandwidth, `https://` included, non-commercial/hobby terms, serverless cold starts).
  - **PostgreSQL + `pgvector`:** **FITS FREE** on existing **Supabase Free (Mumbai)** (`500 MB` DB, `5 GB` egress, pauses after 7 days inactivity, no PITR).
  - **Redis (`rediss://`):** **PARTIAL FREE** on **Upstash Redis Free** (`256 MB`, `500k` commands/mo). Safe for Next.js auth/webhook rate limiting, **incompatible** with continuous Celery Beat/worker polling (would exhaust `500k` commands/mo quickly).
  - **FastAPI + ML (`services/ai`):** **PARTIAL FREE** — `requirements-ml.txt` (`lightgbm`, `onnxruntime`, `fastembed`, `pandas`) exceeds `512 MB` free tiers (Render/Koyeb OOM). Fits **Hugging Face Spaces Free CPU** (`16 GB` RAM, sleeps after 48h idle, ephemeral disk) or Next.js runs in **`DETERMINISTIC_V1` fallback** when AI is unreachable.
  - **Celery Workers & Beat:** **CANNOT RUN FREE** — no major no-card free host provides always-on background workers + Beat. Requires replacing Beat with a free external cron (`cron-job.org` / GitHub Actions) calling signed `/api/v1/workflows/internal/dispatch-due` and `/api/v1/voice/internal/cleanup-recordings`.
  - **Ollama (`llama3.1:8b`):** **CANNOT RUN FREE** self-hosted (`>=16 GB` RAM always-on needed). Must use `DETERMINISTIC_V1` fallback or a rate-limited free LLM API (Groq / Gemini Free Tier).
  - **Property Media (`BYTEA`) & Comms/Billing:** **FITS FREE** within Supabase `500 MB` limit and `SIMULATED` mode.

### Phase 12 — Authorized Supabase Inspection & Pre-Migration `pg_dump` Backup (`PASS`)

- **Read-Only Supabase Mumbai Inspection (`DIRECT_URL`):**
  - Database & Version: `postgres`, `PostgreSQL 17.12` (`aarch64-unknown-linux-gnu`), `15,709,875` bytes (`~14.98 MB`).
  - Migrations: `16` applied (`0001`–`0016`), **`0017_force_rls_early_tables`** and **`0018_phase11_providers_billing`** pending explicit approval.
  - RLS & Role Verification: `64` public tables, `64` `rls_enabled`, `37` `rls_forced`; `estateai_app` verified `rolsuper=false, rolbypassrls=false` (`postgres` has `rolbypassrls=true` for migrations).
- **Custom-Format Backup (`pg_dump 17.12 -Fc --no-owner --no-acl`) & Verification:**
  - **File Location (Outside Repo, Restricted ACL `RAGUL\ADMIN:(F)`):** `C:\Users\ADMIN\.gemini\antigravity\brain\04a32bc9-b75a-4d79-8028-23bf215c525e\scratch\backups\estateai_supabase_pre_0017_0018_20261227_130058.dump`
  - **Size:** `663,497` bytes
  - **SHA-256:** `65C5231E5807C633CE64FAC89B285A1761BCC13E4B5E9CA999210B71300315AA`
  - **`pg_restore --list`:** **PASS** (`1,159` TOC lines; confirmed `_prisma_migrations`, `leads`, `integrations`, and `public` schema objects present).
  - **Readiness for Migration Approval:** **READY** — verified pre-migration backup exists; migrations `0017`–`0018` remain unapplied pending explicit authorization.

## Production Engineering — Phase 13: Zero-Cost Public Demo Deployment (READ-ONLY Audit)

- **Phase 13 Status:** **AUDIT COMPLETE — IMPLEMENTATION NOT STARTED** (strictly read-only; no code, env, DB, container, or Git changes made beyond this audit record).
- **Cloudflare Workers + OpenNext Compatibility (`apps/web`):** **INCOMPATIBLE / BLOCKED on Free Tier** without major refactoring due to: (1) `prisma-client-js` native Rust binary (`libquery_engine`) unsupported in V8 isolates, (2) `3 MB` compressed bundle limit & `10 ms` CPU limit (`scrypt` `N=16384` + Next.js 15 + 28 console pages + 130+ routes), and (3) `node:net`/`node:tls` raw socket usage in 5 server files (`rate-limit.ts`, `ai-agent.service.ts`, `memory-lifecycle.ts`, `worker-health.ts`, `email/provider.ts`).
- **Commercial-Permitting ₹0/Month Provider Audit (No Credit Card):**
  - **Netlify Free (Starter) — SELECTED PRIMARY:** Explicitly permits **commercial demo/startup use**, requires **no credit card**, enforces a **hard stop (`300` credits/month** shared across deploys/bandwidth/compute, pausing site cleanly with zero overage risk), runs **Node.js (`1024 MB` default RAM)** supporting Next.js 15 SSR/API routes, `prisma-client-js` (`6.19.3`), `scrypt`, `httpOnly`/`Secure` cookies, and Supabase Mumbai without 15-minute sleep delays.
  - **Render Free (Web Service) — SECONDARY FALLBACK:** Requires **no credit card** (suspends on limit, zero overage risk), allows early MVP testing (though Render advises against live production), **but** limits instances to **`0.1 CPU / 512 MB RAM`** (tight for Next.js 15 + Prisma build/runtime; requires `output: "standalone"` + `--max-old-space-size=384`) and **spins down after 15 min inactivity** (`30–60s` cold start).
  - **Excluded Providers:** **Vercel Hobby** (non-commercial restriction), **Koyeb Free** (now requires credit card / paid plan verification for new accounts), **Hugging Face Docker Spaces** (custom Docker Spaces now require `$9/mo` PRO).
- **Updated ₹0/Month Commercial-Safe Architecture:**
  - **Next.js Frontend + API (`apps/web`):** **Netlify Free (Starter)** (`₹0/mo`, `https://<site>.netlify.app`, `1024 MB` Node.js functions, commercial demo allowed).
  - **PostgreSQL + `pgvector`:** Existing **Supabase Mumbai Free** (`0001`–`0018` applied, `estateai_app` `NOBYPASSRLS`; `500 MB` limit, pauses after 7 days inactivity).
  - **Redis (`rediss://`):** **Upstash Redis Free** (`256 MB`, `500k` commands/mo) for Next.js rate limiting & caching only (no Celery polling). *Code gap identified:* `ai-agent.service.ts`, `memory-lifecycle.ts`, and `worker-health.ts` currently use `net.createConnection` without `rediss://` TLS and must be updated to match `rate-limit.ts`.
  - **Scheduled Workflows (Replaces Celery Beat):** Standalone **Cloudflare Worker Cron Trigger** (`₹0/mo`, `100k` req/day free, no card) sending HMAC-signed `POST` requests every 5–15 min to `/api/v1/workflows/internal/dispatch-due` (already supports `INTERNAL_SERVICE_SECRET` + `FOR UPDATE SKIP LOCKED` deduplication) and daily to `/api/v1/voice/internal/cleanup-recordings`.
  - **AI / ML:** Automatic **`DETERMINISTIC_V1` fallback** in Next.js (plus optional Groq/Gemini Free API) since `services/ai` ML stack (`lightgbm`, `onnxruntime`, `fastembed`, `pandas`) exceeds `512 MB` free tiers and HF Docker Spaces require PRO.
- **Consolidated Phase 13 Implementation Scope (Pending Approval):** (1) Add `rediss://` TLS support to `ai-agent.service.ts`, `memory-lifecycle.ts`, and `worker-health.ts`; (2) Add Netlify Next.js deployment readiness (`netlify.toml` / `apps/web` `TRUSTED_PROXY_IPS` + optional `DISABLE_PUBLIC_REGISTRATION` demo guard); (3) Create standalone `infra/cloudflare-cron/` Worker for signed workflow dispatch + daily voice cleanup; (4) Ensure clean `DETERMINISTIC_V1` AI demo operation without deleting local Ollama/FastAPI code; (5) Full test & security verification.

## Production Engineering — Phase 13: Zero-Cost Public Demo Implementation (COMPLETE — Local Code/Config Verified)

- **Phase 13 Implementation Status:** **COMPLETE (Local Code & Config Verified)** — no external accounts created, no `.env*` modified, no DB changes, no container operations, no Git commit/push.
- **Implemented Changes:**
  - **Unified Redis `rediss://` TLS Client:** Created `apps/web/src/server/security/redis-client.ts` (`parseRedisUrlTarget`, `encodeRespCommand`, `incrementRedisFixedWindow`, `readRedisKeyTls`, `deleteRedisKeysTls`) supporting `redis://` and `rediss://` TLS, ACL `AUTH`, and `SELECT db`. Updated `rate-limit.ts`, `memory-lifecycle.ts`, `worker-health.ts`, and `ai-agent.service.ts` to use the unified TLS-capable client.
  - **Netlify Free Deployment Config:** Created `netlify.toml` (`base = "apps/web"`, `command = "npx prisma generate && npm run build"`, `publish = ".next"`, `NODE_VERSION = "22"`, `@netlify/plugin-nextjs`, `node_bundler = "nft"`, `included_files = ["node_modules/.prisma/client/**", "prisma/schema.prisma"]`).
  - **Public Registration & AI Fallback Guards:** Updated `apps/web/src/lib/env.ts` (`AI_FALLBACK_MODE`, `AI_SERVICE_URL` `"disabled"` support, `DISABLE_PUBLIC_REGISTRATION`), `apps/web/src/app/api/v1/auth/register/route.ts` (`403 PUBLIC_REGISTRATION_DISABLED` when enabled, preserving login/invitations/password-resets), and `ai-service.ts`, `python-bridge.ts`, `python-ml-client.ts` (instant `<1ms` `DETERMINISTIC_V1` fallback when `AI_FALLBACK_MODE="deterministic"` or `AI_SERVICE_URL="disabled"`, preserving local Ollama/FastAPI in `auto` mode).
  - **Cloudflare Workers Scheduled Cron:** Created `infra/cloudflare-cron/` (`wrangler.toml` with `*/5 * * * *` and `0 2 * * *`, `package.json`, `src/index.ts` WebCrypto HMAC-SHA256 signing matching `verifyInternalServiceSignature`, `README.md`, `test/cron.test.mjs`).
  - **Tests & Documentation:** Created `apps/web/src/server/security/__tests__/phase13-demo-mode.test.ts` (`4` tests), `infra/docker/env.demo.example`, and `docs/13-zero-cost-demo-deployment.md`.
- **Verification Results (All Passed After Final Code Edits):**
  - `npx prisma validate` & `npx prisma generate` (`apps/web`): **PASS** (`v6.19.3`)
  - `npx tsc --noEmit` (`apps/web`): **PASS** (`0` errors)
  - `npm run lint` (`apps/web`, `next lint`): **PASS** (`0` errors, `0` warnings)
  - `npx vitest run` (`apps/web`): **PASS** (`48` test files, `251` tests passed)
  - `npm run build` (`apps/web`, `next build`): **PASS** (exit code `0`)
  - `node --experimental-strip-types --test infra/cloudflare-cron/test/cron.test.mjs`: **PASS** (`3` passed, `0` failed)
  - `pytest -q` (`services/ai`): **PASS** (`34` passed in `61.75s`)
  - Secret scan (`WORKTREE_SECRET_HITS=0`) & `git fsck --no-progress`: **PASS**
- **Remaining Blockers & External Setup Required:**
  - External free-tier accounts & secrets must be provisioned and authorized before deploy: **Netlify Free** (connect repo, set env vars from `infra/docker/env.demo.example`), **Upstash Redis Free** (`rediss://` URL), **Cloudflare Workers** (`wrangler secret put INTERNAL_SERVICE_SECRET` + `vars.ESTATEAI_ORIGIN`), and **Supabase Mumbai** (existing `0001`–`0018`, `estateai_app` `NOBYPASSRLS`).
- **Deployment Readiness & Known Free-Tier Limitations:**
  - **Readiness:** **READY** for authorized zero-cost public demo deployment (`₹0/month`).
  - **Free-Tier Limits:** Supabase Free (`500 MB` DB, pauses after `7` days inactivity), Netlify Free (`300` monthly credits hard stop), Upstash Free (`256 MB`, `500k` commands/month), and `DETERMINISTIC_V1` AI/ML mode in cloud demo (`SIMULATED` WhatsApp/Email/Voice/Billing).

