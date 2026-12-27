from functools import lru_cache
from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=("../../.env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ai_environment: str = Field(default="development")
    ai_service_host: str = Field(default="0.0.0.0")
    ai_service_port: int = Field(default=8000)

    internal_service_secret: str = Field(
        default="dev_only_replace_with_64_char_random_hex_secret_for_hmac_002"
    )
    redis_url: str = Field(default="redis://localhost:6380/0")
    celery_broker_url: str = Field(default="redis://localhost:6380/1")
    celery_result_backend: str = Field(default="redis://localhost:6380/2")

    ollama_base_url: str = Field(default="http://localhost:11434")
    ollama_default_model: str = Field(default="llama3.1:8b")
    embedding_model_name: str = Field(
        default="sentence-transformers/all-MiniLM-L6-v2"
    )
    ml_artifact_dir: str = Field(default="./artifacts/models")
    ml_embedding_cache_dir: str = Field(default="./artifacts/onnx_cache")
    ml_embedding_model_name: str = Field(default="BAAI/bge-small-en-v1.5")
    ml_embedding_version_tag: str = Field(default="2026.12.1-onnx-q")
    ml_training_timeout_seconds: float = Field(default=60.0)
    ml_max_training_rows: int = Field(default=5000)
    ml_max_embedding_batch: int = Field(default=50)
    ml_max_request_bytes: int = Field(default=4 * 1024 * 1024)
    web_app_url: str = Field(default="http://127.0.0.1:3000")
    workflow_dispatch_timeout_seconds: float = Field(default=10.0)

    @model_validator(mode="after")
    def validate_production_secrets(self) -> "Settings":
        if self.ai_environment.strip().lower() == "production":
            secret = self.internal_service_secret.strip()
            if not secret or len(secret) < 32 or secret.startswith("dev_only_"):
                raise ValueError(
                    "Development fallback or short INTERNAL_SERVICE_SECRET is forbidden in production."
                )
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
