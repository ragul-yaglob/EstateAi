import asyncio
import json
import os
from typing import Any
import lightgbm
import numpy
import onnxruntime
import pandas
import redis.asyncio as aioredis
import scipy
import sklearn
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from app.core.config import get_settings
from app.core.security import require_internal_service_auth
from app.ml.artifact_store import (
    ArtifactSecurityError,
    resolve_artifact_root,
    verify_and_read_artifact_bytes,
)
from app.ml.embeddings import (
    generate_onnx_embeddings,
    get_embedding_runtime_status,
)
from app.ml.predictor import predict_lead_conversions
from app.ml.schemas import (
    MlEmbedRequest,
    MlEmbedResponse,
    MlEvaluateRequest,
    MlMetadataResponse,
    MlModelFamily,
    MlPredictRequest,
    MlPredictResponse,
    MlTrainRequest,
    MlTrainResponse,
    MlValidationSummary,
    MlVerifyArtifactRequest,
    MlVerifyArtifactResponse,
)
from app.ml.trainer import evaluate_registered_artifact
from app.worker.ml_tasks import ALL_ML_QUEUES, ml_heartbeat_key, run_ml_train_job

router = APIRouter(prefix="/api/v1/ml", tags=["ml"])


class MlMetadataRequest(BaseModel):
    company_id: str = Field(..., min_length=32, max_length=64)
    actor_user_id: str = Field(..., min_length=1, max_length=64)
    model_family: MlModelFamily
    artifact_key: str = Field(..., min_length=3, max_length=255)
    expected_sha256: str = Field(..., pattern=r"^[a-f0-9]{64}$")


async def _enforce_request_size(request: Request) -> None:
    limit = get_settings().ml_max_request_bytes
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > limit:
                raise HTTPException(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail="Request payload exceeds ML service size limit.",
                )
        except ValueError:
            pass
    raw = await request.body()
    if len(raw) > limit:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Request payload exceeds ML service size limit.",
        )


def _assert_tenant(payload_company_id: str, payload_actor_user_id: str, auth: dict[str, str]) -> None:
    if payload_company_id != auth["company_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant mismatch between signed header and request payload.",
        )
    if payload_actor_user_id != auth["actor_user_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Actor mismatch between signed header and request payload.",
        )


