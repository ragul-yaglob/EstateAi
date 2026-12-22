from fastapi import FastAPI
from app.api.v1.health import router as health_router
from app.api.v1.email_agent import router as email_agent_router
from app.api.v1.ml import router as ml_router
from app.api.v1.multi_agent import router as multi_agent_router
from app.api.v1.voice_agent import router as voice_agent_router
from app.api.v1.whatsapp_agent import router as whatsapp_agent_router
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
    app.include_router(whatsapp_agent_router)
    app.include_router(email_agent_router)
    app.include_router(voice_agent_router)
    app.include_router(multi_agent_router)
    app.include_router(ml_router)
    return app


app = create_app()
