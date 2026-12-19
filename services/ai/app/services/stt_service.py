import importlib.util
import os
import shutil
from typing import Any

SUPPORTED_STT_LANGUAGES = ("en", "ta")


def get_stt_capabilities() -> dict[str, Any]:
    """Probe local Whisper/FFmpeg availability without importing heavy packages."""
    has_whisper_pkg = importlib.util.find_spec("whisper") is not None
    has_faster_whisper = importlib.util.find_spec("faster_whisper") is not None
    whisper_bin = shutil.which("whisper")
    ffmpeg_bin = shutil.which("ffmpeg")
    configured_model = os.getenv("WHISPER_MODEL", "base")

    runtime_ready = (has_whisper_pkg or has_faster_whisper or whisper_bin is not None) and (
        ffmpeg_bin is not None or has_faster_whisper
    )

    reason: str | None = None
    if not runtime_ready:
        missing: list[str] = []
        if not (has_whisper_pkg or has_faster_whisper or whisper_bin):
            missing.append("whisper / faster_whisper")
        if not ffmpeg_bin and not has_faster_whisper:
            missing.append("ffmpeg")
        reason = (
            f"Optional STT runtime not installed ({', '.join(missing)} missing). "
            "Simulated text-turn mode remains active."
        )

    return {
        "provider": "WHISPER_LOCAL",
        "available": runtime_ready,
        "supportedLanguages": list(SUPPORTED_STT_LANGUAGES),
        "configuredModel": configured_model,
        "runtimeChecks": {
            "whisperPackage": has_whisper_pkg,
            "fasterWhisperPackage": has_faster_whisper,
            "whisperCli": whisper_bin is not None,
            "ffmpeg": ffmpeg_bin is not None,
        },
        "reason": reason,
    }


def transcribe_audio(
    *,
    language: str,
    audio_base64: str | None = None,
    simulated_transcript: str | None = None,
) -> dict[str, Any]:
    """Capability-gated STT transcription entrypoint supporting English (en) and Tamil (ta)."""
    normalized_lang = language.lower().strip()
    if normalized_lang not in SUPPORTED_STT_LANGUAGES:
        return {
            "ok": False,
            "status": "UNSUPPORTED_LANGUAGE",
            "language": normalized_lang,
            "transcript": None,
            "message": f"Unsupported STT language '{language}'. Supported: en, ta.",
        }

    caps = get_stt_capabilities()
    if simulated_transcript is not None and not audio_base64:
        return {
            "ok": True,
            "status": "SIMULATED_TRANSCRIPT",
            "provider": "SIMULATED",
            "language": normalized_lang,
            "transcript": simulated_transcript.strip(),
            "capabilities": caps,
        }

    if not caps["available"]:
        return {
            "ok": False,
            "status": "RUNTIME_UNAVAILABLE",
            "provider": caps["provider"],
            "language": normalized_lang,
            "transcript": None,
            "message": caps["reason"],
            "capabilities": caps,
        }

    # Even if optional packages exist on a host, real binary audio decoding requires explicit opt-in activation.
    return {
        "ok": False,
        "status": "NOT_ENABLED_IN_STAGE6",
        "provider": caps["provider"],
        "language": normalized_lang,
        "transcript": None,
        "message": "Whisper runtime detected, but raw audio decoding is disabled in Stage 6 simulated-only mode.",
        "capabilities": caps,
    }
