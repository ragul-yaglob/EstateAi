import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError, type AuthContext } from "@/server/security/rbac";

const {
  mockConvFindFirst,
  mockConvFindMany,
  mockConvCount,
  mockConvUpdate,
  mockIntegFindUnique,
  mockTplFindFirst,
  mockCommCreate,
  mockAutoCreate,
  mockAuditCreate,
} = vi.hoisted(() => ({
  mockConvFindFirst: vi.fn(),
  mockConvFindMany: vi.fn(),
  mockConvCount: vi.fn(),
  mockConvUpdate: vi.fn(),
  mockIntegFindUnique: vi.fn(),
  mockTplFindFirst: vi.fn(),
  mockCommCreate: vi.fn(),
  mockAutoCreate: vi.fn(),
  mockAuditCreate: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const mockTx = {
    $executeRaw: vi.fn(),
    conversation: {
      findFirst: mockConvFindFirst,
      findMany: mockConvFindMany,
      count: mockConvCount,
      update: mockConvUpdate,
    },
    integration: {
      findUnique: mockIntegFindUnique,
    },
    whatsAppTemplate: {
      findFirst: mockTplFindFirst,
    },
    communicationLog: {
      create: mockCommCreate,
    },
    automationEvent: {
      create: mockAutoCreate,
    },
    auditLog: {
      create: mockAuditCreate,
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

import {
  getWhatsAppConfig,
  listConversations,
  parseMetaWebhookPayload,
  sendConversationMessage,
  updateConversation,
  verifyMetaWebhookSignature,
} from "@/server/services/whatsapp.service";

const companyAOwner: AuthContext = {
  userId: "00000000-0000-0000-0000-000000000001",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "owner@alpha.test",
  fullName: "Alpha Owner",
  role: "COMPANY_OWNER",
  sessionId: "sess-1",
};

const companyARep: AuthContext = {
  ...companyAOwner,
  userId: "00000000-0000-0000-0000-000000000002",
  email: "rep@alpha.test",
  fullName: "Alpha Rep",
  role: "SALES_REP",
};

describe("WhatsApp Webhook Signature & Payload Parsing", () => {
  it("validates valid X-Hub-Signature-256 and rejects tampered or malformed signatures", () => {
    const rawBody = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
    const appSecret = "test_meta_app_secret_123";
    const expectedSig =
      "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");

    expect(verifyMetaWebhookSignature(rawBody, expectedSig, appSecret)).toBe(true);
    expect(verifyMetaWebhookSignature(rawBody + " ", expectedSig, appSecret)).toBe(false);
    expect(verifyMetaWebhookSignature(rawBody, "sha256=deadbeef", appSecret)).toBe(false);
    expect(verifyMetaWebhookSignature(rawBody, null, appSecret)).toBe(false);
    expect(verifyMetaWebhookSignature(rawBody, expectedSig, "")).toBe(false);
  });

  it("normalizes inbound text messages and delivery status webhooks from Meta payloads", () => {
    const normalized = parseMetaWebhookPayload({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "100200300400" },
                contacts: [{ wa_id: "919876543210", profile: { name: "Aarav Mehta" } }],
                messages: [
                  {
                    id: "wamid.in_1",
                    from: "919876543210",
                    type: "text",
                    text: { body: "Looking for 3 BHK flat in Whitefield up to 1.5 Cr" },
                  },
                ],
                statuses: [
                  { id: "wamid.out_1", status: "delivered" },
                  {
                    id: "wamid.out_2",
                    status: "failed",
                    errors: [{ title: "Rate limit hit", message: "Message undeliverable" }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(normalized.phoneNumberId).toBe("100200300400");
    expect(normalized.messages).toEqual([
      {
        externalMessageId: "wamid.in_1",
        fromPhone: "919876543210",
        contactName: "Aarav Mehta",
        text: "Looking for 3 BHK flat in Whitefield up to 1.5 Cr",
      },
    ]);
    expect(normalized.statuses).toEqual([
      { providerMessageId: "wamid.out_1", status: "delivered", errorMessage: undefined },
      {
        providerMessageId: "wamid.out_2",
        status: "failed",
        errorMessage: "Message undeliverable",
      },
    ]);
  });
});

describe("WhatsApp Consent, 24h Window & Template Enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks outbound messages when the customer has opted out", async () => {
    mockConvFindFirst.mockResolvedValueOnce({
      id: "conv-1",
      companyId: companyAOwner.companyId,
      leadId: "lead-1",
      externalContact: "+919876543210",
      status: "OPTED_OUT",
      lastCustomerMessageAt: new Date(),
      lead: { id: "lead-1", fullName: "Opted Out Lead", whatsappOptIn: false },
    });

    await expect(
      sendConversationMessage(companyAOwner, "conv-1", {
        type: "TEXT",
        text: "Following up",
      })
    ).rejects.toMatchObject({
      code: "WHATSAPP_OPTED_OUT",
      statusCode: 403,
    });
  });

  it("blocks free-form TEXT messages outside the 24-hour customer reply window", async () => {
    const staleDate = new Date(Date.now() - 26 * 60 * 60 * 1000);
    mockConvFindFirst.mockResolvedValueOnce({
      id: "conv-2",
      companyId: companyAOwner.companyId,
      leadId: "lead-2",
      externalContact: "+919876543211",
      status: "OPEN",
      lastCustomerMessageAt: staleDate,
      lead: { id: "lead-2", fullName: "Stale Window Lead", whatsappOptIn: true },
    });

    await expect(
      sendConversationMessage(companyAOwner, "conv-2", {
        type: "TEXT",
        text: "Checking in outside window",
      })
    ).rejects.toMatchObject({
      code: "TEMPLATE_REQUIRED_OUTSIDE_WINDOW",
      statusCode: 400,
    });
  });

  it("rejects unapproved templates and dispatches APPROVED templates outside the 24h window in SIMULATED mode", async () => {
    const staleDate = new Date(Date.now() - 48 * 60 * 60 * 1000);
    mockConvFindFirst.mockResolvedValue({
      id: "conv-3",
      companyId: companyAOwner.companyId,
      leadId: "lead-3",
      externalContact: "+919876543212",
      status: "RESOLVED",
      lastCustomerMessageAt: staleDate,
      lead: { id: "lead-3", fullName: "Priya Nair", whatsappOptIn: true },
    });
    mockIntegFindUnique.mockResolvedValue({
      id: "int-1",
      companyId: companyAOwner.companyId,
      channel: "WHATSAPP",
      status: "ACTIVE",
      configJson: { mode: "SIMULATED" },
      credentialsEnc: null,
    });

    mockTplFindFirst.mockResolvedValueOnce({
      id: "tpl-draft",
      companyId: companyAOwner.companyId,
      name: "draft_tpl",
      status: "DRAFT",
      language: "en",
      bodyText: "Hi {{name}}",
      variablesJson: ["name"],
    });

    await expect(
      sendConversationMessage(companyAOwner, "conv-3", {
        type: "TEMPLATE",
        templateId: "tpl-draft",
        variables: { name: "Priya" },
      })
    ).rejects.toMatchObject({
      code: "TEMPLATE_NOT_APPROVED",
      statusCode: 400,
    });

    mockTplFindFirst.mockResolvedValueOnce({
      id: "tpl-approved",
      companyId: companyAOwner.companyId,
      name: "follow_up_reminder",
      status: "APPROVED",
      language: "en",
      bodyText: "Hi {{name}}, reminder for {{date}}.",
      variablesJson: ["name", "date"],
    });
    mockCommCreate.mockResolvedValueOnce({
      id: "msg-out-1",
      status: "SENT",
      bodyText: "Hi Priya, reminder for tomorrow.",
    });

    const sent = await sendConversationMessage(companyAOwner, "conv-3", {
      type: "TEMPLATE",
      templateId: "tpl-approved",
      variables: { name: "Priya", date: "tomorrow" },
    });

    expect(sent.providerMode).toBe("SIMULATED");
    expect(mockCommCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          templateId: "tpl-approved",
          bodyText: "Hi Priya, reminder for tomorrow.",
          direction: "OUTBOUND",
          channel: "WHATSAPP",
        }),
      })
    );
    expect(mockAutoCreate).toHaveBeenCalled();
    expect(mockAuditCreate).toHaveBeenCalled();
  });
});

describe("WhatsApp RBAC & SALES_REP Scoping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks SALES_REP from reassigning a conversation to another user", async () => {
    await expect(
      updateConversation(companyARep, "conv-1", {
        assignedToUserId: companyAOwner.userId,
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("blocks SALES_REP from reading tenant integration configuration", async () => {
    await expect(getWhatsAppConfig(companyARep)).rejects.toBeInstanceOf(AuthorizationError);
    expect(mockIntegFindUnique).not.toHaveBeenCalled();
  });

  it("scopes SALES_REP conversation listing to assigned conversations or owned leads", async () => {
    mockConvFindMany.mockResolvedValueOnce([]);
    mockConvCount.mockResolvedValueOnce(0);

    await listConversations(companyARep, {
      page: 1,
      pageSize: 20,
      unreadOnly: false,
    });

    expect(mockConvFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            {
              OR: [
                { assignedToUserId: companyARep.userId },
                { lead: { assignedToUserId: companyARep.userId } },
              ],
            },
          ]),
        },
      })
    );
  });
});
