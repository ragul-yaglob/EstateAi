# EstateAI — Real Estate AI Automation SaaS

Enterprise, multi-tenant Real Estate AI Automation platform combining centralized CRM, event-driven workflow automation, WhatsApp/Email/AI Voice channels, and open-source AI/ML intelligence.

## Repository Structure

```text
EstateAi/
├── apps/web/               # Next.js (App Router, TypeScript, Tailwind, Prisma, Enterprise Console)
├── services/ai/            # Python FastAPI + LangGraph + Ollama + Celery AI Service
├── infra/docker/           # Local zero-cost PostgreSQL (pgvector), Redis & Ollama compose stack
├── docs/                   # Stage 1 architecture, ERD, security, RBAC & design system docs
└── .env.example            # Root environment configuration template
```

## Architecture & Design Documentation

- [01. System Architecture](docs/01-architecture.md)
- [02. Database Entity Relationship Design](docs/02-database-erd.md)
- [03. Multi-Tenant Security Design](docs/03-multi-tenant-security.md)
- [04. Authentication & RBAC Design](docs/04-auth-and-rbac.md)
- [05. Enterprise Design System](docs/05-design-system.md)
- [06. Reusable Component Architecture](docs/06-component-architecture.md)
- [07. Backend Architecture](docs/07-backend-architecture.md)
- [08. AI Service Architecture](docs/08-ai-service-architecture.md)
- [09. Environment Configuration](docs/09-environment-config.md)
- [10. Development, Testing & Backup Strategy](docs/10-dev-and-testing-strategy.md)

## Quick Start (Local ₹0 Stack)

1. **Start Infrastructure**:
   ```bash
   cp .env.example .env
   docker compose -f infra/docker/docker-compose.yml up -d
   ```
2. **Run Next.js Web & API (`apps/web`)**:
   ```bash
   cd apps/web
   npm install
   npx prisma migrate deploy
   npm run dev
   ```
3. **Run Python AI Service (`services/ai`)**:
   ```bash
   cd services/ai
   python -m venv .venv
   pip install -r requirements.txt
   uvicorn app.main:app --reload --port 8000
   ```
