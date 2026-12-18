from fastapi import FastAPI
from app.api.v1.health import router as health_router
from app.core.config import get_settings


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="EstateAI Intelligence Service",
        version="0.1.0",
        description="Python FastAPI + LangGraph + Ollama + Celery AI backend.",
        docs_url="/docs" if settings.ai_environment != "production" else None,
        redoc_url=None,
    )
    app.include_router(health_router)
    return app


app = create_app()
