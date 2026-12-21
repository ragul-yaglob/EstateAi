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

    async def list_models(self) -> list[str]:
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                response = await client.get(f"{self.base_url}/api/tags")
                if response.status_code != 200:
                    return []
                data = response.json()
                return [str(m.get("name")) for m in data.get("models", []) if m.get("name")]
        except httpx.HTTPError:
            return []

    async def generate_json_text(
        self,
        *,
        prompt: str,
        model: str | None = None,
        timeout_seconds: float = 6.0,
        max_tokens: int = 450,
    ) -> str | None:
        """Executes a bounded JSON-mode completion against local Ollama."""
        try:
            async with httpx.AsyncClient(timeout=timeout_seconds) as client:
                response = await client.post(
                    f"{self.base_url.rstrip('/')}/api/generate",
                    json={
                        "model": model or self.default_model,
                        "prompt": prompt,
                        "format": "json",
                        "stream": False,
                        "options": {
                            "temperature": 0.2,
                            "num_predict": max_tokens,
                            "num_ctx": 2048,
                        },
                    },
                )
                if response.status_code != 200:
                    return None
                return (response.json().get("response") or "").strip() or None
        except httpx.HTTPError:
            return None
