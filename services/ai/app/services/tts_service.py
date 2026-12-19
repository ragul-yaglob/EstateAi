import importlib.util
import os
import shutil
from pathlib import Path
from typing import Any

SUPPORTED_TTS_LANGUAGES = ("en", "ta")


def get_tts_capabilities() -> dict[str, Any]:
    """Probe local Piper TTS availability without installing or loading heavy binaries."""
    has_piper_pkg = importlib.util.find_spec("piper") is not None
    piper_bin = shutil.which("piper")
    en_model_path = os.getenv("PIPER_EN_MODEL_PATH", "")
    ta_model_path = os.getenv("PIPER_TA_MODEL_PATH", "")

    en_model_exists = bool(en_model_path and Path(en_model_path).exists())
    ta_model_exists = bool(ta_model_path and Path(ta_model_path).exists())

    runtime_ready = (has_piper_pkg or piper_bin is not None) and (en_model_exists or ta_model_exists)

    reason: str | None = None
    if not runtime_ready:
        missing: list[str] = []
        if not (has_piper_pkg or piper_bin):
            missing.append("piper binary/package")
        if not (en_model_exists or ta_model_exists):
            missing.append("ONNX voice models (en/ta)")
        reason = (
            f"Optional Piper TTS runtime not installed ({', '.join(missing)} missing). "
            "Simulated text-turn mode remains active."
        )

    return {
        "provider": "PIPER_LOCAL",
        "available": runtime_ready,
        "supportedLanguages": list(SUPPORTED_TTS_LANGUAGES),
        "voices": {
            "en": {"configured": bool(en_model_path), "modelReady": en_model_exists},
            "ta": {"configured": bool(ta_model_path), "modelReady": ta_model_exists},
        },
        "runtimeChecks": {
            "piperPackage": has_piper_pkg,
            "piperCli": piper_bin is not None,
        },
        "reason": reason,
    }


def synthesize_speech(
    *,
    text: str,
    language: str,
) -> dict[str, Any]:
    """Capability-gated TTS synthesis entrypoint supporting English (en) and Tamil (ta)."""
    normalized_lang = language.lower().strip()
    if normalized_lang not in SUPPORTED_TTS_LANGUAGES:
        return {
            "ok": False,
            "status": "UNSUPPORTED_LANGUAGE",
            "language": normalized_lang,
            "audioBase64": None,
            "message": f"Unsupported TTS language '{language}'. Supported: en, ta.",
        }

    caps = get_tts_capabilities()
    if not caps["available"]:
        return {
            "ok": False,
            "status": "SIMULATED_TEXT_ONLY",
            "provider": caps["provider"],
            "language": normalized_lang,
            "audioBase64": None,
            "text": text,
            "message": caps["reason"],
            "capabilities": caps,
        }

    return {
        "ok": False,
        "status": "NOT_ENABLED_IN_STAGE6",
        "provider": caps["provider"],
        "language": normalized_lang,
        "audioBase64": None,
        "text": text,
        "message": "Piper runtime detected, but audio waveform synthesis is disabled in Stage 6 simulated-only mode.",
        "capabilities": caps,
    }
