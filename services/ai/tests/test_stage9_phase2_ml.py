import hashlib
import hmac
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.ml.artifact_store import (
    ArtifactSecurityError,
    atomic_write_artifact,
    verify_and_read_artifact_bytes,
)
from app.ml.embeddings import (
    generate_onnx_embeddings,
    reset_embedder_cache_for_test,
)
from app.ml.predictor import predict_lead_conversions
from app.ml.schemas import (
    MlEmbedRequest,
    MlEvaluateRequest,
    MlFeatureSample,
    MlPredictRequest,
    MlTrainRequest,
)
from app.ml.trainer import evaluate_registered_artifact, train_candidate_model
from app.worker.celery_app import celery_app
from app.worker.ml_tasks import (
    ML_QUEUE_EMBED,
    ML_QUEUE_PREDICT,
    ML_QUEUE_TRAIN,
    run_ml_embed_job,
    run_ml_predict_job,
    run_ml_train_job,
    run_supervised_process,
)

COMP_A = "11111111-1111-4111-8111-1111111111aa"
COMP_B = "22222222-2222-4222-8222-2222222222bb"
ACTOR_A = "33333333-3333-4333-8333-333333333301"

client = TestClient(app)


def _sign_headers(company_id: str, actor_user_id: str, body: str) -> dict[str, str]:
    ts = str(int(time.time()))
    secret = get_settings().internal_service_secret
    sig = hmac.new(
        secret.encode("utf-8"),
        f"{ts}.{company_id}.{body}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return {
        "Content-Type": "application/json",
        "X-Company-Id": company_id,
        "X-Actor-User-Id": actor_user_id,
        "X-Service-Timestamp": ts,
        "X-Service-Signature": sig,
    }


def _make_synthetic_samples(
    n: int,
    *,
    company_id: str = COMP_A,
    positive_ratio: float = 0.4,
    informative: bool = True,
    tail_all_negative: bool = False,
) -> list[MlFeatureSample]:
    rng = np.random.default_rng(1234)
    base_time = datetime(2026, 1, 1, tzinfo=timezone.utc)
    samples: list[MlFeatureSample] = []

    for i in range(n):
        cutoff = base_time + timedelta(hours=i * 6)
        if tail_all_negative and i >= int(n * 0.80):
            y = False
        elif informative:
            y = (i % max(2, int(round(1.0 / positive_ratio)))) == 0
        else:
            y = bool(rng.random() < positive_ratio)

        # Clean signal separated on engagement features strictly <= cutoff
        signal = 1 if (y and informative) else 0
        noise = int(rng.integers(0, 2))
        inbound7 = int(3 * signal + noise)
        inbound30 = int(6 * signal + noise)
        opens30 = int(4 * signal + rng.integers(0, 2))
        clicks30 = int(2 * signal + (1 if signal and rng.random() > 0.2 else 0))
        calls_ans = int(2 * signal)
        calls_qual = int(signal)
        followups_done = int(2 * signal + rng.integers(0, 2))
        site_visits = int(2 * signal)
        prop_interests = int(2 * signal + 1)
        det_prob = 0.5  # Deliberate uninformative prior so informative Tier 2 beats baseline Brier cleanly

        samples.append(
            MlFeatureSample(
                company_id=company_id,
                lead_id=f"lead-{i:04d}",
                cutoff_at=cutoff,
                features={
                    "lead_age_days": int(1 + (i % 45)),
                    "outbound_messages_7d": int(2 + signal),
                    "inbound_replies_7d": inbound7,
                    "inbound_replies_30d": inbound30,
                    "email_opens_30d": opens30,
                    "email_clicks_30d": clicks30,
                    "voice_calls_answered_30d": calls_ans,
                    "voice_calls_missed_30d": int(1 - signal),
                    "voice_qualified_calls_30d": calls_qual,
                    "followups_completed_30d": followups_done,
                    "followups_overdue_at_cutoff": int(1 - signal),
                    "property_interests_count": prop_interests,
                    "activities_count_30d": int(2 + 4 * signal),
                    "days_since_last_inbound": 1 if signal else 15,
                    "site_visit_activity_count": site_visits,
                    "has_budget_range": bool(signal or (i % 3 == 0)),
                    "has_preferred_location": True,
                    "has_purchase_timeline": bool(signal),
                    "whatsapp_opt_in": True,
                    "email_opt_in": True,
                    "voice_opt_in": bool(signal),
                    "preferred_bhk": 3 if signal else 2,
                    "lead_source": "WHATSAPP" if signal else "WEBSITE",
                    "lead_intent": "BUY",
                    "lead_priority": "HIGH" if signal else "LOW",
                    "preferred_property_type": "APARTMENT",
                    "budget_midpoint_bucket": "1CR_TO_2CR" if signal else "25L_TO_50L",
                },
                label_converted=y,
                deterministic_prob=det_prob,
            )
        )
    return samples


