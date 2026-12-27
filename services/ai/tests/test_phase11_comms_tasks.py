from app.worker.celery_app import celery_app
from app.worker.comms_tasks import (
    compute_exponential_backoff_seconds,
    dispatch_outbound_comms,
    record_comms_dead_letter,
    run_voice_recording_cleanup,
)


def test_celery_comms_queues_and_recording_cleanup_schedule() -> None:
    routes = celery_app.conf.task_routes
    assert routes["estateai.comms.dispatch_outbound"] == {"queue": "comms_outbound"}
    assert routes["estateai.comms.dead_letter"] == {"queue": "comms_dlq"}
    assert "cleanup-expired-voice-recordings-daily" in celery_app.conf.beat_schedule


def test_comms_tasks_stay_simulated_and_compute_exponential_backoff() -> None:
    assert compute_exponential_backoff_seconds(0) == 60
    assert compute_exponential_backoff_seconds(2) == 240

    sim_res = dispatch_outbound_comms({"channel": "WHATSAPP", "mode": "SIMULATED"})
    assert sim_res["ok"] is True
    assert sim_res["simulatedOnly"] is True

    live_res = dispatch_outbound_comms({"channel": "WHATSAPP", "mode": "CLOUD_API"})
    assert live_res["ok"] is False

    dlq_res = record_comms_dead_letter({"channel": "EMAIL", "idempotencyKey": "k-1"})
    assert dlq_res["queued"] == "comms_dlq"


def test_voice_recording_cleanup_calls_signed_internal_endpoint() -> None:
    captured: dict[str, object] = {}

    class DummyResponse:
        status_code = 200

        def json(self) -> dict[str, object]:
            return {"ok": True, "data": {"purgedCount": 2}}

    def fake_post(url: str, *, content: str, headers: dict[str, str], timeout: float) -> DummyResponse:
        captured["url"] = url
        captured["headers"] = headers
        return DummyResponse()

    res = run_voice_recording_cleanup(worker_id="beat-test", http_post=fake_post)  # type: ignore[arg-type]
    assert res["ok"] is True
    assert res["result"] == {"purgedCount": 2}
    assert str(captured["url"]).endswith("/api/v1/voice/internal/cleanup-recordings")
    assert "X-Service-Signature" in captured["headers"]  # type: ignore[operator]
