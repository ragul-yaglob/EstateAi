import json
import os
import time
import uuid
from pathlib import Path
from typing import Any
import lightgbm as lgb
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from app.ml.artifact_store import (
    atomic_write_artifact,
    verify_and_read_artifact_bytes,
)
from app.ml.schemas import (
    CATEGORICAL_VOCAB,
    FEATURE_SCHEMA_VERSION,
    MlEvaluateRequest,
    MlFeatureSample,
    MlModelFamily,
    MlSplitCounts,
    MlTrainRequest,
    MlTrainResponse,
    MlValidationSummary,
    TIER1_APPROVED_FEATURES,
    TIER2_EXTRA_NUMERIC_AND_BOOL_FEATURES,
)
from app.ml.validation import (
    TIER0_MIN_CLASS,
    TIER0_MIN_SAMPLES,
    TIER2_MIN_CLASS,
    TIER2_MIN_SAMPLES,
    SPLIT_MIN_CAL_CLASS,
    SPLIT_MIN_HOLDOUT_CLASS,
    SPLIT_MIN_TRAIN_CLASS,
    chronological_three_way_split,
    evaluate_holdout_predictions,
    summarize_binary_counts,
)

# Enforce strict CPU thread bounds on Windows & Linux workers
for _env_key in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_env_key, "1")


def _sigmoid(z: np.ndarray) -> np.ndarray:
    z_clipped = np.clip(z, -35.0, 35.0)
    return 1.0 / (1.0 + np.exp(-z_clipped))


def get_tier1_feature_names() -> list[str]:
    return list(TIER1_APPROVED_FEATURES)


def get_tier2_feature_names() -> list[str]:
    names = list(TIER1_APPROVED_FEATURES) + list(TIER2_EXTRA_NUMERIC_AND_BOOL_FEATURES)
    names.append("days_since_last_inbound_missing")
    for cat_key, vocab in CATEGORICAL_VOCAB.items():
        for val in vocab:
            names.append(f"{cat_key}__{val}")
    return names


def vectorize_tier1_samples(samples: list[MlFeatureSample]) -> np.ndarray:
    cols = get_tier1_feature_names()
    rows: list[list[float]] = []
    for s in samples:
        f = s.features
        rows.append([float(f.get(k) or 0.0) for k in cols])
    return np.asarray(rows, dtype=np.float64)


def vectorize_tier2_samples(samples: list[MlFeatureSample]) -> np.ndarray:
    rows: list[list[float]] = []
    for s in samples:
        f = s.features
        row: list[float] = [float(f.get(k) or 0.0) for k in TIER1_APPROVED_FEATURES]
        for k in TIER2_EXTRA_NUMERIC_AND_BOOL_FEATURES:
            raw = f.get(k)
            if k == "days_since_last_inbound":
                row.append(-1.0 if raw is None else float(raw))
            elif isinstance(raw, bool):
                row.append(1.0 if raw else 0.0)
            else:
                row.append(float(raw or 0.0))
        row.append(1.0 if f.get("days_since_last_inbound") is None else 0.0)
        for cat_key, vocab in CATEGORICAL_VOCAB.items():
            raw_cat = str(f.get(cat_key) or "").upper()
            for val in vocab:
                row.append(1.0 if raw_cat == val else 0.0)
        rows.append(row)
    return np.asarray(rows, dtype=np.float64)


