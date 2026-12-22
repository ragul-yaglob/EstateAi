import hashlib
import hmac
import json
import os
import re
import stat
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from app.core.config import get_settings
from app.ml.schemas import MlModelFamily

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
SHA256_RE = re.compile(r"^[a-f0-9]{64}$")
SAFE_FILENAME_RE = re.compile(r"^[a-zA-Z0-9._-]+$")
MAX_ARTIFACT_BYTES = 25 * 1024 * 1024  # 25 MB cap on serialized CPU model artifacts


class ArtifactSecurityError(Exception):
    """Sanitized artifact integrity/containment failure (never leaks host OS paths)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.safe_message = f"{code}: {message}"


@dataclass(frozen=True)
class StoredArtifactMeta:
    artifact_key: str
    sha256: str
    size_bytes: int


@dataclass(frozen=True)
class VerifiedArtifactBytes:
    artifact_key: str
    sha256: str
    size_bytes: int
    raw_bytes: bytes


def resolve_artifact_root(root_override: Path | str | None = None) -> Path:
    if root_override is not None:
        base = Path(root_override)
    else:
        configured = get_settings().ml_artifact_dir
        raw = Path(configured)
        if raw.is_absolute():
            base = raw
        else:
            service_root = Path(__file__).resolve().parents[2]
            base = service_root / raw
    resolved = base.resolve()
    resolved.mkdir(parents=True, exist_ok=True)
    return resolved


def validate_tenant_id(company_id: str) -> str:
    clean = (company_id or "").strip().lower()
    if not UUID_RE.match(clean):
        raise ArtifactSecurityError("INVALID_TENANT_ID", "Invalid tenant identifier for artifact storage.")
    return clean


def _assert_no_symlinks_along_path(root: Path, relative_parts: tuple[str, ...]) -> None:
    cur = root
    if os.path.islink(cur):
        raise ArtifactSecurityError("SYMLINK_ESCAPE_BLOCKED", "Artifact root cannot be a symlink.")
    for part in relative_parts:
        cur = cur / part
        if cur.exists() or os.path.islink(cur):
            if cur.is_symlink() or os.path.islink(cur):
                raise ArtifactSecurityError(
                    "SYMLINK_ESCAPE_BLOCKED",
                    "Symlink detected inside artifact storage path.",
                )
            try:
                st = os.lstat(cur)
                reparse = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
                if reparse and (getattr(st, "st_file_attributes", 0) & reparse):
                    raise ArtifactSecurityError(
                        "SYMLINK_ESCAPE_BLOCKED",
                        "Reparse point blocked inside artifact storage path.",
                    )
            except OSError:
                pass


def resolve_confined_artifact_path(
    company_id: str,
    artifact_key: str,
    root_override: Path | str | None = None,
) -> tuple[Path, Path]:
    tenant = validate_tenant_id(company_id)
    if not artifact_key or "\x00" in artifact_key:
        raise ArtifactSecurityError("INVALID_ARTIFACT_PATH", "Artifact key is empty or contains null byte.")
    if "\\" in artifact_key or ":" in artifact_key or artifact_key.startswith("/"):
        raise ArtifactSecurityError("PATH_TRAVERSAL_BLOCKED", "Artifact key must be a normalized relative key.")

    parts = tuple(artifact_key.split("/"))
    if any(p in (".", "..", "") for p in parts):
        raise ArtifactSecurityError("PATH_TRAVERSAL_BLOCKED", "Artifact key contains illegal traversal segments.")
    if len(parts) != 2 or parts[0].lower() != tenant:
        raise ArtifactSecurityError(
            "CROSS_TENANT_ARTIFACT_BLOCKED",
            "Artifact key must belong strictly to the requesting tenant namespace.",
        )
    if not SAFE_FILENAME_RE.match(parts[1]):
        raise ArtifactSecurityError("PATH_TRAVERSAL_BLOCKED", "Artifact filename failed safety validation.")

    root = resolve_artifact_root(root_override)
    _assert_no_symlinks_along_path(root, parts)

    candidate = root / parts[0] / parts[1]
    resolved = candidate.resolve(strict=False)
    if not resolved.is_relative_to(root):
        raise ArtifactSecurityError("PATH_TRAVERSAL_BLOCKED", "Artifact resolved outside confined directory.")
    return root, resolved


def atomic_write_artifact(
    *,
    company_id: str,
    filename: str,
    payload_bytes: bytes,
    root_override: Path | str | None = None,
) -> StoredArtifactMeta:
    tenant = validate_tenant_id(company_id)
    if not SAFE_FILENAME_RE.match(filename) or ".." in filename:
        raise ArtifactSecurityError("INVALID_ARTIFACT_FILENAME", "Unsafe artifact filename rejected.")
    if len(payload_bytes) > MAX_ARTIFACT_BYTES:
        raise ArtifactSecurityError("ARTIFACT_TOO_LARGE", "Serialized model artifact exceeds 25 MB limit.")

    artifact_key = f"{tenant}/{filename}"
    root, target = resolve_confined_artifact_path(tenant, artifact_key, root_override)
    target.parent.mkdir(parents=True, exist_ok=True)
    _assert_no_symlinks_along_path(root, (tenant,))

    digest = hashlib.sha256(payload_bytes).hexdigest()
    fd, tmp_name = tempfile.mkstemp(prefix=f".tmp_{uuid.uuid4().hex}_", dir=str(target.parent))
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(payload_bytes)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_name, target)
    except Exception:
        try:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
        except OSError:
            pass
        raise

    return StoredArtifactMeta(
        artifact_key=artifact_key,
        sha256=digest,
        size_bytes=len(payload_bytes),
    )


def _validate_parsed_artifact_schema(model_family: MlModelFamily, raw_bytes: bytes) -> dict[str, Any]:
    if not raw_bytes:
        raise ArtifactSecurityError("CORRUPT_ARTIFACT", "Model artifact file is empty.")

    if model_family == "SKLEARN_LINEAR_JSON_V1":
        try:
            parsed = json.loads(raw_bytes.decode("utf-8"))
        except Exception as exc:
            raise ArtifactSecurityError("INVALID_ARTIFACT_SCHEMA", "Linear artifact is not valid UTF-8 JSON.") from exc
        if not isinstance(parsed, dict) or parsed.get("format") != "SKLEARN_LINEAR_JSON_V1":
            raise ArtifactSecurityError("INVALID_ARTIFACT_SCHEMA", "Unexpected JSON linear artifact format header.")
        for key in ("feature_names", "means", "scales", "coefficients", "intercept"):
            if key not in parsed:
                raise ArtifactSecurityError("INVALID_ARTIFACT_SCHEMA", f"Missing required field '{key}'.")
        n = len(parsed["feature_names"])
        if (
            n == 0
            or len(parsed["means"]) != n
            or len(parsed["scales"]) != n
            or len(parsed["coefficients"]) != n
        ):
            raise ArtifactSecurityError("INVALID_ARTIFACT_SCHEMA", "Mismatched feature vector lengths in JSON artifact.")
        return parsed

    if model_family == "LIGHTGBM_TEXT_V1":
        try:
            text = raw_bytes.decode("utf-8")
        except Exception as exc:
            raise ArtifactSecurityError("INVALID_ARTIFACT_SCHEMA", "LightGBM artifact is not valid UTF-8 text.") from exc
        if "tree" not in text or "num_class=" not in text:
            raise ArtifactSecurityError("INVALID_ARTIFACT_SCHEMA", "Invalid LightGBM native text model header.")
        return {"format": "LIGHTGBM_TEXT_V1", "byte_length": len(raw_bytes)}

    raise ArtifactSecurityError("UNSUPPORTED_MODEL_FAMILY", "Unsupported serialized model family.")


def verify_and_read_artifact_bytes(
    *,
    company_id: str,
    model_family: MlModelFamily,
    artifact_key: str,
    expected_sha256: str,
    root_override: Path | str | None = None,
) -> tuple[VerifiedArtifactBytes, dict[str, Any]]:
    """
    TOCTOU-safe single-FD verification & byte load:
    Opens the regular file descriptor ONCE, verifies lstat/fstat inode consistency and
    non-symlink invariants, hashes exact in-memory bytes, and returns bytes so callers
    load directly from RAM without a second path-based open().
    """
    clean_hash = (expected_sha256 or "").strip().lower()
    if not SHA256_RE.match(clean_hash):
        raise ArtifactSecurityError("INVALID_SHA256", "Expected SHA-256 checksum is malformed.")

    _, target = resolve_confined_artifact_path(company_id, artifact_key, root_override)

    if not target.exists():
        raise ArtifactSecurityError("ARTIFACT_NOT_FOUND", "Registered model artifact was not found.")

    lstat_res = os.lstat(target)
    if stat.S_ISLNK(lstat_res.st_mode):
        raise ArtifactSecurityError("SYMLINK_ESCAPE_BLOCKED", "Artifact target must not be a symlink.")
    reparse = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
    if reparse and (getattr(lstat_res, "st_file_attributes", 0) & reparse):
        raise ArtifactSecurityError("SYMLINK_ESCAPE_BLOCKED", "Artifact target must not be a reparse point.")

    open_flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(str(target), open_flags)
    try:
        fstat_res = os.fstat(fd)
        if not stat.S_ISREG(fstat_res.st_mode):
            raise ArtifactSecurityError("INVALID_ARTIFACT_FILE", "Artifact target is not a regular file.")
        if lstat_res.st_ino and fstat_res.st_ino and lstat_res.st_ino != fstat_res.st_ino:
            raise ArtifactSecurityError("TOCTOU_RACE_DETECTED", "Artifact inode changed during verification.")

        chunks: list[bytes] = []
        total = 0
        while True:
            buf = os.read(fd, 65536)
            if not buf:
                break
            total += len(buf)
            if total > MAX_ARTIFACT_BYTES:
                raise ArtifactSecurityError("ARTIFACT_TOO_LARGE", "Artifact exceeded 25 MB safety bound.")
            chunks.append(buf)
        raw_bytes = b"".join(chunks)
    finally:
        os.close(fd)

    actual_sha256 = hashlib.sha256(raw_bytes).hexdigest()
    if not hmac.compare_digest(actual_sha256, clean_hash):
        raise ArtifactSecurityError(
            "ARTIFACT_HASH_MISMATCH",
            "Artifact SHA-256 checksum mismatch against trusted database registry.",
        )

    parsed_info = _validate_parsed_artifact_schema(model_family, raw_bytes)
    return (
        VerifiedArtifactBytes(
            artifact_key=artifact_key,
            sha256=actual_sha256,
            size_bytes=len(raw_bytes),
            raw_bytes=raw_bytes,
        ),
        parsed_info,
    )
