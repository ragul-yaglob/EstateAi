# 08. AI Service Architecture (Python FastAPI + LangGraph + Ollama)

## 1. Purpose & Responsibility
`services/ai` is an independent, persistent Python 3.11+ service responsible for AI orchestration, vector embeddings, voice processing, and machine learning inference.

## 2. Service Stack
- **Web API**: FastAPI + Uvicorn + Pydantic v2 (`services/ai/app/`).
- **Agent Orchestration**: LangGraph stateful graphs (`services/ai/app/workflows/`) with explicit checkpoints and tool schemas.
- **LLM Inference**: Ollama (`/api/chat`, `/api/generate`, `/api/embeddings`) running open-source models (e.g., `llama3.1:8b`, `qwen2.5:7b`, `mistral`).
- **Embeddings & RAG**: Sentence Transformers (`all-MiniLM-L6-v2`, 384 dims) stored in PostgreSQL `pgvector`.
- **Voice AI**: Whisper (STT) + Piper (TTS) interfaced with Asterisk / Thunaivi SIP gateway (implemented in Stage 6).
- **ML Pipeline**: Scikit-learn, XGBoost, PyTorch (implemented in Stage 9).
- **Async Workers**: Celery + Redis (`services/ai/app/worker/`).

## 3. Validated Tool-Calling Safety Contract
AI agents **never** receive raw SQL credentials or unrestricted write access to the database:
1. FastAPI receives an authenticated request (HMAC-signed by Next.js) containing `company_id`, `actor_user_id`, and task payload.
2. LangGraph agent executes reasoning via Ollama and emits structured tool intents (e.g., `propose_lead_update`, `search_properties`, `propose_site_visit`).
3. **Read tools** execute strictly parameterized, `company_id`-filtered queries.
4. **Write tools** validate JSON schema via Pydantic, check whether human approval is required (configured per company/action), and call Next.js validated internal tool endpoints—or enqueue an approval item—so all business rules, tenant checks, and `audit_logs` are enforced uniformly.

## 4. Stage 1 Endpoints
- `GET /health` — Process liveness check (no external dependencies).
- `GET /ready` — Readiness probe verifying Redis/Ollama reachability (reports honest degraded status if Ollama/Redis is offline).
- `POST /api/v1/internal/ping` — HMAC-authenticated internal verification endpoint testing Next.js ↔ FastAPI trust boundary.
