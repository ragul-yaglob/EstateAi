# 01. System Architecture

## 1. Purpose & Product Scope
EstateAI is a multi-tenant, event-driven Real Estate AI Automation SaaS platform designed for real estate agencies, property consultants, independent brokers, builders/developers, and property sales teams. It unifies:
- **Centralized Multi-Tenant CRM**: Leads, customers, properties, conversations, appointments, and campaigns.
- **Omnichannel Automation**: WhatsApp Business Platform, Email (SMTP/IMAP/Webhooks), and AI Voice Calls (SIP / Asterisk / Thunaivi).
- **Centralized Event-Driven Automation Engine**: Trigger → Condition → Action orchestration across all communication channels and CRM state transitions.
- **Open-Source AI & ML Layer**: Local/self-hosted LLMs (Ollama), multi-step agent graphs (LangGraph), semantic property search (pgvector + Sentence Transformers), speech-to-text (Whisper), text-to-speech (Piper), and predictive ML (Scikit-learn, XGBoost, PyTorch).

## 2. High-Level Topology

```mermaid
flowchart TB
    subgraph Client["Web Client (Browser)"]
        UI["Next.js App Router UI\n(React + TypeScript + Tailwind + Enterprise Design System)"]
    end

    subgraph Edge["Frontend & Main Backend (Vercel-compatible)"]
        NEXT_API["Next.js API Routes / Server Actions\n(Auth, RBAC, Tenant Validation, CRM CRUD, Webhooks, Outbox)"]
    end

    subgraph Persistent["Persistent Services (Self-Hosted / Containerized / VPS)"]
        PG[("PostgreSQL 16 + pgvector\n(Multi-Tenant Data, RLS, Embeddings, Audit Logs)")]
        REDIS[("Redis 7\n(Task Queue, Rate Limits, Short-Lived Cache)")]
        FASTAPI["Python FastAPI AI Service\n(LangGraph Agents, ML Scoring, RAG Search)"]
        CELERY["Celery Workers & Beat\n(Async Automation, Bulk Campaigns, ML Training, Voice Jobs)"]
        OLLAMA["Ollama Runtime\n(Open-Source LLMs: Llama/Qwen/Mistral)"]
        VOICE["Voice Stack\n(Whisper STT + Piper TTS + Asterisk/Thunaivi SIP)"]
    end

    subgraph External["External Integrations"]
        WA["WhatsApp Business Cloud API"]
        EMAIL["SMTP / IMAP / Email Provider"]
        LEAD_SRC["Web Forms / Meta Lead Ads / CSV"]
        TELECOM["SIP Trunk / Telecom Carrier"]
    end

    UI -->|HTTPS + HttpOnly Session| NEXT_API
    NEXT_API -->|SQL / Prisma + Tenant Context| PG
    NEXT_API -->|Signed Internal HTTP (HMAC)| FASTAPI
    NEXT_API -->|Enqueue Jobs| REDIS
    FASTAPI -->|Ollama HTTP API| OLLAMA
    FASTAPI -->|Vector Queries (Read) / Validated Tool Callbacks| PG
    FASTAPI -->|Validated DB Mutations via Internal API| NEXT_API
    CELERY -->|Broker & Result Backend| REDIS
    CELERY -->|Execute Agents / ML / Jobs| FASTAPI
    CELERY -->|Persist State via Validated Service| PG
    VOICE <-->|RTP / SIP / Audio Streams| TELECOM
    VOICE <-->|Events & Transcripts| FASTAPI
    NEXT_API <-->|Webhooks & Outbound API| WA
    NEXT_API <-->|SMTP / Webhooks| EMAIL
    LEAD_SRC -->|Signed Webhooks / Uploads| NEXT_API
```

## 3. Architectural Principles

1. **Strict Separation of Responsibilities**
   - **Next.js (`apps/web`)** owns user authentication, session management, RBAC enforcement, tenant resolution, CRUD APIs, webhook ingestion, audit logging, and the enterprise web console.
   - **FastAPI (`services/ai`)** owns AI agent orchestration (LangGraph), LLM inference coordination (Ollama), embedding generation (Sentence Transformers), speech pipelines (Whisper/Piper), and ML scoring/training pipelines.
   - **AI Safety Boundary**: The AI service never performs unrestricted database writes. Any mutation requested by an AI agent must go through validated tool endpoints (schema-checked, permission-checked, tenant-scoped, and audit-logged, with human-approval gates for high-risk actions).

2. **Deployment Portability (₹0 Local Dev → Managed/Cloud Production)**
   - **Local Development**: Single `docker-compose.yml` for PostgreSQL (`pgvector/pgvector:pg16`), Redis, and optional Ollama; Next.js and FastAPI run natively or in containers at ₹0 cost.
   - **Production Split**:
     - `apps/web` deploys cleanly to Vercel (stateless serverless/Node runtime) or any Node container host.
     - `services/ai`, `celery`, `postgres`, `redis`, `ollama`, and `asterisk/thunaivi` run on persistent compute (VPS, Railway/Render/Fly/EC2/self-hosted Linux server) because Vercel functions have execution timeouts and cannot host stateful LLM models, Celery workers, or SIP media streams.

3. **Multi-Tenant Isolation by Default**
   - Every tenant-owned table includes a non-null `company_id` foreign key.
   - Application-level repository guards + PostgreSQL Row-Level Security (`app.current_company_id`) enforce defense-in-depth isolation.

4. **Event-Driven Outbox & Idempotency**
   - Domain events (e.g., `lead.created`, `message.received`, `visit.scheduled`) are persisted atomically alongside CRM mutations in an `automation_events` outbox table before dispatching to Redis/Celery, preventing lost triggers or partial state updates.
