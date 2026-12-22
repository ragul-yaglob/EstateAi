import json
import multiprocessing
import os
import queue as std_queue
import socket
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
import redis
from celery import shared_task
from app.core.config import get_settings

ML_QUEUE_PREDICT = "ml_predict"
ML_QUEUE_EMBED = "ml_embed"
ML_QUEUE_TRAIN = "ml_train"
ALL_ML_QUEUES = (ML_QUEUE_PREDICT, ML_QUEUE_EMBED, ML_QUEUE_TRAIN)

_RELEASE_LOCK_LUA = (
    "if redis.call('get', KEYS[1]) == ARGV[1] then "
    "return redis.call('del', KEYS[1]) else return 0 end"
)


def ml_heartbeat_key(queue_name: str) -> str:
    return f"estateai:ml_worker:heartbeat:{queue_name}"


def ml_train_lock_key(company_id: str) -> str:
    return f"estateai:ml:train_lock:{company_id}"


def ml_dedupe_key(queue_name: str, company_id: str, dedupe_token: str) -> str:
    return f"estateai:ml:dedupe:{queue_name}:{company_id}:{dedupe_token}"


def record_ml_worker_heartbeat(
    queue_name: str,
    *,
    worker_id: str | None = None,
    last_task: dict[str, Any] | None = None,
    redis_client: redis.Redis | None = None,
    ttl_seconds: int = 90,
) -> dict[str, Any]:
    settings = get_settings()
    client = redis_client or redis.Redis.from_url(settings.redis_url, socket_connect_timeout=2.0)
    payload = {
        "queue": queue_name,
        "workerId": worker_id or f"{socket.gethostname()}:{os.getpid()}",
        "pid": os.getpid(),
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "status": "HEALTHY",
        "lastTask": last_task,
    }
    try:
        client.set(ml_heartbeat_key(queue_name), json.dumps(payload), ex=ttl_seconds)
        return payload
    finally:
        if redis_client is None:
            client.close()


def _spawn_entry(
    target_fn: Callable[..., Any],
    args: tuple[Any, ...],
    out_q: Any,
) -> None:
    for env_k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
        os.environ[env_k] = "1"
    try:
        res = target_fn(*args)
        out_q.put({"ok": True, "result": res})
    except Exception as exc:
        out_q.put({"ok": False, "error": f"{type(exc).__name__}"})


def run_supervised_process(
    target_fn: Callable[..., Any],
    *,
    args: tuple[Any, ...],
    timeout_seconds: float,
) -> dict[str, Any]:
    """
    Executes CPU-intensive ML tasks inside an isolated spawned OS child process
    with explicit Windows-compatible hard timeout termination and crash handling.
    """
    service_root = str(Path(__file__).resolve().parents[2])
    existing_pythonpath = os.environ.get("PYTHONPATH", "")
    existing_entries = [entry for entry in existing_pythonpath.split(os.pathsep) if entry]
    normalized_root = os.path.normcase(os.path.normpath(service_root))
    if not any(
        os.path.normcase(os.path.normpath(entry)) == normalized_root
        for entry in existing_entries
    ):
        os.environ["PYTHONPATH"] = os.pathsep.join([service_root, *existing_entries])

    if not any(
        entry and os.path.normcase(os.path.normpath(entry)) == normalized_root
        for entry in sys.path
    ):
        sys.path.insert(0, service_root)

    ctx = multiprocessing.get_context("spawn")
    out_q = ctx.Queue(maxsize=1)
    proc = ctx.Process(target=_spawn_entry, args=(target_fn, args, out_q))
    proc.start()
    proc.join(timeout=timeout_seconds)

    if proc.is_alive():
        proc.terminate()
        proc.join(timeout=2.0)
        if proc.is_alive():
            proc.kill()
            proc.join(timeout=1.0)
        return {
            "ok": False,
            "timed_out": True,
            "crashed": False,
            "error": "ML_WORKER_PROCESS_TIMEOUT",
        }

    if proc.exitcode != 0:
        return {
            "ok": False,
            "timed_out": False,
            "crashed": True,
            "exit_code": proc.exitcode,
            "error": "ML_WORKER_PROCESS_CRASHED",
        }

    try:
        msg = out_q.get_nowait()
    except std_queue.Empty:
        return {
            "ok": False,
            "timed_out": False,
            "crashed": True,
            "error": "ML_WORKER_EMPTY_RESULT",
        }
    finally:
        out_q.close()
        out_q.join_thread()

    if not msg.get("ok"):
        return {
            "ok": False,
            "timed_out": False,
            "crashed": False,
            "error": msg.get("error", "ML_TASK_FAILED"),
        }

    return {
        "ok": True,
        "timed_out": False,
        "crashed": False,
        "result": msg["result"],
    }


def _supervised_train_worker(req_dict: dict[str, Any], artifact_root: str | None) -> dict[str, Any]:
    from app.ml.schemas import MlTrainRequest
    from app.ml.trainer import train_candidate_model

    req = MlTrainRequest.model_validate(req_dict)
    res = train_candidate_model(req, artifact_root=artifact_root)
    return res.model_dump(mode="json")


