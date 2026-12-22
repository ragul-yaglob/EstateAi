import hashlib
import os
import threading
import time
from pathlib import Path
from typing import Any
from fastembed import TextEmbedding
from app.core.config import get_settings
from app.ml.schemas import (
    EMBEDDING_DIMENSION,
    MlEmbedRequest,
    MlEmbedResponse,
    MlEmbeddedVector,
)
from app.services.agent_safety import redact_pii_python

for _env_key in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_env_key, "1")

_CACHE_LOCK = threading.Lock()
_EMBEDDER_CACHE: dict[tuple[str, str], TextEmbedding] = {}


def resolve_embedding_cache_dir(cache_override: Path | str | None = None) -> Path:
    if cache_override is not None:
        base = Path(cache_override)
    else:
        raw = Path(get_settings().ml_embedding_cache_dir)
        if raw.is_absolute():
            base = raw
        else:
            service_root = Path(__file__).resolve().parents[2]
            base = service_root / raw
    resolved = base.resolve()
    resolved.mkdir(parents=True, exist_ok=True)
    return resolved


def inspect_cached_onnx_files(
    *,
    model_name: str,
    cache_dir: Path,
) -> tuple[bool, dict[str, str]]:
    """
    Checks cached ONNX weights & tokenizer files inside `cache_dir` and returns SHA-256 digests.
    Returns (False, {}) when no local ONNX files are downloaded yet.
    """
    if not cache_dir.exists():
        return False, {}

    resolved_cache = cache_dir.resolve()
    onnx_files = sorted(cache_dir.rglob("*.onnx"))
    if not onnx_files:
        return False, {}

    hashes: dict[str, str] = {}
    for path in onnx_files[:4]:
        try:
            target = path.resolve(strict=True)
        except OSError:
            continue
        if not target.is_relative_to(resolved_cache) or not target.is_file():
            continue
        h = hashlib.sha256()
        with target.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                h.update(chunk)
        hashes[path.name] = h.hexdigest()

    return len(hashes) > 0, hashes


def get_cached_embedder(
    *,
    model_name: str,
    cache_dir: Path,
    allow_download: bool,
) -> tuple[TextEmbedding | None, bool, dict[str, str], str | None]:
    cache_key = (model_name, str(cache_dir))
    files_ok, file_hashes = inspect_cached_onnx_files(model_name=model_name, cache_dir=cache_dir)

    if not files_ok and not allow_download:
        return (
            None,
            False,
            {},
            "ONNX_EMBEDDING_CACHE_MISSING: Local ONNX weights not downloaded yet; FTS/SQL fallback remains active.",
        )

    with _CACHE_LOCK:
        existing = _EMBEDDER_CACHE.get(cache_key)
        if existing is not None:
            return existing, True, file_hashes, None

        try:
            embedder = TextEmbedding(
                model_name=model_name,
                cache_dir=str(cache_dir),
                threads=1,
                providers=["CPUExecutionProvider"],
                local_files_only=not allow_download,
            )
            files_ok_after, file_hashes_after = inspect_cached_onnx_files(
                model_name=model_name, cache_dir=cache_dir
            )
            _EMBEDDER_CACHE[cache_key] = embedder
            return embedder, files_ok_after, file_hashes_after, None
        except Exception as exc:
            return (
                None,
                False,
                {},
                f"ONNX_EMBEDDER_UNAVAILABLE: {type(exc).__name__}",
            )


def reset_embedder_cache_for_test() -> None:
    with _CACHE_LOCK:
        _EMBEDDER_CACHE.clear()


def compute_text_sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def generate_onnx_embeddings(
    req: MlEmbedRequest,
    *,
    cache_override: Path | str | None = None,
) -> MlEmbedResponse:
    settings = get_settings()
    model_name = settings.ml_embedding_model_name
    version_tag = settings.ml_embedding_version_tag
    started = time.perf_counter()

    sanitized_texts: list[str] = []
    content_hashes: list[str] = []
    for item in req.items:
        clean = redact_pii_python(item.text, max_length=2000).strip()
        sanitized_texts.append(clean)
        content_hashes.append(compute_text_sha256(clean))

    cache_dir = resolve_embedding_cache_dir(cache_override)
    embedder, files_verified, file_hashes, err_reason = get_cached_embedder(
        model_name=model_name,
        cache_dir=cache_dir,
        allow_download=req.allow_download,
    )

    if embedder is None:
        return MlEmbedResponse(
            company_id=req.company_id,
            model_name=model_name,
            version_tag=version_tag,
            dimension=EMBEDDING_DIMENSION,
            available=False,
            model_files_verified=False,
            model_files_sha256={},
            vectors=[
                MlEmbeddedVector(
                    item_id=item.item_id,
                    content_hash=content_hashes[idx],
                    sanitized_char_count=len(sanitized_texts[idx]),
                    embedding=None,
                )
                for idx, item in enumerate(req.items)
            ],
            latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
            fallback_reason=err_reason or "ONNX_EMBEDDER_UNAVAILABLE",
        )

    raw_vectors = list(embedder.embed(sanitized_texts, batch_size=min(len(sanitized_texts), 32)))
    if len(raw_vectors) != len(req.items):
        return MlEmbedResponse(
            company_id=req.company_id,
            model_name=model_name,
            version_tag=version_tag,
            dimension=EMBEDDING_DIMENSION,
            available=False,
            model_files_verified=files_verified,
            model_files_sha256=file_hashes,
            vectors=[],
            latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
            fallback_reason="EMBEDDING_VECTOR_COUNT_MISMATCH",
        )

    out_vectors: list[MlEmbeddedVector] = []
    for idx, vec in enumerate(raw_vectors):
        vec_list = [round(float(x), 7) for x in vec.tolist()]
        if len(vec_list) != EMBEDDING_DIMENSION:
            return MlEmbedResponse(
                company_id=req.company_id,
                model_name=model_name,
                version_tag=version_tag,
                dimension=EMBEDDING_DIMENSION,
                available=False,
                model_files_verified=files_verified,
                model_files_sha256=file_hashes,
                vectors=[],
                latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
                fallback_reason=f"INVALID_EMBEDDING_DIMENSION_{len(vec_list)}",
            )
        out_vectors.append(
            MlEmbeddedVector(
                item_id=req.items[idx].item_id,
                content_hash=content_hashes[idx],
                sanitized_char_count=len(sanitized_texts[idx]),
                embedding=vec_list,
            )
        )

    return MlEmbedResponse(
        company_id=req.company_id,
        model_name=model_name,
        version_tag=version_tag,
        dimension=EMBEDDING_DIMENSION,
        available=True,
        model_files_verified=files_verified,
        model_files_sha256=file_hashes,
        vectors=out_vectors,
        latency_ms=round((time.perf_counter() - started) * 1000.0, 2),
    )


def get_embedding_runtime_status(cache_override: Path | str | None = None) -> dict[str, Any]:
    settings = get_settings()
    cache_dir = resolve_embedding_cache_dir(cache_override)
    files_verified, file_hashes = inspect_cached_onnx_files(
        model_name=settings.ml_embedding_model_name,
        cache_dir=cache_dir,
    )
    loaded = (settings.ml_embedding_model_name, str(cache_dir)) in _EMBEDDER_CACHE
    return {
        "model_name": settings.ml_embedding_model_name,
        "version_tag": settings.ml_embedding_version_tag,
        "dimension": EMBEDDING_DIMENSION,
        "cache_ready": files_verified,
        "session_loaded": loaded,
        "model_files_sha256": file_hashes,
        "semantic_search_active": False,  # Phase 2 does NOT auto-switch active search version
    }
