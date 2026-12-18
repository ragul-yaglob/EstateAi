import httpx
from app.core.config import get_settings


class OllamaClient:
    """Async wrapper around the local/self-hosted Ollama HTTP API."""

    def __init__(self, base_url: str | None = None, default_model: str | None = None):
        settings = get_settings()
        self.base_url = (base_url or settings.ollama_base_url).rstrip("/")
        self.default_model = default_model or settings.ollama_default_model

    async def check_availability(self) -> dict[str, object]:
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                response = await client.get(f"{self.base_url}/api/tags")
                if response.status_code != 200:
                    return {"reachable": True, "status": "degraded"}
                data = response.json()
                models = [m.get("name") for m in data.get("models", [])]
                return {
                    "reachable": True,
                    "status": "ok",
                    "models_count": len(models),
                }
        except httpx.HTTPError as exc:
            return {
                "reachable": False,
                "status": "offline",
                "detail": str(exc),
            }
