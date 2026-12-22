import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
import lightgbm as lgb
import numpy as np
from app.ml.artifact_store import ArtifactSecurityError, verify_and_read_artifact_bytes
from app.ml.schemas import (
    FEATURE_SCHEMA_VERSION,
    MlAttributionItem,
    MlFeatureSample,
    MlLeadPredictionResult,
    MlPredictRequest,
    MlPredictResponse,
)
from app.ml.trainer import (
    get_tier1_feature_names,
    get_tier2_feature_names,
    vectorize_tier1_samples,
    vectorize_tier2_samples,
)


def _sigmoid_scalar(z: float) -> float:
    zc = max(-35.0, min(35.0, z))
    return float(1.0 / (1.0 + np.exp(-zc)))


def _top_attributions(
    feature_names: list[str],
    contributions: np.ndarray,
    limit: int = 5,
) -> list[MlAttributionItem]:
    pairs = []
    for name, val in zip(feature_names, contributions.tolist()):
        v = round(float(val), 5)
        if abs(v) < 1e-6:
            continue
        direction = (
            "INCREASES_PROBABILITY"
            if v > 0
            else "DECREASES_PROBABILITY"
            if v < 0
            else "NEUTRAL"
        )
        pairs.append((abs(v), MlAttributionItem(feature=name, contribution=v, direction=direction)))
    pairs.sort(key=lambda item: item[0], reverse=True)
    return [item[1] for item in pairs[:limit]]


def _build_fallback_response(
    req: MlPredictRequest,
    *,
    reason: str,
    started: float,
) -> MlPredictResponse:
    now = datetime.now(timezone.utc)
    results = [
        MlLeadPredictionResult(
            lead_id=item.lead_id,
            conversion_probability=None,
            confidence=None,
            confidence_low=None,
            confidence_high=None,
            model_version_id=req.model_version_id,
            feature_schema_version=req.feature_schema_version,
            prediction_timestamp=now,
            prediction_status="FALLBACK_DETERMINISTIC",
            fallback_reason=reason,
            attribution=[],
        )
        for item in req.items
    ]
    return MlPredictResponse(
        company_id=req.company_id,
        verified_artifact=False,
        fallback_used=True,
        fallback_reason=reason,
        latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
        predictions=results,
    )


def predict_lead_conversions(
    req: MlPredictRequest,
    *,
    artifact_root: Path | str | None = None,
) -> MlPredictResponse:
    started = time.perf_counter()
    if not req.artifact_key or not req.expected_sha256 or not req.model_family:
        return _build_fallback_response(
            req,
            reason="NO_ACTIVE_VERIFIED_MODEL",
            started=started,
        )

    try:
        verified, parsed = verify_and_read_artifact_bytes(
            company_id=req.company_id,
            model_family=req.model_family,
            artifact_key=req.artifact_key,
            expected_sha256=req.expected_sha256,
            root_override=artifact_root,
        )
    except ArtifactSecurityError as sec_err:
        return _build_fallback_response(
            req,
            reason=sec_err.code,
            started=started,
        )
    except Exception:
        return _build_fallback_response(
            req,
            reason="ARTIFACT_VERIFICATION_FAILED",
            started=started,
        )

    samples = [
        MlFeatureSample(
            company_id=req.company_id,
            lead_id=item.lead_id,
            cutoff_at=item.cutoff_at,
            feature_schema_version=req.feature_schema_version,
            features=item.features,
        )
        for item in req.items
    ]
    now = datetime.now(timezone.utc)
    holdout_ece = float(req.schema_metadata.get("holdout_ece") or 0.08)
    half_band = max(0.04, min(0.25, holdout_ece * 1.5))

    try:
        results: list[MlLeadPredictionResult] = []
        if req.model_family == "SKLEARN_LINEAR_JSON_V1":
            feat_names = list(parsed.get("feature_names") or get_tier1_feature_names())
            x = vectorize_tier1_samples(samples)
            means = np.asarray(parsed["means"], dtype=np.float64)
            raw_scales = np.asarray(parsed["scales"], dtype=np.float64)
            scales = np.where(raw_scales == 0.0, 1.0, raw_scales)
            coefs = np.asarray(parsed["coefficients"], dtype=np.float64)
            intercept = float(parsed["intercept"])

            scaled = (x - means) / scales
            contribs = scaled * coefs
            logits = np.sum(contribs, axis=1) + intercept

            for idx, item in enumerate(req.items):
                prob = round(_sigmoid_scalar(float(logits[idx])), 6)
                conf = round(max(0.0, min(1.0, 1.0 - half_band)), 4)
                results.append(
                    MlLeadPredictionResult(
                        lead_id=item.lead_id,
                        conversion_probability=prob,
                        confidence=conf,
                        confidence_low=round(max(0.0, prob - half_band), 6),
                        confidence_high=round(min(1.0, prob + half_band), 6),
                        model_version_id=req.model_version_id,
                        feature_schema_version=FEATURE_SCHEMA_VERSION,
                        prediction_timestamp=now,
                        prediction_status="ML_PREDICTED",
                        attribution=_top_attributions(feat_names, contribs[idx]),
                    )
                )
        else:
            booster = lgb.Booster(model_str=verified.raw_bytes.decode("utf-8"))
            feat_names = list(req.schema_metadata.get("feature_names") or get_tier2_feature_names())
            x = vectorize_tier2_samples(samples)
            margins = np.asarray(booster.predict(x, raw_score=True), dtype=np.float64)
            raw_contribs = np.asarray(booster.predict(x, pred_contrib=True), dtype=np.float64)
            platt_coef = float(req.schema_metadata.get("platt_coef", 1.0))
            platt_intercept = float(req.schema_metadata.get("platt_intercept", 0.0))

            for idx, item in enumerate(req.items):
                prob = round(_sigmoid_scalar(platt_coef * float(margins[idx]) + platt_intercept), 6)
                conf = round(max(0.0, min(1.0, 1.0 - half_band)), 4)
                feature_contribs = raw_contribs[idx, : len(feat_names)] * platt_coef
                results.append(
                    MlLeadPredictionResult(
                        lead_id=item.lead_id,
                        conversion_probability=prob,
                        confidence=conf,
                        confidence_low=round(max(0.0, prob - half_band), 6),
                        confidence_high=round(min(1.0, prob + half_band), 6),
                        model_version_id=req.model_version_id,
                        feature_schema_version=FEATURE_SCHEMA_VERSION,
                        prediction_timestamp=now,
                        prediction_status="ML_PREDICTED",
                        attribution=_top_attributions(feat_names, feature_contribs),
                    )
                )

        return MlPredictResponse(
            company_id=req.company_id,
            verified_artifact=True,
            fallback_used=False,
            latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
            predictions=results,
        )
    except Exception:
        return _build_fallback_response(
            req,
            reason="ARTIFACT_INFERENCE_ERROR",
            started=started,
        )
