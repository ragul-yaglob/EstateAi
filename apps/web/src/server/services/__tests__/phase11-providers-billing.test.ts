import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetServerEnvCacheForTest } from "@/lib/env";
import {
  decryptSecret,
  encryptSecret,
  rotateEncryptedSecret,
  signInternalServiceRequest,
} from "@/server/security/crypto";
import {
  enforceWebhookRateLimit,
  resetLocalRateLimitFallbackForTest,
  setRateLimitCounterForTest,
} from "@/server/security/rate-limit";
import {
  verifyHmacSha256Signature,
  verifyWebhookTimestamp,
} from "@/server/security/webhook-security";
import { AuthContext } from "@/server/security/rbac";
import { SimulatedWhatsAppProvider, MetaCloudWhatsAppProvider } from "@/server/whatsapp/provider";
import { dispatchTransactionalAuthEmail, refreshOAuthAccessToken } from "@/server/email/provider";
import { ExotelVoiceProvider, verifyExotelWebhookSignature } from "@/server/voice/provider";
import { SimulatedBillingProvider, verifyBillingWebhookSignature } from "@/server/billing/provider";

const mocks = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    company: {
      findUnique: vi.fn().mockResolvedValue({ id: "company-1", name: "Tenant One", slug: "tenant-one" }),
    },
    integration: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn(),
    },
    usageMeterRecord: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    communicationDlqItem: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    webhookEvent: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    communicationLog: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    emailSuppression: {
      upsert: vi.fn(),
    },
    lead: {
      updateMany: vi.fn(),
    },
    leadActivity: {
      create: vi.fn(),
    },
    subscriptionPlan: {
      findUnique: vi.fn(),
    },
    tenantSubscription: {
      upsert: vi.fn(),
    },
    billingInvoice: {
      create: vi.fn(),
    },
    paymentTransaction: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    billingRefund: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    voiceCallLog: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  };
  return {
    tx,
    prisma: {
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    },
  };
});

vi.mock("@/server/db/prisma", () => ({
  prisma: mocks.prisma,
  applyTenantContext: vi.fn().mockResolvedValue(undefined),
  runInTenantTransaction: vi.fn(
    async (_companyId: string | null, _isSuperAdmin: boolean, cb: (client: typeof mocks.tx) => Promise<unknown>) =>
      cb(mocks.tx)
  ),
}));

vi.mock("@/server/services/audit.service", () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

import { verifyWebhookChallenge } from "@/server/services/whatsapp.service";
import { ingestSignedEmailWebhook, processNormalizedEmailEvents } from "@/server/services/email.service";
import {
  checkAndConsumeCommunicationQuota,
  retryCommunicationDlqItem,
  rotateTenantIntegrationSecrets,
} from "@/server/services/provider-infra.service";
import {
  createBillingRefund,
  createSimulatedBillingCheckout,
  ingestSignedBillingWebhook,
} from "@/server/services/billing.service";
import { POST as postCleanupRecordings } from "@/app/api/v1/voice/internal/cleanup-recordings/route";

const ORIGINAL_ENV = { ...process.env };
const adminCtx: AuthContext = {
  userId: "user-admin-1",
  companyId: "company-1",
  companyName: "Tenant One",
  companySlug: "tenant-one",
  email: "admin@tenant1.test",
  fullName: "Admin One",
  role: "COMPANY_OWNER",
  sessionId: "sess-1",
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  resetServerEnvCacheForTest();
  setRateLimitCounterForTest(null);
  resetLocalRateLimitFallbackForTest();
});

