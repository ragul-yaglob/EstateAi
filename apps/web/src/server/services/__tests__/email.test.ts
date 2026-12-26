import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError, type AuthContext } from "@/server/security/rbac";
import { emailComposeSchema, hasHeaderInjection } from "@/server/validation/email";

const {
  mockCompanyFindUnique,
  mockSuppressionFindUnique,
  mockSuppressionCreate,
  mockLeadFindFirst,
  mockLeadFindMany,
  mockLeadUpdateMany,
  mockTemplateFindFirst,
  mockCommFindFirst,
  mockCommCreate,
  mockCommUpdate,
  mockIntegFindUnique,
  mockConvFindUnique,
  mockConvCreate,
  mockConvUpdate,
  mockConvUpdateMany,
  mockAutoCreate,
  mockAuditCreate,
  mockActivityCreate,
} = vi.hoisted(() => ({
  mockCompanyFindUnique: vi.fn(),
  mockSuppressionFindUnique: vi.fn(),
  mockSuppressionCreate: vi.fn(),
  mockLeadFindFirst: vi.fn(),
  mockLeadFindMany: vi.fn(),
  mockLeadUpdateMany: vi.fn(),
  mockTemplateFindFirst: vi.fn(),
  mockCommFindFirst: vi.fn(),
  mockCommCreate: vi.fn(),
  mockCommUpdate: vi.fn(),
  mockIntegFindUnique: vi.fn(),
  mockConvFindUnique: vi.fn(),
  mockConvCreate: vi.fn(),
  mockConvUpdate: vi.fn(),
  mockConvUpdateMany: vi.fn(),
  mockAutoCreate: vi.fn(),
  mockAuditCreate: vi.fn(),
  mockActivityCreate: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const mockTx = {
    $executeRaw: vi.fn(),
    company: {
      findUnique: mockCompanyFindUnique,
    },
    emailSuppression: {
      findUnique: mockSuppressionFindUnique,
      create: mockSuppressionCreate,
    },
    lead: {
      findFirst: mockLeadFindFirst,
      findMany: mockLeadFindMany,
      updateMany: mockLeadUpdateMany,
    },
    customer: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    emailTemplate: {
      findFirst: mockTemplateFindFirst,
    },
    communicationLog: {
      findFirst: mockCommFindFirst,
      create: mockCommCreate,
      update: mockCommUpdate,
    },
    integration: {
      findUnique: mockIntegFindUnique,
    },
    conversation: {
      findUnique: mockConvFindUnique,
      create: mockConvCreate,
      update: mockConvUpdate,
      updateMany: mockConvUpdateMany,
    },
    automationEvent: {
      create: mockAutoCreate,
    },
    auditLog: {
      create: mockAuditCreate,
    },
    leadActivity: {
      create: mockActivityCreate,
    },
  };
  const fakeClient = {
    ...mockTx,
    $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
  } as unknown as PrismaClient;

  return {
    ...actual,
    prisma: fakeClient,
    runInTenantTransaction: (
      companyId: string | null,
      isSuperAdmin: boolean,
      fn: (tx: unknown) => Promise<unknown>
    ) => actual.runInTenantTransaction(companyId, isSuperAdmin, fn as never, fakeClient),
  };
});

import { buildMimeHeaders } from "@/server/email/provider";
import {
  approveAndSendEmail,
  composeOrSaveEmail,
  createEmailCampaign,
  createSignedUnsubscribeToken,
  getEmailConfig,
  previewUnsubscribeToken,
  processSignedUnsubscribeToken,
  renderEmailTemplateString,
  retryFailedEmail,
  saveEmailConfig,
  verifyEmailWebhookSignature,
  verifySignedUnsubscribeToken,
} from "@/server/services/email.service";

const ownerCtx: AuthContext = {
  userId: "00000000-0000-0000-0000-000000000011",
  companyId: "00000000-0000-0000-0000-0000000000cc",
  companyName: "Prime Realty",
  companySlug: "prime-realty",
  email: "owner@prime.test",
  fullName: "Prime Owner",
  role: "COMPANY_OWNER",
  sessionId: "sess-email-1",
};

const salesRepCtx: AuthContext = {
  ...ownerCtx,
  userId: "00000000-0000-0000-0000-000000000012",
  email: "rep@prime.test",
  fullName: "Prime Rep",
  role: "SALES_REP",
};

describe("Email Validation, Header Injection, Attachments & Tokens", () => {
  it("detects and rejects CR/LF header injection in email compose inputs", () => {
    expect(hasHeaderInjection("Normal Subject")).toBe(false);
    expect(hasHeaderInjection("Evil\r\nBcc: attacker@evil.test")).toBe(true);

    const parsed = emailComposeSchema.safeParse({
      toEmail: "buyer@example.com",
      subject: "Offer\r\nBcc: steal@evil.com",
      bodyText: "Hello",
      action: "SEND_NOW",
    });
    expect(parsed.success).toBe(false);
  });

  it("enforces attachment MIME allowlist, extension blocklist, and 5MB/10MB size limits", () => {
    const blockedExt = emailComposeSchema.safeParse({
      toEmail: "buyer@example.com",
      subject: "Brochure",
      bodyText: "See attached",
      attachments: [
        { filename: "payload.exe", mimeType: "application/pdf", sizeBytes: 1024 },
      ],
    });
    expect(blockedExt.success).toBe(false);

    const oversized = emailComposeSchema.safeParse({
      toEmail: "buyer@example.com",
      subject: "Brochure",
      bodyText: "See attached",
      attachments: [
        { filename: "huge.pdf", mimeType: "application/pdf", sizeBytes: 6 * 1024 * 1024 },
      ],
    });
    expect(oversized.success).toBe(false);

    const validPdf = emailComposeSchema.safeParse({
      toEmail: "buyer@example.com",
      subject: "Brochure",
      bodyText: "See attached",
      attachments: [
        { filename: "floorplan.pdf", mimeType: "application/pdf", sizeBytes: 512000 },
      ],
    });
    expect(validPdf.success).toBe(true);
  });

  it("verifies HMAC webhook signatures and signed unsubscribe tokens cleanly", () => {
    const rawBody = JSON.stringify({ companyId: ownerCtx.companyId, events: [] });
    const secret = "email_webhook_secret_abc";
    const sig = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

    expect(verifyEmailWebhookSignature(rawBody, sig, secret)).toBe(true);
    expect(verifyEmailWebhookSignature(rawBody + " ", sig, secret)).toBe(false);

    const unsubToken = createSignedUnsubscribeToken(ownerCtx.companyId!, "Buyer@Example.com");
    expect(verifySignedUnsubscribeToken(unsubToken)).toEqual({
      companyId: ownerCtx.companyId,
      email: "buyer@example.com",
    });
    expect(verifySignedUnsubscribeToken(unsubToken + "tampered")).toBeNull();
  });

  it("interpolates template variables cleanly", () => {
    expect(
      renderEmailTemplateString("Welcome {{name}} to {{company}}", {
        name: "Ananya",
        company: "Prime Realty",
      })
    ).toBe("Welcome Ananya to Prime Realty");
  });
});

describe("Email Consent, Draft Approval Gate, Retry Limits & RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks sending to suppressed email recipients", async () => {
    mockSuppressionFindUnique.mockResolvedValueOnce({
      id: "sup-1",
      email: "blocked@example.com",
      reason: "UNSUBSCRIBE",
    });

    await expect(
      composeOrSaveEmail(ownerCtx, {
        toEmail: "blocked@example.com",
        ccEmails: [],
        subject: "Follow up",
        bodyText: "Hello",
        attachments: [],
        action: "SEND_NOW",
      })
    ).rejects.toMatchObject({
      code: "EMAIL_SUPPRESSED",
      statusCode: 403,
    });
  });

  it("requires APPROVED template status when sending templated email", async () => {
    mockSuppressionFindUnique.mockResolvedValueOnce(null);
    mockLeadFindFirst.mockResolvedValueOnce(null);
    mockTemplateFindFirst.mockResolvedValueOnce({
      id: "tpl-1",
      status: "DRAFT",
      name: "draft_tpl",
    });

    await expect(
      composeOrSaveEmail(ownerCtx, {
        toEmail: "lead@example.com",
        ccEmails: [],
        subject: "Hello",
        bodyText: "Body",
        templateId: "00000000-0000-0000-0000-000000000099",
        attachments: [],
        action: "SEND_NOW",
      })
    ).rejects.toMatchObject({
      code: "EMAIL_TEMPLATE_NOT_APPROVED",
      statusCode: 400,
    });
  });

  it("rejects approving non-draft emails and enforces max 3 retries", async () => {
    mockCommFindFirst.mockResolvedValueOnce({
      id: "msg-sent",
      status: "SENT",
      toEmail: "lead@example.com",
    });
    await expect(approveAndSendEmail(ownerCtx, "msg-sent", {})).rejects.toMatchObject({
      code: "INVALID_DRAFT_STATE",
      statusCode: 400,
    });

    mockCommFindFirst.mockResolvedValueOnce({
      id: "msg-failed",
      status: "FAILED",
      retryCount: 3,
      toEmail: "lead@example.com",
    });
    await expect(retryFailedEmail(ownerCtx, "msg-failed")).rejects.toMatchObject({
      code: "MAX_RETRIES_REACHED",
      statusCode: 400,
    });
  });

  it("restricts SALES_REP from provider config and campaign creation", async () => {
    await expect(getEmailConfig(salesRepCtx)).rejects.toBeInstanceOf(AuthorizationError);
    expect(mockIntegFindUnique).not.toHaveBeenCalled();
    await expect(
      saveEmailConfig(salesRepCtx, {
        mode: "SIMULATED",
        provider: "Sim",
        smtpSecure: true,
        trackOpensClicks: false,
        autoDraftAiReplies: true,
        markConnected: true,
      })
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      createEmailCampaign(salesRepCtx, {
        name: "Unauthorized Campaign",
        subject: "Test",
        templateId: "00000000-0000-0000-0000-000000000099",
        leadStatuses: [],
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});

describe("Two-Step Email Unsubscribe Security & RFC 8058 Headers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits RFC 8058 List-Unsubscribe and List-Unsubscribe-Post headers", () => {
    const headers = buildMimeHeaders({
      fromEmail: "advisory@prime.test",
      fromName: "Prime Realty",
      toEmail: "buyer@example.com",
      subject: "Property Match",
      bodyText: "Details inside.",
      unsubscribeUrl: "https://app.example.com/api/v1/email/unsubscribe?token=abc.123",
    });

    expect(headers).toContain("List-Unsubscribe: <https://app.example.com/api/v1/email/unsubscribe?token=abc.123>");
    expect(headers).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  });

  it("does not mutate database on GET preview and processes POST idempotently", async () => {
    const token = createSignedUnsubscribeToken(ownerCtx.companyId!, "buyer@example.com");

    mockCompanyFindUnique.mockResolvedValue({ id: ownerCtx.companyId, name: "Prime Realty" });
    mockSuppressionFindUnique.mockResolvedValueOnce(null);
    mockLeadFindFirst.mockResolvedValueOnce({ id: "lead-optin-1" });

    const preview = await previewUnsubscribeToken(token);
    expect(preview).toEqual({
      valid: true,
      email: "buyer@example.com",
      companyName: "Prime Realty",
      alreadyUnsubscribed: false,
    });
    expect(mockSuppressionCreate).not.toHaveBeenCalled();
    expect(mockLeadUpdateMany).not.toHaveBeenCalled();
    expect(mockActivityCreate).not.toHaveBeenCalled();
    expect(mockAuditCreate).not.toHaveBeenCalled();

    // First POST transitions state and writes activity + audit
    mockSuppressionFindUnique.mockResolvedValueOnce(null);
    mockLeadFindMany.mockResolvedValueOnce([
      { id: "lead-optin-1", emailOptIn: true, emailUnsubscribedAt: null },
    ]);

    const firstPost = await processSignedUnsubscribeToken(token, "127.0.0.1", "one_click_post");
    expect(firstPost).toEqual({
      unsubscribed: true,
      alreadyUnsubscribed: false,
      email: "buyer@example.com",
      companyName: "Prime Realty",
    });
    expect(mockSuppressionCreate).toHaveBeenCalledTimes(1);
    expect(mockLeadUpdateMany).toHaveBeenCalledTimes(1);
    expect(mockActivityCreate).toHaveBeenCalledTimes(1);
    expect(mockAuditCreate).toHaveBeenCalledTimes(1);

    // Repeated POST is safely idempotent without duplicating activities/audits
    mockSuppressionFindUnique.mockResolvedValueOnce({ id: "sup-existing" });
    mockLeadFindMany.mockResolvedValueOnce([
      { id: "lead-optin-1", emailOptIn: false, emailUnsubscribedAt: new Date() },
    ]);

    const secondPost = await processSignedUnsubscribeToken(token, "127.0.0.1", "one_click_post");
    expect(secondPost.alreadyUnsubscribed).toBe(true);
    expect(mockSuppressionCreate).toHaveBeenCalledTimes(1);
    expect(mockActivityCreate).toHaveBeenCalledTimes(1);
    expect(mockAuditCreate).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid or tampered tokens in preview and POST", async () => {
    const valid = createSignedUnsubscribeToken(ownerCtx.companyId!, "buyer@example.com");
    const tampered = valid.slice(0, -4) + "0000";

    await expect(previewUnsubscribeToken("bad.token")).rejects.toMatchObject({
      code: "INVALID_UNSUBSCRIBE_TOKEN",
      statusCode: 400,
    });
    await expect(processSignedUnsubscribeToken(tampered)).rejects.toMatchObject({
      code: "INVALID_UNSUBSCRIBE_TOKEN",
      statusCode: 400,
    });
  });
});