class _FakeRedis:
    def __init__(self) -> None:
        self.store: dict[str, str] = {}

    def set(self, key: str, value: str, nx: bool = False, ex: int | None = None) -> bool:
        if nx and key in self.store:
            return False
        self.store[key] = value
        return True

    def get(self, key: str) -> str | None:
        return self.store.get(key)

    def eval(self, script: str, numkeys: int, *keys_and_args: str) -> int:
        key, expected = keys_and_args[0], keys_and_args[1]
        if self.store.get(key) == expected:
            del self.store[key]
            return 1
        return 0

    def close(self) -> None:
        return None


def _blocking_sleep_task() -> str:
    time.sleep(10.0)
    return "never_reached"


def _crashing_task() -> str:
    os._exit(2)


def test_training_tiers_and_temporal_validation(tmp_path: Path):
    # Tier 0: Insufficient samples (< 120)
    tier0_req = MlTrainRequest(
        company_id=COMP_A,
        actor_user_id=ACTOR_A,
        samples=_make_synthetic_samples(90, positive_ratio=0.4),
        n_bootstrap=200,
    )
    res0 = train_candidate_model(tier0_req, artifact_root=tmp_path)
    assert res0.outcome == "INSUFFICIENT_DATA"
    assert res0.eligible_for_promotion is False
    assert res0.artifact_key is None

    # Tier 1: 150 samples -> PRELIMINARY_CANDIDATE, max 12 features JSON, NEVER promoted
    tier1_req = MlTrainRequest(
        company_id=COMP_A,
        actor_user_id=ACTOR_A,
        samples=_make_synthetic_samples(150, positive_ratio=0.4),
        n_bootstrap=200,
    )
    res1 = train_candidate_model(tier1_req, artifact_root=tmp_path)
    assert res1.outcome == "PRELIMINARY_CANDIDATE"
    assert res1.model_family == "SKLEARN_LINEAR_JSON_V1"
    assert res1.eligible_for_promotion is False
    assert len(res1.schema_metadata["feature_names"]) == 12
    assert res1.artifact_key is not None and res1.artifact_sha256 is not None

    # Missing class in newest 20% chronological holdout split -> REJECTED_INSUFFICIENT_EVIDENCE
    missing_holdout_req = MlTrainRequest(
        company_id=COMP_A,
        actor_user_id=ACTOR_A,
        samples=_make_synthetic_samples(300, positive_ratio=0.4, tail_all_negative=True),
        n_bootstrap=200,
    )
    res_missing = train_candidate_model(missing_holdout_req, artifact_root=tmp_path)
    assert res_missing.outcome == "REJECTED_INSUFFICIENT_EVIDENCE"
    assert res_missing.eligible_for_promotion is False

    # Tier 2: 300 informative samples -> VALIDATED LightGBM candidate beating deterministic Brier
    tier2_samples = _make_synthetic_samples(300, positive_ratio=0.4, informative=True)
    tier2_req = MlTrainRequest(
        company_id=COMP_A,
        actor_user_id=ACTOR_A,
        samples=tier2_samples,
        n_bootstrap=1000,
    )
    res2 = train_candidate_model(tier2_req, artifact_root=tmp_path)
    assert res2.outcome == "VALIDATED"
    assert res2.model_family == "LIGHTGBM_TEXT_V1"
    assert res2.eligible_for_promotion is True
    assert res2.validation.roc_auc >= 0.70
    assert res2.validation.roc_auc_ci_low >= 0.60
    assert res2.validation.ece <= 0.08
    assert res2.validation.lift_top_20 >= 1.4
    assert res2.validation.brier_score < res2.validation.deterministic_brier_score

    # Active model Brier gate: if existing active model already achieved perfect Brier 0.0, candidate cannot strictly beat it
    better_active_req = MlTrainRequest(
        company_id=COMP_A,
        actor_user_id=ACTOR_A,
        samples=tier2_samples,
        active_model_brier=0.0,
        n_bootstrap=200,
    )
    res_rejected = train_candidate_model(better_active_req, artifact_root=tmp_path)
    assert res_rejected.outcome == "REJECTED_VALIDATION"
    assert res_rejected.eligible_for_promotion is False

    # Uninformative noise Tier 2 -> REJECTED_VALIDATION
    noise_req = MlTrainRequest(
        company_id=COMP_A,
        actor_user_id=ACTOR_A,
        samples=_make_synthetic_samples(300, positive_ratio=0.4, informative=False),
        n_bootstrap=200,
    )
    res_noise = train_candidate_model(noise_req, artifact_root=tmp_path)
    assert res_noise.outcome == "REJECTED_VALIDATION"
    assert res_noise.eligible_for_promotion is False

    # Re-evaluate saved Tier 2 artifact cleanly on unseen slice
    eval_summary = evaluate_registered_artifact(
        MlEvaluateRequest(
            company_id=COMP_A,
            actor_user_id=ACTOR_A,
            model_family="LIGHTGBM_TEXT_V1",
            artifact_key=res2.artifact_key,  # type: ignore[arg-type]
            artifact_sha256=res2.artifact_sha256,  # type: ignore[arg-type]
            schema_metadata=res2.schema_metadata,
            holdout_samples=tier2_samples[-60:],
            n_bootstrap=200,
        ),
        artifact_root=tmp_path,
    )
    assert eval_summary.outcome == "VALIDATED"
    assert eval_summary.train_split is None
    assert eval_summary.calibration_split is None