def run_ml_train_job(
    req_dict: dict[str, Any],
    *,
    redis_client: redis.Redis | None = None,
    lock_ttl_seconds: int = 120,
    timeout_seconds: float | None = None,
    artifact_root: str | None = None,
    process_runner: Callable[..., dict[str, Any]] = run_supervised_process,
) -> dict[str, Any]:
    settings = get_settings()
    company_id = str(req_dict.get("company_id") or "")
    client = redis_client or redis.Redis.from_url(settings.redis_url, socket_connect_timeout=2.0)
    lock_key = ml_train_lock_key(company_id)
    token = f"{os.getpid()}:{uuid.uuid4().hex}"

    try:
        acquired = client.set(lock_key, token, nx=True, ex=lock_ttl_seconds)
        if not acquired:
            return {
                "ok": False,
                "locked": True,
                "error": "TRAINING_ALREADY_IN_PROGRESS_FOR_TENANT",
            }

        try:
            run_out = process_runner(
                _supervised_train_worker,
                args=(req_dict, artifact_root),
                timeout_seconds=timeout_seconds or settings.ml_training_timeout_seconds,
            )
        finally:
            try:
                client.eval(_RELEASE_LOCK_LUA, 1, lock_key, token)
            except Exception:
                pass

        record_ml_worker_heartbeat(
            ML_QUEUE_TRAIN,
            last_task={"ok": bool(run_out.get("ok")), "company_id": company_id},
            redis_client=client,
        )
        return run_out
    finally:
        if redis_client is None:
            client.close()


def run_ml_predict_job(
    req_dict: dict[str, Any],
    *,
    dedupe_token: str | None = None,
    redis_client: redis.Redis | None = None,
    artifact_root: str | None = None,
) -> dict[str, Any]:
    settings = get_settings()
    company_id = str(req_dict.get("company_id") or "")
    client = redis_client or redis.Redis.from_url(settings.redis_url, socket_connect_timeout=2.0)
    try:
        if dedupe_token:
            is_new = client.set(
                ml_dedupe_key(ML_QUEUE_PREDICT, company_id, dedupe_token),
                "1",
                nx=True,
                ex=60,
            )
            if not is_new:
                return {"ok": True, "skipped": True, "reason": "DUPLICATE_TASK_IGNORED"}

        req = None
        from app.ml.predictor import predict_lead_conversions
        from app.ml.schemas import MlPredictRequest

        req = MlPredictRequest.model_validate(req_dict)
        res = predict_lead_conversions(req, artifact_root=artifact_root)
        payload = res.model_dump(mode="json")
        record_ml_worker_heartbeat(
            ML_QUEUE_PREDICT,
            last_task={"ok": True, "count": len(req.items), "fallback_used": res.fallback_used},
            redis_client=client,
        )
        return payload
    finally:
        if redis_client is None:
            client.close()


def run_ml_embed_job(
    req_dict: dict[str, Any],
    *,
    dedupe_token: str | None = None,
    redis_client: redis.Redis | None = None,
    cache_override: str | None = None,
) -> dict[str, Any]:
    settings = get_settings()
    company_id = str(req_dict.get("company_id") or "")
    client = redis_client or redis.Redis.from_url(settings.redis_url, socket_connect_timeout=2.0)
    try:
        if dedupe_token:
            is_new = client.set(
                ml_dedupe_key(ML_QUEUE_EMBED, company_id, dedupe_token),
                "1",
                nx=True,
                ex=60,
            )
            if not is_new:
                return {"ok": True, "skipped": True, "reason": "DUPLICATE_TASK_IGNORED"}

        from app.ml.embeddings import generate_onnx_embeddings
        from app.ml.schemas import MlEmbedRequest

        req = MlEmbedRequest.model_validate(req_dict)
        res = generate_onnx_embeddings(req, cache_override=cache_override)
        payload = res.model_dump(mode="json")
        record_ml_worker_heartbeat(
            ML_QUEUE_EMBED,
            last_task={"ok": True, "count": len(req.items), "available": res.available},
            redis_client=client,
        )
        return payload
    finally:
        if redis_client is None:
            client.close()


@shared_task(name="estateai.ml.train", queue=ML_QUEUE_TRAIN)
def ml_train_task(req_dict: dict[str, Any]) -> dict[str, Any]:
    return run_ml_train_job(req_dict)


@shared_task(name="estateai.ml.predict", queue=ML_QUEUE_PREDICT)
def ml_predict_task(req_dict: dict[str, Any], dedupe_token: str | None = None) -> dict[str, Any]:
    return run_ml_predict_job(req_dict, dedupe_token=dedupe_token)


@shared_task(name="estateai.ml.embed", queue=ML_QUEUE_EMBED)
def ml_embed_task(req_dict: dict[str, Any], dedupe_token: str | None = None) -> dict[str, Any]:
    return run_ml_embed_job(req_dict, dedupe_token=dedupe_token)


@shared_task(name="estateai.ml.heartbeat")
def ml_queue_heartbeat_task(queue_name: str = ML_QUEUE_PREDICT) -> dict[str, Any]:
    return record_ml_worker_heartbeat(queue_name)