def train_candidate_model(
    req: MlTrainRequest,
    *,
    artifact_root: Path | str | None = None,
) -> MlTrainResponse:
    started = time.perf_counter()
    samples = sorted(req.samples, key=lambda s: (s.cutoff_at.timestamp(), s.lead_id))
    total_counts = summarize_binary_counts(bool(s.label_converted) for s in samples)

    # Tier 0: Insufficient data
    if (
        total_counts.total < TIER0_MIN_SAMPLES
        or total_counts.positive < TIER0_MIN_CLASS
        or total_counts.negative < TIER0_MIN_CLASS
    ):
        elapsed = round((time.perf_counter() - started) * 1000.0, 2)
        summary = MlValidationSummary(
            tier="TIER_0",
            outcome="INSUFFICIENT_DATA",
            eligible_for_promotion=False,
            total_samples=total_counts,
            active_model_brier_score=req.active_model_brier,
            n_bootstrap=req.n_bootstrap,
            rejection_reasons=[
                "Tier 0 insufficient data: requires >=120 resolved leads with >=30 positive and >=30 negative outcomes."
            ],
        )
        return MlTrainResponse(
            company_id=req.company_id,
            model_name=req.model_name,
            model_family=None,
            outcome="INSUFFICIENT_DATA",
            eligible_for_promotion=False,
            feature_schema_version=req.feature_schema_version,
            validation=summary,
            training_time_ms=elapsed,
            fallback_used=True,
            fallback_reason="INSUFFICIENT_DATA_TIER_0",
        )

    is_tier2 = (
        total_counts.total >= TIER2_MIN_SAMPLES
        and total_counts.positive >= TIER2_MIN_CLASS
        and total_counts.negative >= TIER2_MIN_CLASS
    )

    train_s, cal_s, holdout_s = chronological_three_way_split(samples)
    train_counts = summarize_binary_counts(bool(s.label_converted) for s in train_s)
    cal_counts = summarize_binary_counts(bool(s.label_converted) for s in cal_s)
    holdout_counts = summarize_binary_counts(bool(s.label_converted) for s in holdout_s)

    # Tier 2 requires explicit per-split minimums
    if is_tier2 and (
        train_counts.positive < SPLIT_MIN_TRAIN_CLASS
        or train_counts.negative < SPLIT_MIN_TRAIN_CLASS
        or cal_counts.positive < SPLIT_MIN_CAL_CLASS
        or cal_counts.negative < SPLIT_MIN_CAL_CLASS
        or holdout_counts.positive < SPLIT_MIN_HOLDOUT_CLASS
        or holdout_counts.negative < SPLIT_MIN_HOLDOUT_CLASS
    ):
        elapsed = round((time.perf_counter() - started) * 1000.0, 2)
        summary = MlValidationSummary(
            tier="TIER_2",
            outcome="REJECTED_INSUFFICIENT_EVIDENCE",
            eligible_for_promotion=False,
            total_samples=total_counts,
            train_split=train_counts,
            calibration_split=cal_counts,
            holdout_split=holdout_counts,
            active_model_brier_score=req.active_model_brier,
            n_bootstrap=req.n_bootstrap,
            rejection_reasons=[
                "Chronological split missing required per-class minimums (train>=35/35, cal>=8/8, holdout>=17/17)."
            ],
        )
        return MlTrainResponse(
            company_id=req.company_id,
            model_name=req.model_name,
            model_family=None,
            outcome="REJECTED_INSUFFICIENT_EVIDENCE",
            eligible_for_promotion=False,
            feature_schema_version=req.feature_schema_version,
            validation=summary,
            training_time_ms=elapsed,
            fallback_used=True,
            fallback_reason="SPLIT_CLASS_COUNTS_INSUFFICIENT",
        )

    # Tier 1: Preliminary LogisticRegression (L2, <=12 features, never promoted)
    if not is_tier2:
        if train_counts.positive == 0 or train_counts.negative == 0:
            elapsed = round((time.perf_counter() - started) * 1000.0, 2)
            summary = MlValidationSummary(
                tier="TIER_1",
                outcome="REJECTED_INSUFFICIENT_EVIDENCE",
                eligible_for_promotion=False,
                total_samples=total_counts,
                train_split=train_counts,
                calibration_split=cal_counts,
                holdout_split=holdout_counts,
                n_bootstrap=req.n_bootstrap,
                rejection_reasons=["Chronological training window lacks both positive and negative outcomes."],
            )
            return MlTrainResponse(
                company_id=req.company_id,
                model_name=req.model_name,
                model_family="SKLEARN_LINEAR_JSON_V1",
                outcome="REJECTED_INSUFFICIENT_EVIDENCE",
                eligible_for_promotion=False,
                feature_schema_version=req.feature_schema_version,
                validation=summary,
                training_time_ms=elapsed,
                fallback_used=True,
                fallback_reason="TRAIN_SINGLE_CLASS",
            )

        feat_names = get_tier1_feature_names()
        x_train = vectorize_tier1_samples(train_s)
        y_train = np.asarray([1 if s.label_converted else 0 for s in train_s], dtype=np.int32)
        scaler = StandardScaler()
        x_train_scaled = scaler.fit_transform(x_train)
        scales = np.where(scaler.scale_ == 0.0, 1.0, scaler.scale_)

        clf = LogisticRegression(
            max_iter=500,
            solver="lbfgs",
            random_state=42,
        )
        clf.fit(x_train_scaled, y_train)

        x_hold = vectorize_tier1_samples(holdout_s)
        y_hold = np.asarray([1 if s.label_converted else 0 for s in holdout_s], dtype=np.int32)
        x_hold_scaled = (x_hold - scaler.mean_) / scales
        y_prob_hold = clf.predict_proba(x_hold_scaled)[:, 1]
        det_hold = (
            np.asarray([float(s.deterministic_prob) for s in holdout_s], dtype=np.float64)
            if all(s.deterministic_prob is not None for s in holdout_s)
            else None
        )

        validation = evaluate_holdout_predictions(
            y_true=y_hold,
            y_prob=y_prob_hold,
            total_counts=total_counts,
            train_counts=train_counts,
            cal_counts=cal_counts,
            holdout_counts=holdout_counts,
            tier="TIER_1",
            deterministic_probs=det_hold,
            active_model_brier=req.active_model_brier,
            n_bootstrap=req.n_bootstrap,
        )

        artifact_payload = json.dumps(
            {
                "format": "SKLEARN_LINEAR_JSON_V1",
                "feature_schema_version": FEATURE_SCHEMA_VERSION,
                "feature_names": feat_names,
                "means": [round(float(v), 8) for v in scaler.mean_.tolist()],
                "scales": [round(float(v), 8) for v in scales.tolist()],
                "coefficients": [round(float(v), 8) for v in clf.coef_[0].tolist()],
                "intercept": round(float(clf.intercept_[0]), 8),
            },
            separators=(",", ":"),
        ).encode("utf-8")

        stored = atomic_write_artifact(
            company_id=req.company_id,
            filename=f"{req.model_name}_tier1_{uuid.uuid4().hex[:10]}.json",
            payload_bytes=artifact_payload,
            root_override=artifact_root,
        )
        elapsed = round((time.perf_counter() - started) * 1000.0, 2)
        return MlTrainResponse(
            company_id=req.company_id,
            model_name=req.model_name,
            model_family="SKLEARN_LINEAR_JSON_V1",
            outcome="PRELIMINARY_CANDIDATE",
            eligible_for_promotion=False,
            feature_schema_version=req.feature_schema_version,
            artifact_key=stored.artifact_key,
            artifact_sha256=stored.sha256,
            artifact_size_bytes=stored.size_bytes,
            schema_metadata={
                "feature_names": feat_names,
                "tier": "TIER_1",
                "holdout_ece": validation.ece,
            },
            validation=validation,
            training_time_ms=elapsed,
        )

    # Tier 2: LightGBM Candidate (max_depth=4, num_leaves=15, min_child_samples=20)
    feat_names = get_tier2_feature_names()
    x_train = vectorize_tier2_samples(train_s)
    y_train = np.asarray([1 if s.label_converted else 0 for s in train_s], dtype=np.int32)

    gbm = lgb.LGBMClassifier(
        objective="binary",
        max_depth=4,
        num_leaves=15,
        min_child_samples=20,
        n_estimators=80,
        learning_rate=0.05,
        subsample=0.9,
        colsample_bytree=0.9,
        n_jobs=1,
        num_threads=1,
        random_state=42,
        verbose=-1,
    )
    gbm.fit(x_train, y_train)

    # Fit Platt calibrator strictly on middle 15% chronological calibration slice
    x_cal = vectorize_tier2_samples(cal_s)
    y_cal = np.asarray([1 if s.label_converted else 0 for s in cal_s], dtype=np.int32)
    cal_margins = np.asarray(gbm.booster_.predict(x_cal, raw_score=True), dtype=np.float64).reshape(-1, 1)
    platt = LogisticRegression(solver="lbfgs", random_state=42)
    platt.fit(cal_margins, y_cal)
    platt_coef = float(platt.coef_[0][0])
    platt_intercept = float(platt.intercept_[0])

    # Evaluate calibrated probabilities on unseen newest 20% holdout
    x_hold = vectorize_tier2_samples(holdout_s)
    y_hold = np.asarray([1 if s.label_converted else 0 for s in holdout_s], dtype=np.int32)
    hold_margins = np.asarray(gbm.booster_.predict(x_hold, raw_score=True), dtype=np.float64)
    y_prob_hold = _sigmoid(platt_coef * hold_margins + platt_intercept)
    det_hold = (
        np.asarray([float(s.deterministic_prob) for s in holdout_s], dtype=np.float64)
        if all(s.deterministic_prob is not None for s in holdout_s)
        else None
    )

    validation = evaluate_holdout_predictions(
        y_true=y_hold,
        y_prob=y_prob_hold,
        total_counts=total_counts,
        train_counts=train_counts,
        cal_counts=cal_counts,
        holdout_counts=holdout_counts,
        tier="TIER_2",
        deterministic_probs=det_hold,
        active_model_brier=req.active_model_brier,
        n_bootstrap=req.n_bootstrap,
    )

    native_model_text = gbm.booster_.model_to_string().encode("utf-8")
    stored = atomic_write_artifact(
        company_id=req.company_id,
        filename=f"{req.model_name}_tier2_{uuid.uuid4().hex[:10]}.txt",
        payload_bytes=native_model_text,
        root_override=artifact_root,
    )
    elapsed = round((time.perf_counter() - started) * 1000.0, 2)
    return MlTrainResponse(
        company_id=req.company_id,
        model_name=req.model_name,
        model_family="LIGHTGBM_TEXT_V1",
        outcome=validation.outcome,
        eligible_for_promotion=validation.eligible_for_promotion,
        feature_schema_version=req.feature_schema_version,
        artifact_key=stored.artifact_key,
        artifact_sha256=stored.sha256,
        artifact_size_bytes=stored.size_bytes,
        schema_metadata={
            "feature_names": feat_names,
            "tier": "TIER_2",
            "platt_coef": round(platt_coef, 8),
            "platt_intercept": round(platt_intercept, 8),
            "holdout_ece": validation.ece,
        },
        validation=validation,
        training_time_ms=elapsed,
    )