def test_leakage_and_pii_rejection():
    with pytest.raises(ValueError, match="Forbidden"):
        MlFeatureSample(
            company_id=COMP_A,
            lead_id="lead-leak",
            cutoff_at=datetime.now(timezone.utc),
            features={"lead_age_days": 5, "status": "CONVERTED"},
        )

    with pytest.raises(ValueError, match="Forbidden"):
        MlFeatureSample(
            company_id=COMP_A,
            lead_id="lead-pii",
            cutoff_at=datetime.now(timezone.utc),
            features={"lead_age_days": 5, "email": "buyer@example.com"},
        )


def test_artifact_security_and_deterministic_fallback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    samples = _make_synthetic_samples(300, positive_ratio=0.4, informative=True)
    res = train_candidate_model(
        MlTrainRequest(company_id=COMP_A, actor_user_id=ACTOR_A, samples=samples, n_bootstrap=200),
        artifact_root=tmp_path,
    )
    assert res.artifact_key and res.artifact_sha256

    # Valid verified prediction works
    pred_ok = predict_lead_conversions(
        MlPredictRequest(
            company_id=COMP_A,
            actor_user_id=ACTOR_A,
            model_version_id="mv-1",
            model_family="LIGHTGBM_TEXT_V1",
            artifact_key=res.artifact_key,
            expected_sha256=res.artifact_sha256,
            schema_metadata=res.schema_metadata,
            items=[{"lead_id": "lead-1", "cutoff_at": samples[0].cutoff_at, "features": samples[0].features}],
        ),
        artifact_root=tmp_path,
    )
    assert pred_ok.verified_artifact is True
    assert pred_ok.fallback_used is False
    assert pred_ok.predictions[0].prediction_status == "ML_PREDICTED"
    assert 0.0 <= pred_ok.predictions[0].conversion_probability <= 1.0  # type: ignore[operator]
    assert len(pred_ok.predictions[0].attribution) > 0

    # Tampered byte triggers SHA mismatch + deterministic fallback
    disk_path = tmp_path / res.artifact_key
    disk_path.write_bytes(disk_path.read_bytes() + b"\n# tampered")
    with pytest.raises(ArtifactSecurityError) as exc_info:
        verify_and_read_artifact_bytes(
            company_id=COMP_A,
            model_family="LIGHTGBM_TEXT_V1",
            artifact_key=res.artifact_key,
            expected_sha256=res.artifact_sha256,
            root_override=tmp_path,
        )
    assert exc_info.value.code == "ARTIFACT_HASH_MISMATCH"

    pred_tampered = predict_lead_conversions(
        MlPredictRequest(
            company_id=COMP_A,
            actor_user_id=ACTOR_A,
            model_version_id="mv-1",
            model_family="LIGHTGBM_TEXT_V1",
            artifact_key=res.artifact_key,
            expected_sha256=res.artifact_sha256,
            schema_metadata=res.schema_metadata,
            items=[{"lead_id": "lead-1", "cutoff_at": samples[0].cutoff_at, "features": samples[0].features}],
        ),
        artifact_root=tmp_path,
    )
    assert pred_tampered.verified_artifact is False
    assert pred_tampered.fallback_used is True
    assert pred_tampered.fallback_reason == "ARTIFACT_HASH_MISMATCH"
    assert pred_tampered.predictions[0].conversion_probability is None
    assert pred_tampered.predictions[0].prediction_status == "FALLBACK_DETERMINISTIC"

    # Path traversal and cross-tenant artifact key rejected
    with pytest.raises(ArtifactSecurityError) as trav:
        verify_and_read_artifact_bytes(
            company_id=COMP_A,
            model_family="SKLEARN_LINEAR_JSON_V1",
            artifact_key=f"{COMP_A}/../secret.json",
            expected_sha256="a" * 64,
            root_override=tmp_path,
        )
    assert trav.value.code == "PATH_TRAVERSAL_BLOCKED"

    with pytest.raises(ArtifactSecurityError) as cross:
        verify_and_read_artifact_bytes(
            company_id=COMP_B,
            model_family="LIGHTGBM_TEXT_V1",
            artifact_key=res.artifact_key,
            expected_sha256=res.artifact_sha256,
            root_override=tmp_path,
        )
    assert cross.value.code == "CROSS_TENANT_ARTIFACT_BLOCKED"

    # Symlink escape rejected
    bad_meta = atomic_write_artifact(
        company_id=COMP_A,
        filename="corrupt.json",
        payload_bytes=b'{"not":"valid"}',
        root_override=tmp_path,
    )
    with pytest.raises(ArtifactSecurityError) as schema_err:
        verify_and_read_artifact_bytes(
            company_id=COMP_A,
            model_family="SKLEARN_LINEAR_JSON_V1",
            artifact_key=bad_meta.artifact_key,
            expected_sha256=bad_meta.sha256,
            root_override=tmp_path,
        )
    assert schema_err.value.code == "INVALID_ARTIFACT_SCHEMA"

    monkeypatch.setattr(os.path, "islink", lambda _p: True)
    with pytest.raises(ArtifactSecurityError) as sym_err:
        verify_and_read_artifact_bytes(
            company_id=COMP_A,
            model_family="SKLEARN_LINEAR_JSON_V1",
            artifact_key=bad_meta.artifact_key,
            expected_sha256=bad_meta.sha256,
            root_override=tmp_path,
        )
    assert sym_err.value.code == "SYMLINK_ESCAPE_BLOCKED"
    monkeypatch.undo()

    # Simulated TOCTOU inode change between lstat and fstat -> TOCTOU_RACE_DETECTED
    meta_good = atomic_write_artifact(
        company_id=COMP_A,
        filename="good.json",
        payload_bytes=b'{"format":"SKLEARN_LINEAR_JSON_V1","feature_names":["a"],"means":[0],"scales":[1],"coefficients":[1],"intercept":0}',
        root_override=tmp_path,
    )
    real_fstat = os.fstat
    with monkeypatch.context() as mp:
        mp.setattr(
            os,
            "fstat",
            lambda fd: SimpleNamespace(st_mode=real_fstat(fd).st_mode, st_ino=999999999, st_size=real_fstat(fd).st_size),
        )
        with pytest.raises(ArtifactSecurityError) as toctou_err:
            verify_and_read_artifact_bytes(
                company_id=COMP_A,
                model_family="SKLEARN_LINEAR_JSON_V1",
                artifact_key=meta_good.artifact_key,
                expected_sha256=meta_good.sha256,
                root_override=tmp_path,
            )
        assert toctou_err.value.code == "TOCTOU_RACE_DETECTED"


