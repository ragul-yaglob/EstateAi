import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_production_rejects_dev_only_internal_service_secret() -> None:
    with pytest.raises(ValidationError, match="INTERNAL_SERVICE_SECRET"):
        Settings(
            ai_environment="production",
            internal_service_secret="dev_only_replace_with_64_char_random_hex_secret_for_hmac_002",
        )


def test_production_accepts_strong_internal_service_secret() -> None:
    cfg = Settings(
        ai_environment="production",
        internal_service_secret="prod_secret_0000000000000000000000000000000000000000000000000001",
    )
    assert cfg.ai_environment == "production"