def evaluate_registered_artifact(
    req: MlEvaluateRequest,
    *,
    artifact_root: Path | str | None = None,
) -> MlValidationSummary:
    verified, parsed = verify_and_read_artifact_bytes(
        company_id=req.company_id,
        model_family=req.model_family,
        artifact_key=req.artifact_key,
        expected_sha256=req.artifact_sha256,
        root_override=artifact_root,
    )
    holdout_sorted = sorted(req.holdout_samples, key=lambda s: (s.cutoff_at.timestamp(), s.lead_id))
    y_hold = np.asarray([1 if s.label_converted else 0 for s in holdout_sorted], dtype=np.int32)
    det_hold = (
        np.asarray([float(s.deterministic_prob) for s in holdout_sorted], dtype=np.float64)
        if all(s.deterministic_prob is not None for s in holdout_sorted)
        else None
    )

    if req.model_family == "SKLEARN_LINEAR_JSON_V1":
        x = vectorize_tier1_samples(holdout_sorted)
        means = np.asarray(parsed["means"], dtype=np.float64)
        scales = np.where(np.asarray(parsed["scales"], dtype=np.float64) == 0.0, 1.0, np.asarray(parsed["scales"], dtype=np.float64))
        coefs = np.asarray(parsed["coefficients"], dtype=np.float64)
        intercept = float(parsed["intercept"])
        y_prob = _sigmoid(((x - means) / scales) @ coefs + intercept)
        tier = "TIER_1"
    else:
        booster = lgb.Booster(model_str=verified.raw_bytes.decode("utf-8"))
        x = vectorize_tier2_samples(holdout_sorted)
        margins = np.asarray(booster.predict(x, raw_score=True), dtype=np.float64)
        platt_coef = float(req.schema_metadata.get("platt_coef", 1.0))
        platt_intercept = float(req.schema_metadata.get("platt_intercept", 0.0))
        y_prob = _sigmoid(platt_coef * margins + platt_intercept)
        tier = "TIER_2"

    holdout_counts = summarize_binary_counts(y_hold.tolist())
    # Re-evaluation keeps existing train/cal baseline assumptions when verifying unseen slices
    placeholder_train = MlSplitCounts(total=70, positive=SPLIT_MIN_TRAIN_CLASS, negative=SPLIT_MIN_TRAIN_CLASS)
    placeholder_cal = MlSplitCounts(total=16, positive=SPLIT_MIN_CAL_CLASS, negative=SPLIT_MIN_CAL_CLASS)
    return evaluate_holdout_predictions(
        y_true=y_hold,
        y_prob=y_prob,
        total_counts=holdout_counts,
        train_counts=placeholder_train,
        cal_counts=placeholder_cal,
        holdout_counts=holdout_counts,
        tier=tier,
        deterministic_probs=det_hold,
        active_model_brier=req.active_model_brier,
        n_bootstrap=req.n_bootstrap,
    )