def test_onnx_embeddings_fallback_pii_and_cached_batch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    reset_embedder_cache_for_test()
    empty_cache = tmp_path / "empty_onnx"
    req = MlEmbedRequest(
        company_id=COMP_A,
        actor_user_id=ACTOR_A,
        scope="PROPERTY",
        items=[
            {"item_id": "prop-1", "text": "3BHK Villa Adyar contact meera@buyer.test +91 9840012345"},
            {"item_id": "prop-2", "text": "2BHK Apartment OMR Chennai"},
        ],
        allow_download=False,
    )

    # Missing ONNX cache returns controlled fallback + scrubbed content hash
    res_offline = generate_onnx_embeddings(req, cache_override=empty_cache)
    assert res_offline.available is False
    assert res_offline.dimension == 384
    assert len(res_offline.vectors) == 2
    assert res_offline.vectors[0].embedding is None
    assert "ONNX_EMBEDDING_CACHE_MISSING" in (res_offline.fallback_reason or "")
    # Hash is computed on PII-scrubbed text (not raw phone/email)
    assert res_offline.vectors[0].content_hash != hashlib.sha256(req.items[0].text.encode("utf-8")).hexdigest()

    # Fake cached ONNX file + singleton TextEmbedding mock verifies 384-dim batch output and reuse
    (empty_cache / "model_optimized.onnx").parent.mkdir(parents=True, exist_ok=True)
    (empty_cache / "model_optimized.onnx").write_bytes(b"FAKE_ONNX_HEADER_BYTES_FOR_HASH")

    load_count = {"n": 0}

    class _FakeTextEmbedding:
        def __init__(self, **kwargs):
            load_count["n"] += 1

        def embed(self, texts, batch_size=32):
            for idx, _ in enumerate(texts):
                v = np.zeros(384, dtype=np.float32)
                v[idx % 384] = 1.0
                yield v

    import app.ml.embeddings as emb_mod
    monkeypatch.setattr(emb_mod, "TextEmbedding", _FakeTextEmbedding)
    reset_embedder_cache_for_test()

    res_on1 = generate_onnx_embeddings(req, cache_override=empty_cache)
    res_on2 = generate_onnx_embeddings(req, cache_override=empty_cache)
    assert res_on1.available is True
    assert res_on1.model_files_verified is True
    assert "model_optimized.onnx" in res_on1.model_files_sha256
    assert len(res_on1.vectors) == 2
    assert len(res_on1.vectors[0].embedding or []) == 384
    assert res_on2.available is True
    # Singleton cache avoids repeated model loading
    assert load_count["n"] == 1


