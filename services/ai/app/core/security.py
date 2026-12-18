import hashlib
import hmac
import time
from fastapi import Header, HTTPException, Request, status
from app.core.config import get_settings


def verify_hmac_signature(
    *,
    company_id: str,
    body: str,
    timestamp: str,
    signature: str,
    secret: str,
    max_age_seconds: int = 60,
    now_seconds: int | None = None,
) -> bool:
    try:
        ts = int(timestamp)
    except ValueError:
        return False

    current = int(time.time()) if now_seconds is None else now_seconds
    if abs(current - ts) > max_age_seconds:
        return False

    payload = f"{timestamp}.{company_id}.{body}".encode("utf-8")
    expected = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


async def require_internal_service_auth(
    request: Request,
    x_company_id: str = Header(..., alias="X-Company-Id"),
    x_actor_user_id: str = Header(..., alias="X-Actor-User-Id"),
    x_service_timestamp: str = Header(..., alias="X-Service-Timestamp"),
    x_service_signature: str = Header(..., alias="X-Service-Signature"),
) -> dict[str, str]:
    settings = get_settings()
    raw_body = (await request.body()).decode("utf-8")

    is_valid = verify_hmac_signature(
        company_id=x_company_id,
        body=raw_body,
        timestamp=x_service_timestamp,
        signature=x_service_signature,
        secret=settings.internal_service_secret,
    )
    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired internal service signature.",
        )

    return {
        "company_id": x_company_id,
        "actor_user_id": x_actor_user_id,
    }