@router.get("/health")
async def ml_health(
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> dict[str, Any]:
    settings = get_settings()
    resolve_artifact_root()
    emb_status = get_embedding_runtime_status()

    queues_status: dict[str, Any] = {}
    workflow_worker_status: dict[str, Any] = {"status": "OFFLINE"}
    redis_reachable = False
    try:
        r = aioredis.from_url(settings.redis_url, socket_connect_timeout=1.5)
        await r.ping()
        redis_reachable = True
        wf_raw = await r.get("estateai:workflow_worker:heartbeat")
        if wf_raw:
            workflow_worker_status = json.loads(wf_raw)
        for q_name in ALL_ML_QUEUES:
            raw = await r.get(ml_heartbeat_key(q_name))
            queues_status[q_name] = json.loads(raw) if raw else {"status": "OFFLINE", "queue": q_name}
        await r.aclose()
    except Exception as exc:
        for q_name in ALL_ML_QUEUES:
            queues_status[q_name] = {"status": "REDIS_UNAVAILABLE", "queue": q_name, "detail": type(exc).__name__}

    return {
        "ok": True,
        "company_id": auth["company_id"],
        "cpu_threads": {
            "OMP_NUM_THREADS": os.environ.get("OMP_NUM_THREADS", "1"),
            "OPENBLAS_NUM_THREADS": os.environ.get("OPENBLAS_NUM_THREADS", "1"),
            "MKL_NUM_THREADS": os.environ.get("MKL_NUM_THREADS", "1"),
        },
        "packages": {
            "scikit_learn": sklearn.__version__,
            "lightgbm": lightgbm.__version__,
            "onnxruntime": onnxruntime.__version__,
            "numpy": numpy.__version__,
            "scipy": scipy.__version__,
            "pandas": pandas.__version__,
        },
        "embeddings": emb_status,
        "redis_reachable": redis_reachable,
        "workflow_worker": workflow_worker_status,
        "ml_queues": queues_status,
    }


@router.post("/train", response_model=MlTrainResponse)
async def train_model_endpoint(
    request: Request,
    payload: MlTrainRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> MlTrainResponse:
    await _enforce_request_size(request)
    _assert_tenant(payload.company_id, payload.actor_user_id, auth)

    outcome = await asyncio.to_thread(run_ml_train_job, payload.model_dump(mode="json"))
    if not outcome.get("ok"):
        if outcome.get("locked"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="ML training job already running for this tenant.",
            )
        if outcome.get("timed_out"):
            raise HTTPException(
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                detail="ML training process exceeded configured timeout and was terminated safely.",
            )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"ML training worker error: {outcome.get('error', 'UNKNOWN')}",
        )
    return MlTrainResponse.model_validate(outcome["result"])


@router.post("/evaluate", response_model=MlValidationSummary)
async def evaluate_model_endpoint(
    request: Request,
    payload: MlEvaluateRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> MlValidationSummary:
    await _enforce_request_size(request)
    _assert_tenant(payload.company_id, payload.actor_user_id, auth)
    try:
        return await asyncio.to_thread(evaluate_registered_artifact, payload)
    except ArtifactSecurityError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=exc.safe_message) from exc


@router.post("/verify-artifact", response_model=MlVerifyArtifactResponse)
async def verify_artifact_endpoint(
    request: Request,
    payload: MlVerifyArtifactRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> MlVerifyArtifactResponse:
    await _enforce_request_size(request)
    _assert_tenant(payload.company_id, payload.actor_user_id, auth)
    try:
        verified, _ = await asyncio.to_thread(
            verify_and_read_artifact_bytes,
            company_id=payload.company_id,
            model_family=payload.model_family,
            artifact_key=payload.artifact_key,
            expected_sha256=payload.expected_sha256,
        )
        return MlVerifyArtifactResponse(
            verified=True,
            model_family=payload.model_family,
            artifact_key=verified.artifact_key,
            actual_sha256=verified.sha256,
            size_bytes=verified.size_bytes,
        )
    except ArtifactSecurityError as exc:
        return MlVerifyArtifactResponse(
            verified=False,
            model_family=payload.model_family,
            artifact_key=payload.artifact_key,
            failure_reason=exc.safe_message,
        )


@router.post("/models/metadata", response_model=MlMetadataResponse)
async def get_artifact_metadata_endpoint(
    request: Request,
    payload: MlMetadataRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> MlMetadataResponse:
    await _enforce_request_size(request)
    _assert_tenant(payload.company_id, payload.actor_user_id, auth)
    try:
        verified, parsed = await asyncio.to_thread(
            verify_and_read_artifact_bytes,
            company_id=payload.company_id,
            model_family=payload.model_family,
            artifact_key=payload.artifact_key,
            expected_sha256=payload.expected_sha256,
        )
        safe_meta = (
            {
                "format": parsed.get("format"),
                "feature_schema_version": parsed.get("feature_schema_version"),
                "feature_count": len(parsed.get("feature_names") or []),
            }
            if payload.model_family == "SKLEARN_LINEAR_JSON_V1"
            else parsed
        )
        return MlMetadataResponse(
            verified=True,
            company_id=payload.company_id,
            model_family=payload.model_family,
            artifact_key=verified.artifact_key,
            size_bytes=verified.size_bytes,
            metadata=safe_meta,
        )
    except ArtifactSecurityError as exc:
        return MlMetadataResponse(
            verified=False,
            company_id=payload.company_id,
            model_family=payload.model_family,
            artifact_key=payload.artifact_key,
            failure_reason=exc.safe_message,
        )


@router.post("/predict", response_model=MlPredictResponse)
async def predict_endpoint(
    request: Request,
    payload: MlPredictRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> MlPredictResponse:
    await _enforce_request_size(request)
    _assert_tenant(payload.company_id, payload.actor_user_id, auth)
    return await asyncio.to_thread(predict_lead_conversions, payload)


@router.post("/embeddings", response_model=MlEmbedResponse)
async def embeddings_endpoint(
    request: Request,
    payload: MlEmbedRequest,
    auth: dict[str, str] = Depends(require_internal_service_auth),
) -> MlEmbedResponse:
    await _enforce_request_size(request)
    _assert_tenant(payload.company_id, payload.actor_user_id, auth)
    return await asyncio.to_thread(generate_onnx_embeddings, payload)