def test_celery_queue_routing_locks_timeouts_and_crash_recovery(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    routes = celery_app.conf.task_routes
    assert routes["estateai.ml.predict"]["queue"] == ML_QUEUE_PREDICT
    assert routes["estateai.ml.embed"]["queue"] == ML_QUEUE_EMBED
    assert routes["estateai.ml.train"]["queue"] == ML_QUEUE_TRAIN
    assert "dispatch-due-workflows-every-30s" in celery_app.conf.beat_schedule

    fake_redis = _FakeRedis()

    # Duplicate training lock check
    assert fake_redis.set(f"estateai:ml:train_lock:{COMP_A}", "other-worker", nx=True, ex=60)
    locked_res = run_ml_train_job({"company_id": COMP_A}, redis_client=fake_redis)  # type: ignore[arg-type]
    assert locked_res["ok"] is False and locked_res["locked"] is True
    fake_redis.store.clear()

    # Duplicate predict/embed dedupe token skipped cleanly
    p_payload = MlPredictRequest(
        company_id=COMP_A,
        actor_user_id=ACTOR_A,
        items=[{"lead_id": "l-1", "cutoff_at": datetime.now(timezone.utc), "features": {"lead_age_days": 1}}],
    ).model_dump(mode="json")
    first_p = run_ml_predict_job(p_payload, dedupe_token="dup-1", redis_client=fake_redis, artifact_root=str(tmp_path))  # type: ignore[arg-type]
    second_p = run_ml_predict_job(p_payload, dedupe_token="dup-1", redis_client=fake_redis, artifact_root=str(tmp_path))  # type: ignore[arg-type]
    assert first_p["fallback_used"] is True
    assert second_p["skipped"] is True and second_p["reason"] == "DUPLICATE_TASK_IGNORED"

    # Real Windows spawned OS child process hard timeout
    timeout_res = run_supervised_process(_blocking_sleep_task, args=(), timeout_seconds=1.5)
    assert timeout_res["ok"] is False
    assert timeout_res["timed_out"] is True
    assert timeout_res["error"] == "ML_WORKER_PROCESS_TIMEOUT"

    # Real Windows spawned OS child process crash recovery
    crash_res = run_supervised_process(_crashing_task, args=(), timeout_seconds=15.0)
    assert crash_res["ok"] is False
    assert crash_res["crashed"] is True
    assert crash_res["exit_code"] == 2
    assert crash_res["error"] == "ML_WORKER_PROCESS_CRASHED"

    # Windows spawn PYTHONPATH inheritance preserves existing entries and deduplicates services/ai
    custom_extra = str(tmp_path / "extra_lib")
    monkeypatch.setenv("PYTHONPATH", custom_extra)
    assert run_supervised_process(_blocking_sleep_task, args=(), timeout_seconds=0.4)["timed_out"] is True
    after_entries = [e for e in os.environ["PYTHONPATH"].split(os.pathsep) if e]
    assert custom_extra in after_entries
    assert len(after_entries) == 2
    # Calling again does not duplicate services/ai entry
    assert run_supervised_process(_blocking_sleep_task, args=(), timeout_seconds=0.4)["timed_out"] is True
    after_entries_2 = [e for e in os.environ["PYTHONPATH"].split(os.pathsep) if e]
    assert len(after_entries_2) == 2


def test_fastapi_ml_endpoints_auth_and_tenancy():
    # Missing HMAC rejected (422 header missing) and invalid HMAC -> 401
    bad_auth = client.get(
        "/api/v1/ml/health",
        headers={
            "X-Company-Id": COMP_A,
            "X-Actor-User-Id": ACTOR_A,
            "X-Service-Timestamp": str(int(time.time())),
            "X-Service-Signature": "0" * 64,
        },
    )
    assert bad_auth.status_code == 401

    ok_health = client.get("/api/v1/ml/health", headers=_sign_headers(COMP_A, ACTOR_A, ""))
    assert ok_health.status_code == 200
    h = ok_health.json()
    assert h["ok"] is True
    assert h["cpu_threads"]["OMP_NUM_THREADS"] == "1"
    assert h["embeddings"]["semantic_search_active"] is False

    # Cross-tenant payload rejected cleanly (403)
    cross_body = json.dumps(
        {
            "company_id": COMP_B,
            "actor_user_id": ACTOR_A,
            "model_family": "SKLEARN_LINEAR_JSON_V1",
            "artifact_key": f"{COMP_B}/x.json",
            "expected_sha256": "a" * 64,
        }
    )
    cross_res = client.post(
        "/api/v1/ml/verify-artifact",
        content=cross_body,
        headers=_sign_headers(COMP_A, ACTOR_A, cross_body),
    )
    assert cross_res.status_code == 403
