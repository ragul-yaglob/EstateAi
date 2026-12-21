import { beforeEach, describe, expect, it, vi } from "vitest";
import { verifyInternalServiceSignature, signInternalServiceRequest } from "@/server/security/crypto";
import { emitAutomationEvent } from "@/server/workflows/events";

describe("Stage 7 Phase 3 — Transactional Event Idempotency & Worker HMAC Auth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses PostgreSQL ON CONFLICT DO NOTHING via $queryRaw when idempotencyKey is supplied", async () => {
    const queryRaw = vi.fn().mockResolvedValueOnce([{ id: "evt-uuid-1" }]).mockResolvedValueOnce([]);
    const createFn = vi.fn();
    const fakeTx = {
      $queryRaw: queryRaw,
      automationEvent: { create: createFn },
    } as never;

    const first = await emitAutomationEvent(fakeTx, {
      companyId: "00000000-0000-0000-0000-0000000000aa",
      eventType: "whatsapp.message_received",
      aggregateType: "conversation",
      aggregateId: "00000000-0000-0000-0000-0000000000c1",
      idempotencyKey: "wa:in:ext_msg_1",
      payload: { leadId: "l1" },
    });
    expect(first).toEqual({ created: true, eventId: "evt-uuid-1" });
    expect(createFn).not.toHaveBeenCalled();

    const duplicate = await emitAutomationEvent(fakeTx, {
      companyId: "00000000-0000-0000-0000-0000000000aa",
      eventType: "whatsapp.message_received",
      aggregateType: "conversation",
      aggregateId: "00000000-0000-0000-0000-0000000000c1",
      idempotencyKey: "wa:in:ext_msg_1",
      payload: { leadId: "l1" },
    });
    expect(duplicate).toEqual({ created: false, eventId: null });
  });

  it("verifies Python Celery worker HMAC headers and rejects tampered or expired payloads", () => {
    const workerScope = "internal-workflow-worker";
    const body = JSON.stringify({ workerId: "celery-w1" });
    const now = Math.floor(Date.now() / 1000);
    const signed = signInternalServiceRequest(workerScope, body, now);

    expect(
      verifyInternalServiceSignature({
        companyId: workerScope,
        body,
        timestamp: signed.timestamp,
        signature: signed.signature,
        nowSeconds: now,
      })
    ).toBe(true);

    expect(
      verifyInternalServiceSignature({
        companyId: workerScope,
        body: JSON.stringify({ workerId: "tampered" }),
        timestamp: signed.timestamp,
        signature: signed.signature,
        nowSeconds: now,
      })
    ).toBe(false);

    expect(
      verifyInternalServiceSignature({
        companyId: workerScope,
        body,
        timestamp: String(now - 120),
        signature: signed.signature,
        maxAgeSeconds: 60,
        nowSeconds: now,
      })
    ).toBe(false);
  });
});
