# 02. Database Entity Relationship Design

## 1. Design Goals
- **PostgreSQL 16 + pgvector** as the single source of truth.
- **UUIDv7 / CUID / UUID primary keys** (`uuid` generated via `gen_random_uuid()`) to avoid sequential ID enumeration across tenants.
- **Mandatory `company_id`** on all tenant-scoped entities, indexed as the leading column of composite indexes `(company_id, ...)`.
- **Immutable Audit Trail**: `audit_logs` records actor, tenant, action, resource, IP, user-agent, and before/after diffs.
- **Vector Search Ready**: `property_embeddings` and `knowledge_embeddings` use `vector(384)` (matching `all-MiniLM-L6-v2` open-source Sentence Transformers) with HNSW/IVFFlat indexing.

## 2. Entity Relationship Diagram

```mermaid
erDiagram
    COMPANIES ||--o{ USERS : employs
    COMPANIES ||--o{ ROLES : defines
    COMPANIES ||--o{ LEADS : owns
    COMPANIES ||--o{ CUSTOMERS : owns
    COMPANIES ||--o{ PROPERTIES : lists
    COMPANIES ||--o{ CONVERSATIONS : tracks
    COMPANIES ||--o{ WORKFLOWS : configures
    COMPANIES ||--o{ AI_AGENTS : deploys
    COMPANIES ||--o{ APPOINTMENTS : schedules
    COMPANIES ||--o{ CAMPAIGNS : runs
    COMPANIES ||--o{ INTEGRATIONS : connects
    COMPANIES ||--o{ SUBSCRIPTIONS : holds
    COMPANIES ||--o{ AUDIT_LOGS : records

    USERS ||--o{ SESSIONS : holds
    USERS ||--o{ LEADS : assigned_to
    USERS ||--o{ APPOINTMENTS : hosts
    USERS ||--o{ AUDIT_LOGS : performs

    LEADS }o--|| CUSTOMERS : converts_to
    LEADS ||--o{ CONVERSATIONS : participates
    LEADS ||--o{ APPOINTMENTS : books
    LEADS ||--o{ ML_SCORES : evaluated_by
    LEADS ||--o{ PROPERTY_RECOMMENDATIONS : receives

    PROPERTIES ||--o{ PROPERTY_RECOMMENDATIONS : suggested_in
    PROPERTIES ||--o{ APPOINTMENTS : visited_at
    PROPERTIES ||--o{ PROPERTY_EMBEDDINGS : indexed_by

    CONVERSATIONS ||--o{ MESSAGES : contains
    WORKFLOWS ||--o{ WORKFLOW_RUNS : executes
    CAMPAIGNS ||--o{ CAMPAIGN_RECIPIENTS : targets
```

## 3. Core Tables by Stage

### Stage 1 (Implemented Now — Foundation)
| Table | Purpose | Key Columns |
| :--- | :--- | :--- |
| `companies` | Tenant root entity | `id`, `name`, `slug`, `status`, `plan_tier`, `timezone`, `currency`, `settings_json`, `created_at`, `updated_at` |
| `users` | Platform & company users | `id`, `company_id` (nullable only for platform `SUPER_ADMIN`), `email` (unique), `password_hash`, `full_name`, `role`, `status`, `last_login_at`, `created_at`, `updated_at` |
| `sessions` | Server-validated auth sessions | `id`, `user_id`, `company_id`, `token_hash`, `expires_at`, `revoked_at`, `ip_address`, `user_agent`, `created_at` |
| `audit_logs` | Tamper-evident security & mutation log | `id`, `company_id`, `actor_user_id`, `action`, `resource_type`, `resource_id`, `metadata_json`, `ip_address`, `created_at` |
| `automation_events` | Central outbox for event-driven automation | `id`, `company_id`, `event_type`, `aggregate_type`, `aggregate_id`, `payload_json`, `status`, `attempts`, `processed_at`, `created_at` |

### Stages 2–11 (Schema Roadmap — Created Incrementally Per Stage)
- **Stage 3 (CRM)**: `leads`, `customers`, `lead_activities`, `properties`, `property_embeddings` (`vector(384)`), `lead_property_interests`.
- **Stage 4–6 (Channels)**: `conversations`, `messages` (channel: `WHATSAPP` | `EMAIL` | `VOICE` | `WEB`), `whatsapp_templates`, `email_templates`, `voice_call_logs`, `consent_records` (opt-in/opt-out compliance).
- **Stage 7 (Workflows)**: `workflows`, `workflow_versions`, `workflow_runs`, `workflow_step_logs`.
- **Stage 8 (AI Agents)**: `ai_agents`, `agent_sessions`, `agent_tool_approvals` (human-in-the-loop gate).
- **Stage 9 (ML/DL)**: `ml_scores`, `property_recommendations`, `ml_model_registry`.
- **Stage 10 (Appointments & Campaigns)**: `appointments`, `campaigns`, `campaign_recipients`.
- **Stage 11 (Billing & Integrations)**: `integrations` (encrypted credentials), `subscriptions`, `invoices`.

## 4. Multi-Tenant Indexing & RLS Strategy
- Every tenant table enforces `FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE`.
- Composite indexes start with `company_id`: e.g., `CREATE INDEX idx_leads_company_status ON leads (company_id, status, created_at DESC);`.
- PostgreSQL Row-Level Security (RLS) policies read `current_setting('app.current_company_id', true)` within a transaction wrapper so even a coding bug in a raw SQL query cannot leak cross-tenant rows.