describe("Phase 11 external provider & billing architecture", () => {
  it("supports versioned AES-256-GCM key rotation with ENCRYPTION_MASTER_KEY_PREVIOUS", async () => {
    const keyA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const keyB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    vi.stubEnv("ENCRYPTION_MASTER_KEY", keyA);
    resetServerEnvCacheForTest();
    const cipherUnderA = encryptSecret(JSON.stringify({ accessToken: "secret-token-1" }));
    expect(cipherUnderA.startsWith("v1.")).toBe(true);

    vi.stubEnv("ENCRYPTION_MASTER_KEY", keyB);
    vi.stubEnv("ENCRYPTION_MASTER_KEY_PREVIOUS", keyA);
    resetServerEnvCacheForTest();

    expect(JSON.parse(decryptSecret(cipherUnderA))).toEqual({ accessToken: "secret-token-1" });
    const cipherUnderB = rotateEncryptedSecret(cipherUnderA);
    expect(cipherUnderB).not.toBe(cipherUnderA);

    mocks.tx.integration.findMany.mockResolvedValue([
      { id: "integ-1", channel: "WHATSAPP", credentialsEnc: cipherUnderA },
    ]);
    const rotated = await rotateTenantIntegrationSecrets(adminCtx);
    expect(rotated.rotatedCount).toBe(1);
    expect(mocks.tx.integration.update).toHaveBeenCalledTimes(1);

    vi.stubEnv("ENCRYPTION_MASTER_KEY_PREVIOUS", "");
    resetServerEnvCacheForTest();
    expect(JSON.parse(decryptSecret(cipherUnderB))).toEqual({ accessToken: "secret-token-1" });
    vi.unstubAllEnvs();
  });

  it("enforces NOBYPASSRLS webhook lookup GUC and rejects SUSPENDED tenants on email webhook", async () => {
    mocks.tx.integration.findMany.mockResolvedValue([]);
    await expect(
      verifyWebhookChallenge({ mode: "subscribe", token: "bad-token", challenge: "123" })
    ).rejects.toThrow();
    expect(mocks.tx.$executeRaw).toHaveBeenCalled();

    const sig = crypto.createHmac("sha256", "whsec").update('{"companyId":"company-1"}').digest("hex");
    mocks.tx.integration.findFirst.mockResolvedValue({
      id: "integ-email-1",
      credentialsEnc: null,
      company: { id: "company-1", name: "Suspended Co", status: "SUSPENDED" },
    });
    await expect(
      ingestSignedEmailWebhook('{"companyId":"company-1"}', sig)
    ).rejects.toThrow(/Email integration not configured/);
  });

  it("validates webhook replay timestamp tolerance (300s), signatures, and rate limiting", async () => {
    const now = 1_700_000_000;
    expect(verifyWebhookTimestamp(String(now - 100), 300, now).valid).toBe(true);
    expect(verifyWebhookTimestamp(String(now - 301), 300, now).valid).toBe(false);

    const payload = JSON.stringify({ event: "test" });
    const secret = "webhook-secret-123";
    const sig = crypto.createHmac("sha256", secret).update(payload).digest("hex");
    expect(verifyHmacSha256Signature({ payload, signatureHeader: sig, secret })).toBe(true);
    expect(verifyExotelWebhookSignature({ rawBody: payload, signatureHeader: sig, webhookSecret: secret })).toBe(true);
    expect(verifyBillingWebhookSignature({ rawBody: payload, signatureHeader: sig, secret })).toBe(true);

    setRateLimitCounterForTest(async () => 301);
    const limited = await enforceWebhookRateLimit({
      channel: "billing",
      request: new NextRequest("https://app.example.com/api/v1/webhooks/billing", { method: "POST" }),
      requestId: "req_wh_1",
      ipLimit: 300,
    });
    expect(limited?.status).toBe(429);
  });

  it("records COMPLAINT email suppression on provider spam complaint webhook", async () => {
    mocks.tx.webhookEvent.findUnique.mockResolvedValue(null);
    mocks.tx.webhookEvent.create.mockResolvedValue({ id: "wh-1" });
    mocks.tx.communicationLog.findFirst.mockResolvedValue({
      id: "log-1",
      toEmail: "Lead@Example.COM",
      leadId: "lead-1",
    });

    await processNormalizedEmailEvents({
      companyId: "company-1",
      companyName: "Tenant One",
      rawPayloadHash: "hash-1",
      payload: {
        events: [{ kind: "STATUS", externalEventId: "evt-spam-1", providerMessageId: "msg-1", status: "complained" }],
      },
    });

    expect(mocks.tx.emailSuppression.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ email: "lead@example.com", reason: "COMPLAINT" }),
      })
    );
  });

  it("supports WhatsApp media in SIMULATED mode and safe MetaCloud reconciliation", async () => {
    const sim = new SimulatedWhatsAppProvider();
    const up = await sim.uploadMedia({ mimeType: "image/jpeg", sizeBytes: 1024, filename: "villa.jpg" });
    expect(up.ok).toBe(true);
    const sent = await sim.sendMediaMessage({
      to: "+919876543210",
      mediaType: "image",
      mediaIdOrUrl: up.mediaId!,
    });
    expect(sent.providerMessageId).toContain("wamid.sim_media_");

    const meta = new MetaCloudWhatsAppProvider({ phoneNumberId: "123", accessToken: "tok" });
    const rec = await meta.reconcileByIdempotencyKey("idem-1");
    expect(rec.resolved).toBe(false);
  });

  it("refreshes OAuth tokens securely and keeps auth email dispatch SIMULATED by default", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600 }),
    }) as unknown as typeof fetch;

    const refreshed = await refreshOAuthAccessToken({
      provider: "GMAIL_API",
      refreshToken: "old-refresh",
      clientId: "cid",
      clientSecret: "csec",
      fetchFn: mockFetch,
    });
    expect(refreshed.ok).toBe(true);
    expect(JSON.parse(decryptSecret(refreshed.encryptedCredentials!))).toEqual({
      oauthAccessToken: "new-access",
      oauthRefreshToken: "new-refresh",
    });

    const authDispatch = await dispatchTransactionalAuthEmail({
      kind: "INVITATION",
      toEmail: "invitee@example.com",
      subject: "Invite",
      bodyText: "Accept link",
    });
    expect(authDispatch).toMatchObject({ mode: "SIMULATED", dispatched: false });
  });

  it("keeps ExotelVoiceProvider disabled by default and purges only expired voice recordings", async () => {
    const exotel = new ExotelVoiceProvider({ accountSid: "sid", apiKey: "key", callerId: "+911234567890" });
    expect(exotel.isEnabled).toBe(false);
    const callRes = await exotel.initiateOutboundCall({ toNumber: "+919876543210", language: "en" });
    expect(callRes.ok).toBe(false);

    const body = JSON.stringify({ workerId: "beat-1" });
    const { timestamp, signature } = signInternalServiceRequest("platform", body);
    mocks.tx.voiceCallLog.findMany.mockResolvedValue([{ id: "call-expired-1", companyId: "company-1" }]);
    const req = new NextRequest("http://localhost:3000/api/v1/voice/internal/cleanup-recordings", {
      method: "POST",
      headers: {
        "x-company-id": "platform",
        "x-service-timestamp": timestamp,
        "x-service-signature": signature,
      },
      body,
    });
    const res = await postCleanupRecordings(req);
    expect(res.status).toBe(200);
    expect(mocks.tx.voiceCallLog.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["call-expired-1"] } },
      data: { recordingStorageKey: null },
    });
  });

  it("enforces billing idempotency, duplicate payment/webhook rejection, refunds, quotas, and DLQ retries", async () => {
    const simBilling = new SimulatedBillingProvider();
    expect(simBilling.mode).toBe("SIMULATED");

    // Duplicate checkout idempotency returns deduplicated: true
    mocks.tx.paymentTransaction.findUnique.mockResolvedValueOnce({ id: "pay-existing", status: "SUCCEEDED" });
    const dupCheckout = await createSimulatedBillingCheckout(adminCtx, {
      planId: "plan-1",
      idempotencyKey: "idem-checkout-1",
    });
    expect(dupCheckout.deduplicated).toBe(true);

    // Refund validation
    mocks.tx.billingRefund.findUnique.mockResolvedValue(null);
    mocks.tx.paymentTransaction.findFirst.mockResolvedValue({
      id: "pay-1",
      amountMinor: 1000,
      currency: "INR",
      providerMode: "SIMULATED",
      externalPaymentId: "pay.sim_1",
    });
    mocks.tx.billingRefund.create.mockResolvedValue({ id: "ref-1", status: "SUCCEEDED" });
    const refundRes = await createBillingRefund(adminCtx, {
      paymentTransactionId: "pay-1",
      amountMinor: 500,
      idempotencyKey: "idem-refund-1",
    });
    expect(refundRes.deduplicated).toBe(false);

    // Signed billing webhook duplicate check
    const whBody = JSON.stringify({ companyId: "company-1", externalEventId: "evt-1", eventType: "payment.succeeded" });
    const whSig = crypto.createHmac("sha256", "whsec").update(whBody).digest("hex");
    mocks.tx.webhookEvent.findUnique.mockResolvedValueOnce({ id: "existing-wh" });
    const dupWh = await ingestSignedBillingWebhook({
      rawBody: whBody,
      signatureHeader: whSig,
      timestampHeader: String(Math.floor(Date.now() / 1000)),
      webhookSecret: "whsec",
    });
    expect(dupWh.duplicate).toBe(true);

    // Daily quota enforcement (429)
    mocks.tx.usageMeterRecord.findUnique.mockResolvedValueOnce({ count: 1000, costMinor: 80000 });
    await expect(
      checkAndConsumeCommunicationQuota(mocks.tx as never, {
        companyId: "company-1",
        channel: "WHATSAPP",
        dailyLimit: 1000,
      })
    ).rejects.toThrow(/quota exceeded/i);

    // DLQ max-retry enforcement
    mocks.tx.communicationDlqItem.findFirst.mockResolvedValueOnce({
      id: "dlq-1",
      channel: "EMAIL",
      retryCount: 3,
      maxRetries: 3,
    });
    await expect(retryCommunicationDlqItem(adminCtx, "dlq-1")).rejects.toThrow(/Maximum retries/);
  });
});
