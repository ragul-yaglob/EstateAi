import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { encryptSecret } from "@/server/security/crypto";
import { withWebhookIntegrationLookup } from "@/server/security/webhook-security";
import {
  AuthContext,
  AuthorizationError,
  assertSameTenant,
  requirePermission,
} from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { emitAutomationEvent } from "@/server/workflows/events";
import { searchHybridProperties } from "@/server/ml/hybrid-search";
import {
  assertAssigneeInCompany,
  normalizePhone,
  resolveCrmScope,
} from "@/server/services/crm-helpers";
import {
  ConversationListQuery,
  CreateTemplateInput,
  SendMessageInput,
  UpdateConversationInput,
  UpdateTemplateInput,
  WhatsAppConfigInput,
} from "@/server/validation/whatsapp";
import {
  createWhatsAppProvider,
  parseIntegrationCredentials,
} from "@/server/whatsapp/provider";
import { runAiWhatsAppAgent } from "@/server/whatsapp/ai-bridge";

const WINDOW_24H_MS = 24 * 60 * 60 * 1000;
const OPT_OUT_KEYWORDS = new Set(["stop", "unsubscribe", "opt out", "optout", "cancel", "end"]);
const OPT_IN_KEYWORDS = new Set(["start", "resume", "subscribe"]);

function isWithin24HourWindow(lastCustomerMessageAt: Date | null): boolean {
  if (!lastCustomerMessageAt) return false;
  return Date.now() - lastCustomerMessageAt.getTime() <= WINDOW_24H_MS;
}

function renderTemplateBody(bodyText: string, variables: Record<string, string> = {}): string {
  return bodyText.replace(/\{\{(\w+)\}\}/g, (_, key: string) => variables[key] ?? `{{${key}}}`);
}

function buildPhoneCandidates(rawPhone: string): { canonical: string; candidates: string[] } {
  const cleaned = normalizePhone(rawPhone) ?? rawPhone.trim();
  const digits = cleaned.replace(/\D/g, "");
  const canonical = digits.length >= 10 ? `+${digits}` : cleaned;
  const set = new Set<string>([rawPhone.trim(), cleaned]);
  if (digits) {
    set.add(digits);
    set.add(`+${digits}`);
  }
  return { canonical, candidates: Array.from(set) };
}

export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const prefix = "sha256=";
  if (!signatureHeader.startsWith(prefix)) return false;
  const receivedHex = signatureHeader.slice(prefix.length).trim();
  const expectedHex = crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");

  const a = Buffer.from(receivedHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function verifyWebhookChallenge(params: {
  mode: string | null;
  token: string | null;
  challenge: string | null;
}): Promise<string> {
  if (params.mode !== "subscribe" || !params.token || !params.challenge) {
    throw new ServiceError("INVALID_WEBHOOK_CHALLENGE", "Invalid webhook verification request.", 403);
  }

  const envVerifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  if (envVerifyToken && params.token === envVerifyToken) {
    return params.challenge;
  }

  const integrations = await withWebhookIntegrationLookup((tx) =>
    tx.integration.findMany({
      where: { channel: "WHATSAPP", credentialsEnc: { not: null } },
      select: { credentialsEnc: true },
    })
  );

  for (const integ of integrations) {
    const creds = parseIntegrationCredentials(integ.credentialsEnc);
    if (creds.verifyToken && creds.verifyToken === params.token) {
      return params.challenge;
    }
  }

  throw new ServiceError("INVALID_VERIFY_TOKEN", "Webhook verification token mismatch.", 403);
}

function formatWhatsAppConfig(
  integration: {
    status: string;
    provider: string;
    phoneNumberId: string | null;
    wabaId: string | null;
    credentialsEnc: string | null;
    configJson: Prisma.JsonValue;
    lastSyncedAt: Date | null;
  } | null
) {
  if (!integration) {
    return {
      configured: false,
      status: "DISCONNECTED",
      provider: "Meta WhatsApp Cloud API",
      mode: "SIMULATED",
      phoneNumberId: null,
      wabaId: null,
      hasAccessToken: false,
      hasAppSecret: false,
      hasVerifyToken: false,
      autoReplyEnabled: true,
      humanHandoverEnabled: true,
      lastSyncedAt: null,
    };
  }

  const creds = parseIntegrationCredentials(integration.credentialsEnc);
  const cfg = (integration.configJson ?? {}) as {
    mode?: string;
    autoReplyEnabled?: boolean;
    humanHandoverEnabled?: boolean;
  };

  return {
    configured: true,
    status: integration.status,
    provider: integration.provider,
    mode: cfg.mode ?? "SIMULATED",
    phoneNumberId: integration.phoneNumberId,
    wabaId: integration.wabaId,
    hasAccessToken: Boolean(creds.accessToken),
    hasAppSecret: Boolean(creds.appSecret),
    hasVerifyToken: Boolean(creds.verifyToken),
    autoReplyEnabled: cfg.autoReplyEnabled ?? true,
    humanHandoverEnabled: cfg.humanHandoverEnabled ?? true,
    lastSyncedAt: integration.lastSyncedAt ? integration.lastSyncedAt.toISOString() : null,
  };
}

export async function getWhatsAppConfig(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const integration = await tx.integration.findUnique({
      where: { companyId_channel: { companyId, channel: "WHATSAPP" } },
    });

    return formatWhatsAppConfig(integration);
  });
}

export async function saveWhatsAppConfig(
  ctx: AuthContext,
  input: WhatsAppConfigInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.integration.findUnique({
      where: { companyId_channel: { companyId, channel: "WHATSAPP" } },
    });
    const prevCreds = parseIntegrationCredentials(existing?.credentialsEnc ?? null);

    const nextCreds = {
      accessToken: input.accessToken || prevCreds.accessToken,
      appSecret: input.appSecret || prevCreds.appSecret,
      verifyToken: input.verifyToken || prevCreds.verifyToken,
    };

    if (input.mode === "CLOUD_API" && (!input.phoneNumberId || !nextCreds.accessToken)) {
      throw new ServiceError(
        "MISSING_CLOUD_API_CREDENTIALS",
        "Phone Number ID and Access Token are required when enabling Cloud API mode.",
        400
      );
    }

    const credentialsEnc =
      nextCreds.accessToken || nextCreds.appSecret || nextCreds.verifyToken
        ? encryptSecret(JSON.stringify(nextCreds))
        : existing?.credentialsEnc ?? null;

    const status = input.markConnected ? "CONNECTED" : "DISCONNECTED";

    const saved = await tx.integration.upsert({
      where: { companyId_channel: { companyId, channel: "WHATSAPP" } },
      create: {
        companyId,
        channel: "WHATSAPP",
        provider: input.provider,
        status,
        phoneNumberId: input.phoneNumberId ?? null,
        wabaId: input.wabaId ?? null,
        credentialsEnc,
        configJson: {
          mode: input.mode,
          autoReplyEnabled: input.autoReplyEnabled,
          humanHandoverEnabled: input.humanHandoverEnabled,
        },
        lastSyncedAt: new Date(),
      },
      update: {
        provider: input.provider,
        status,
        phoneNumberId: input.phoneNumberId ?? null,
        wabaId: input.wabaId ?? null,
        credentialsEnc,
        configJson: {
          mode: input.mode,
          autoReplyEnabled: input.autoReplyEnabled,
          humanHandoverEnabled: input.humanHandoverEnabled,
        },
        lastSyncedAt: new Date(),
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "whatsapp.config_updated",
        resourceType: "integration",
        resourceId: saved.id,
        metadata: {
          mode: input.mode,
          status: saved.status,
          autoReplyEnabled: input.autoReplyEnabled,
          humanHandoverEnabled: input.humanHandoverEnabled,
        },
        ipAddress,
      },
      tx
    );

    return formatWhatsAppConfig(saved);
  });
}

export async function listWhatsAppTemplates(ctx: AuthContext, targetCompanyId?: string) {
  const scope = resolveCrmScope(ctx, targetCompanyId);
  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    return tx.whatsAppTemplate.findMany({
      where: { companyId: scope.companyId },
      orderBy: [{ status: "asc" }, { purpose: "asc" }, { name: "asc" }],
    });
  });
}

export async function createWhatsAppTemplate(
  ctx: AuthContext,
  input: CreateTemplateInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.whatsAppTemplate.findUnique({
      where: {
        companyId_name_language: {
          companyId,
          name: input.name,
          language: input.language,
        },
      },
    });
    if (existing) {
      throw new ServiceError(
        "TEMPLATE_EXISTS",
        `Template '${input.name}' (${input.language}) already exists.`,
        409
      );
    }

    const template = await tx.whatsAppTemplate.create({
      data: {
        companyId,
        name: input.name,
        category: input.category,
        language: input.language,
        purpose: input.purpose,
        bodyText: input.bodyText,
        variablesJson: input.variables,
        status: input.status,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "whatsapp.template_created",
        resourceType: "whatsapp_template",
        resourceId: template.id,
        metadata: { name: template.name, purpose: template.purpose, status: template.status },
        ipAddress,
      },
      tx
    );

    return template;
  });
}

export async function updateWhatsAppTemplate(
  ctx: AuthContext,
  templateId: string,
  input: UpdateTemplateInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.whatsAppTemplate.findFirst({
      where: { id: templateId, companyId },
    });
    if (!existing) {
      throw new ServiceError("TEMPLATE_NOT_FOUND", "WhatsApp template not found.", 404);
    }

    const updated = await tx.whatsAppTemplate.update({
      where: { id: existing.id },
      data: {
        ...(input.bodyText !== undefined ? { bodyText: input.bodyText } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
        ...(input.variables !== undefined ? { variablesJson: input.variables } : {}),
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "whatsapp.template_updated",
        resourceType: "whatsapp_template",
        resourceId: updated.id,
        metadata: { status: updated.status },
        ipAddress,
      },
      tx
    );

    return updated;
  });
}

export async function seedDefaultWhatsAppTemplates(
  ctx: AuthContext,
  targetCompanyId?: string,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  const defaults: Array<Omit<CreateTemplateInput, "companyId">> = [
    {
      name: "welcome_message",
      category: "UTILITY",
      language: "en",
      purpose: "WELCOME",
      bodyText: "Hello {{name}}, welcome to {{company}}. Share your preferred location, budget, and BHK to get curated property options.",
      variables: ["name", "company"],
      status: "APPROVED",
    },
    {
      name: "new_lead_ack",
      category: "UTILITY",
      language: "en",
      purpose: "NEW_LEAD_ACK",
      bodyText: "Hi {{name}}, we received your property enquiry for {{location}}. Our advisor will assist you shortly.",
      variables: ["name", "location"],
      status: "APPROVED",
    },
    {
      name: "qualification_followup",
      category: "UTILITY",
      language: "en",
      purpose: "QUALIFICATION",
      bodyText: "Hi {{name}}, could you confirm your target budget and preferred move-in timeline so we can shortlist properties?",
      variables: ["name"],
      status: "APPROVED",
    },
    {
      name: "follow_up_reminder",
      category: "UTILITY",
      language: "en",
      purpose: "FOLLOW_UP_REMINDER",
      bodyText: "Reminder for {{name}}: we have your property consultation scheduled on {{date}}. Reply to confirm or reschedule.",
      variables: ["name", "date"],
      status: "APPROVED",
    },
    {
      name: "site_visit_confirm",
      category: "UTILITY",
      language: "en",
      purpose: "SITE_VISIT_CONFIRM",
      bodyText: "Your site visit for {{property}} is confirmed for {{datetime}}. Reply STOP anytime to opt out.",
      variables: ["property", "datetime"],
      status: "APPROVED",
    },
    {
      name: "human_handover_notice",
      category: "UTILITY",
      language: "en",
      purpose: "HUMAN_HANDOVER",
      bodyText: "Hi {{name}}, our senior property specialist {{advisor}} is taking over this conversation to assist you directly.",
      variables: ["name", "advisor"],
      status: "APPROVED",
    },
  ];

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    let createdCount = 0;
    for (const tpl of defaults) {
      const exists = await tx.whatsAppTemplate.findUnique({
        where: {
          companyId_name_language: {
            companyId,
            name: tpl.name,
            language: tpl.language,
          },
        },
      });
      if (!exists) {
        await tx.whatsAppTemplate.create({
          data: {
            companyId,
            name: tpl.name,
            category: tpl.category,
            language: tpl.language,
            purpose: tpl.purpose,
            bodyText: tpl.bodyText,
            variablesJson: tpl.variables,
            status: tpl.status,
          },
        });
        createdCount++;
      }
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "whatsapp.templates_seeded",
        resourceType: "whatsapp_template",
        metadata: { createdCount },
        ipAddress,
      },
      tx
    );

    return tx.whatsAppTemplate.findMany({
      where: { companyId },
      orderBy: [{ purpose: "asc" }, { name: "asc" }],
    });
  });
}

export async function listConversations(ctx: AuthContext, query: ConversationListQuery) {
  const scope = resolveCrmScope(ctx, query.companyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const clauses: Prisma.ConversationWhereInput[] = [
      { companyId: scope.companyId, channel: "WHATSAPP" },
    ];

    if (scope.scopedUserId) {
      clauses.push({
        OR: [
          { assignedToUserId: scope.scopedUserId },
          { lead: { assignedToUserId: scope.scopedUserId } },
        ],
      });
    } else if (query.assignedToUserId) {
      clauses.push({ assignedToUserId: query.assignedToUserId });
    }

    if (query.status) clauses.push({ status: query.status });
    if (query.unreadOnly) clauses.push({ unreadCount: { gt: 0 } });

    if (query.search) {
      const term = query.search.trim();
      clauses.push({
        OR: [
          { contactName: { contains: term, mode: "insensitive" } },
          { externalContact: { contains: term, mode: "insensitive" } },
          { lastMessagePreview: { contains: term, mode: "insensitive" } },
          { lead: { fullName: { contains: term, mode: "insensitive" } } },
        ],
      });
    }

    const where: Prisma.ConversationWhereInput = { AND: clauses };

    const [items, total] = await Promise.all([
      tx.conversation.findMany({
        where,
        orderBy: [{ lastMessageAt: "desc" }, { createdAt: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          lead: {
            select: {
              id: true,
              fullName: true,
              status: true,
              priority: true,
              whatsappOptIn: true,
              preferredLocation: true,
              budgetMax: true,
            },
          },
          customer: { select: { id: true, fullName: true } },
          assignedToUser: { select: { id: true, fullName: true, role: true } },
        },
      }),
      tx.conversation.count({ where }),
    ]);

    return { items, total, page: query.page, pageSize: query.pageSize, scope };
  });
}

export async function getConversationDetail(
  ctx: AuthContext,
  conversationId: string,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const conv = await tx.conversation.findFirst({
      where: {
        id: conversationId,
        companyId: scope.companyId,
        ...(scope.scopedUserId
          ? {
              OR: [
                { assignedToUserId: scope.scopedUserId },
                { lead: { assignedToUserId: scope.scopedUserId } },
              ],
            }
          : {}),
      },
      include: {
        assignedToUser: { select: { id: true, fullName: true, email: true, role: true } },
        customer: { select: { id: true, fullName: true, email: true, phone: true } },
        lead: {
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            status: true,
            priority: true,
            intent: true,
            budgetMin: true,
            budgetMax: true,
            preferredLocation: true,
            preferredPropertyType: true,
            preferredBhk: true,
            purchaseTimeline: true,
            whatsappOptIn: true,
            whatsappOptedOutAt: true,
            nextAction: true,
          },
        },
        messages: {
          orderBy: { createdAt: "asc" },
          take: 100,
          include: {
            template: { select: { id: true, name: true, purpose: true } },
          },
        },
      },
    });

    if (!conv) {
      throw new ServiceError("CONVERSATION_NOT_FOUND", "Conversation not found or access denied.", 404);
    }

    if (conv.unreadCount > 0) {
      await tx.conversation.update({
        where: { id: conv.id },
        data: { unreadCount: 0 },
      });
    }

    return {
      ...conv,
      unreadCount: 0,
      within24HourWindow: isWithin24HourWindow(conv.lastCustomerMessageAt),
    };
  });
}

export async function updateConversation(
  ctx: AuthContext,
  conversationId: string,
  input: UpdateConversationInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  if (
    scope.isSalesRep &&
    input.assignedToUserId !== undefined &&
    input.assignedToUserId !== ctx.userId
  ) {
    throw new AuthorizationError(
      "Sales representatives cannot reassign conversations to other users.",
      "FORBIDDEN_INSUFFICIENT_PERMISSION",
      403
    );
  }

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const conv = await tx.conversation.findFirst({
      where: {
        id: conversationId,
        companyId: scope.companyId,
        ...(scope.scopedUserId
          ? {
              OR: [
                { assignedToUserId: scope.scopedUserId },
                { lead: { assignedToUserId: scope.scopedUserId } },
              ],
            }
          : {}),
      },
    });

    if (!conv) {
      throw new ServiceError("CONVERSATION_NOT_FOUND", "Conversation not found or access denied.", 404);
    }

    if (input.assignedToUserId) {
      await assertAssigneeInCompany(tx, scope.companyId, input.assignedToUserId);
    }

    const updated = await tx.conversation.update({
      where: { id: conv.id },
      data: {
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.aiEnabled !== undefined ? { aiEnabled: input.aiEnabled } : {}),
        ...(input.assignedToUserId !== undefined
          ? { assignedToUserId: input.assignedToUserId }
          : {}),
        ...(input.handoverReason !== undefined ? { handoverReason: input.handoverReason } : {}),
      },
    });

    if (conv.leadId && input.assignedToUserId !== undefined) {
      await tx.lead.update({
        where: { id: conv.leadId },
        data: { assignedToUserId: input.assignedToUserId },
      });
    }

    if (conv.leadId && input.status === "HUMAN_HANDOVER" && conv.status !== "HUMAN_HANDOVER") {
      await tx.leadActivity.create({
        data: {
          companyId: scope.companyId,
          leadId: conv.leadId,
          customerId: conv.customerId,
          actorUserId: ctx.userId,
          activityType: "HUMAN_HANDOVER",
          summary: `WhatsApp conversation handed over to human (${input.handoverReason ?? "Manual handover"})`,
        },
      });
    }

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "whatsapp.conversation_updated",
        resourceType: "conversation",
        resourceId: conv.id,
        metadata: input,
        ipAddress,
      },
      tx
    );

    return updated;
  });
}

export async function sendConversationMessage(
  ctx: AuthContext,
  conversationId: string,
  input: SendMessageInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const conv = await tx.conversation.findFirst({
      where: {
        id: conversationId,
        companyId: scope.companyId,
        ...(scope.scopedUserId
          ? {
              OR: [
                { assignedToUserId: scope.scopedUserId },
                { lead: { assignedToUserId: scope.scopedUserId } },
              ],
            }
          : {}),
      },
      include: {
        lead: { select: { id: true, fullName: true, whatsappOptIn: true } },
      },
    });

    if (!conv) {
      throw new ServiceError("CONVERSATION_NOT_FOUND", "Conversation not found or access denied.", 404);
    }

    if (conv.status === "OPTED_OUT" || conv.lead?.whatsappOptIn === false) {
      throw new ServiceError(
        "WHATSAPP_OPTED_OUT",
        "Customer has opted out of WhatsApp communications.",
        403
      );
    }

    const withinWindow = isWithin24HourWindow(conv.lastCustomerMessageAt);
    if (input.type === "TEXT" && !withinWindow) {
      throw new ServiceError(
        "TEMPLATE_REQUIRED_OUTSIDE_WINDOW",
        "24-hour customer reply window is closed. Send an approved WhatsApp template instead.",
        400
      );
    }

    const integration = await tx.integration.findUnique({
      where: { companyId_channel: { companyId: scope.companyId, channel: "WHATSAPP" } },
    });
    const provider = createWhatsAppProvider(integration);

    let bodyToSend = input.text ?? "";
    let usedTemplateId: string | null = null;
    let sendResult;

    if (input.type === "TEMPLATE" && input.templateId) {
      const tpl = await tx.whatsAppTemplate.findFirst({
        where: { id: input.templateId, companyId: scope.companyId },
      });
      if (!tpl) {
        throw new ServiceError("TEMPLATE_NOT_FOUND", "Template not found.", 404);
      }
      if (tpl.status !== "APPROVED") {
        throw new ServiceError(
          "TEMPLATE_NOT_APPROVED",
          "Only APPROVED templates can be dispatched to customers.",
          400
        );
      }
      usedTemplateId = tpl.id;
      bodyToSend = renderTemplateBody(tpl.bodyText, input.variables ?? {});
      const varOrder = Array.isArray(tpl.variablesJson)
        ? (tpl.variablesJson as string[]).map((k) => input.variables?.[k] ?? "")
        : [];
      sendResult = await provider.sendTemplateMessage({
        to: conv.externalContact,
        templateName: tpl.name,
        language: tpl.language,
        renderedBody: bodyToSend,
        variables: varOrder,
      });
    } else {
      sendResult = await provider.sendTextMessage({
        to: conv.externalContact,
        body: bodyToSend,
      });
    }

    const now = new Date();
    const msg = await tx.communicationLog.create({
      data: {
        companyId: scope.companyId,
        leadId: conv.leadId,
        conversationId: conv.id,
        templateId: usedTemplateId,
        channel: "WHATSAPP",
        direction: "OUTBOUND",
        status: sendResult.status,
        providerMessageId: sendResult.providerMessageId ?? null,
        bodyText: bodyToSend,
        errorMessage: sendResult.errorMessage ?? null,
        isAiGenerated: false,
        failedAt: sendResult.status === "FAILED" ? now : null,
      },
    });

    await tx.conversation.update({
      where: { id: conv.id },
      data: {
        lastMessageAt: now,
        lastMessagePreview: bodyToSend.slice(0, 240),
        ...(conv.status === "RESOLVED" ? { status: "OPEN" } : {}),
      },
    });

    await tx.automationEvent.create({
      data: {
        companyId: scope.companyId,
        eventType: sendResult.ok ? "whatsapp.message_sent" : "whatsapp.message_failed",
        aggregateType: "conversation",
        aggregateId: conv.id,
        payloadJson: {
          messageId: msg.id,
          type: input.type,
          providerMode: provider.mode,
          status: sendResult.status,
        },
        status: sendResult.ok ? "COMPLETED" : "FAILED",
        lastError: sendResult.errorMessage ?? null,
      },
    });

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "whatsapp.message_sent",
        resourceType: "communication_log",
        resourceId: msg.id,
        metadata: { conversationId: conv.id, status: sendResult.status, type: input.type },
        ipAddress,
      },
      tx
    );

    return { message: msg, providerMode: provider.mode };
  });
}

export interface NormalizedInboundEvent {
  phoneNumberId?: string;
  messages: Array<{
    externalMessageId: string;
    fromPhone: string;
    contactName?: string;
    text: string;
  }>;
  statuses: Array<{
    providerMessageId: string;
    status: "sent" | "delivered" | "read" | "failed";
    errorMessage?: string;
  }>;
}

export function parseMetaWebhookPayload(payload: unknown): NormalizedInboundEvent {
  const root = (payload ?? {}) as {
    entry?: Array<{
      changes?: Array<{
        value?: {
          metadata?: { phone_number_id?: string };
          contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
          messages?: Array<{
            id?: string;
            from?: string;
            type?: string;
            text?: { body?: string };
          }>;
          statuses?: Array<{
            id?: string;
            status?: string;
            errors?: Array<{ title?: string; message?: string }>;
          }>;
        };
      }>;
    }>;
  };

  let phoneNumberId: string | undefined;
  const messages: NormalizedInboundEvent["messages"] = [];
  const statuses: NormalizedInboundEvent["statuses"] = [];

  for (const entry of root.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const val = change.value;
      if (!val) continue;
      if (val.metadata?.phone_number_id) {
        phoneNumberId = val.metadata.phone_number_id;
      }

      const nameMap = new Map<string, string>();
      for (const c of val.contacts ?? []) {
        if (c.wa_id && c.profile?.name) nameMap.set(c.wa_id, c.profile.name);
      }

      for (const m of val.messages ?? []) {
        const body = m.text?.body?.trim();
        if (m.id && m.from && body) {
          messages.push({
            externalMessageId: m.id,
            fromPhone: m.from,
            contactName: nameMap.get(m.from),
            text: body,
          });
        }
      }

      for (const st of val.statuses ?? []) {
        if (
          st.id &&
          (st.status === "sent" ||
            st.status === "delivered" ||
            st.status === "read" ||
            st.status === "failed")
        ) {
          statuses.push({
            providerMessageId: st.id,
            status: st.status,
            errorMessage: st.errors?.[0]?.message ?? st.errors?.[0]?.title,
          });
        }
      }
    }
  }

  return { phoneNumberId, messages, statuses };
}

export async function processNormalizedWhatsAppEvents(params: {
  companyId: string;
  companyName: string;
  rawPayloadHash: string;
  normalized: NormalizedInboundEvent;
}) {
  const { companyId, companyName, rawPayloadHash, normalized } = params;
  let processedMessages = 0;
  let duplicatesIgnored = 0;
  let updatedStatuses = 0;

  // 1. Process Delivery Status Updates idempotently
  for (const st of normalized.statuses) {
    const dedupId = `status:${st.providerMessageId}:${st.status}`;
    const result = await runInTenantTransaction(companyId, false, async (tx) => {
      const dup = await tx.webhookEvent.findUnique({
        where: {
          companyId_channel_externalEventId: {
            companyId,
            channel: "WHATSAPP",
            externalEventId: dedupId,
          },
        },
      });
      if (dup) {
        return { duplicate: true };
      }

      await tx.webhookEvent.create({
        data: {
          companyId,
          channel: "WHATSAPP",
          externalEventId: dedupId,
          eventType: `status.${st.status}`,
          payloadHash: rawPayloadHash,
          status: "PROCESSED",
        },
      });

      const now = new Date();
      const mappedStatus =
        st.status === "sent"
          ? "SENT"
          : st.status === "delivered"
            ? "DELIVERED"
            : st.status === "read"
              ? "READ"
              : "FAILED";

      await tx.communicationLog.updateMany({
        where: { companyId, providerMessageId: st.providerMessageId },
        data: {
          status: mappedStatus,
          ...(st.status === "delivered" ? { deliveredAt: now } : {}),
          ...(st.status === "read" ? { readAt: now } : {}),
          ...(st.status === "failed"
            ? { failedAt: now, errorMessage: st.errorMessage ?? "Delivery failed" }
            : {}),
        },
      });

      return { duplicate: false };
    });

    if (result.duplicate) duplicatesIgnored++;
    else updatedStatuses++;
  }

  // 2. Process Inbound Messages (CRM linking + consent + AI agent)
  for (const msg of normalized.messages) {
    const { canonical: normalizedPhone, candidates: phoneCandidates } = buildPhoneCandidates(
      msg.fromPhone
    );
    const dedupId = `msg:${msg.externalMessageId}`;

    const inboundContext = await runInTenantTransaction(companyId, false, async (tx) => {
      const dup = await tx.webhookEvent.findUnique({
        where: {
          companyId_channel_externalEventId: {
            companyId,
            channel: "WHATSAPP",
            externalEventId: dedupId,
          },
        },
      });
      if (dup) {
        return { duplicate: true as const };
      }

      await tx.webhookEvent.create({
        data: {
          companyId,
          channel: "WHATSAPP",
          externalEventId: dedupId,
          eventType: "message.inbound",
          payloadHash: rawPayloadHash,
          status: "PROCESSED",
        },
      });

      // Match existing Lead or Customer without creating duplicates (with or without leading +)
      let lead = await tx.lead.findFirst({
        where: {
          companyId,
          archivedAt: null,
          phone: { in: phoneCandidates },
        },
      });

      const customer = await tx.customer.findFirst({
        where: {
          companyId,
          archivedAt: null,
          phone: { in: phoneCandidates },
        },
      });

      if (!lead) {
        lead = await tx.lead.create({
          data: {
            companyId,
            customerId: customer?.id ?? null,
            fullName: msg.contactName ?? customer?.fullName ?? normalizedPhone,
            phone: normalizedPhone,
            email: customer?.email ?? null,
            source: "WHATSAPP",
            status: "NEW",
          },
        });
        await tx.leadActivity.create({
          data: {
            companyId,
            leadId: lead.id,
            customerId: customer?.id ?? null,
            activityType: "CREATED",
            summary: "Lead created automatically from inbound WhatsApp enquiry",
          },
        });
      }

      const now = new Date();
      const lowerText = msg.text.trim().toLowerCase();
      const isOptOut = OPT_OUT_KEYWORDS.has(lowerText);
      const isOptIn = OPT_IN_KEYWORDS.has(lowerText);

      let conv = await tx.conversation.findFirst({
        where: {
          companyId,
          channel: "WHATSAPP",
          externalContact: { in: phoneCandidates },
        },
      });

      const integration = await tx.integration.findUnique({
        where: { companyId_channel: { companyId, channel: "WHATSAPP" } },
      });
      const cfg = (integration?.configJson ?? {}) as {
        autoReplyEnabled?: boolean;
        humanHandoverEnabled?: boolean;
      };
      const defaultAiEnabled = cfg.autoReplyEnabled ?? true;

      if (!conv) {
        conv = await tx.conversation.create({
          data: {
            companyId,
            leadId: lead.id,
            customerId: customer?.id ?? lead.customerId ?? null,
            assignedToUserId: lead.assignedToUserId,
            channel: "WHATSAPP",
            externalContact: normalizedPhone,
            contactName: msg.contactName ?? lead.fullName,
            status: isOptOut ? "OPTED_OUT" : defaultAiEnabled ? "AI_HANDLING" : "OPEN",
            aiEnabled: isOptOut ? false : defaultAiEnabled,
            unreadCount: 1,
            lastCustomerMessageAt: now,
            lastMessageAt: now,
            lastMessagePreview: msg.text.slice(0, 240),
          },
        });
      } else {
        conv = await tx.conversation.update({
          where: { id: conv.id },
          data: {
            leadId: conv.leadId ?? lead.id,
            customerId: conv.customerId ?? customer?.id ?? lead.customerId ?? null,
            contactName: conv.contactName ?? msg.contactName ?? lead.fullName,
            unreadCount: { increment: 1 },
            lastCustomerMessageAt: now,
            lastMessageAt: now,
            lastMessagePreview: msg.text.slice(0, 240),
            ...(isOptOut
              ? { status: "OPTED_OUT", aiEnabled: false }
              : isOptIn
                ? { status: defaultAiEnabled ? "AI_HANDLING" : "OPEN", aiEnabled: defaultAiEnabled }
                : conv.status === "RESOLVED"
                  ? { status: conv.aiEnabled ? "AI_HANDLING" : "OPEN" }
                  : {}),
          },
        });
      }

      if (isOptOut) {
        await tx.lead.update({
          where: { id: lead.id },
          data: { whatsappOptIn: false, whatsappOptedOutAt: now },
        });
        await tx.leadActivity.create({
          data: {
            companyId,
            leadId: lead.id,
            customerId: lead.customerId,
            activityType: "WHATSAPP_OPT_OUT",
            summary: `Customer opted out via WhatsApp keyword: "${msg.text}"`,
          },
        });
      } else if (isOptIn) {
        await tx.lead.update({
          where: { id: lead.id },
          data: { whatsappOptIn: true, whatsappOptedOutAt: null },
        });
        await tx.leadActivity.create({
          data: {
            companyId,
            leadId: lead.id,
            customerId: lead.customerId,
            activityType: "WHATSAPP_OPT_IN",
            summary: `Customer opted back in via WhatsApp keyword: "${msg.text}"`,
          },
        });
      }

      await tx.communicationLog.create({
        data: {
          companyId,
          leadId: lead.id,
          conversationId: conv.id,
          channel: "WHATSAPP",
          direction: "INBOUND",
          status: "REPLIED",
          providerMessageId: msg.externalMessageId,
          bodyText: msg.text,
          repliedAt: now,
        },
      });

      if (!isOptOut) {
        await emitAutomationEvent(tx, {
          companyId,
          eventType: "whatsapp.message_received",
          aggregateType: "conversation",
          aggregateId: conv.id,
          idempotencyKey: `wa:in:${msg.externalMessageId}`,
          payload: { leadId: lead.id, conversationId: conv.id, isOptOut, isOptIn },
        });
      }

      const shouldRunAi =
        !isOptOut &&
        !isOptIn &&
        conv.aiEnabled &&
        conv.status !== "HUMAN_HANDOVER" &&
        conv.status !== "OPTED_OUT" &&
        lead.whatsappOptIn;

      const [recentMessages, hybridAvailable] = shouldRunAi
        ? await Promise.all([
            tx.communicationLog.findMany({
              where: { conversationId: conv.id },
              orderBy: { createdAt: "desc" },
              take: 8,
              select: { direction: true, bodyText: true },
            }),
            searchHybridProperties(tx, {
              companyId,
              leadId: lead.id,
              query: msg.text,
              location: lead.preferredLocation,
              propertyType: lead.preferredPropertyType,
              bhk: lead.preferredBhk,
              budgetMin: lead.budgetMin ? Number(lead.budgetMin) : null,
              budgetMax: lead.budgetMax ? Number(lead.budgetMax) : null,
              intent: lead.intent,
              limit: 15,
              strictStructuredFilters: false,
            }),
          ])
        : [[], null];
      const availableProperties = hybridAvailable ? hybridAvailable.items : [];

      return {
        duplicate: false as const,
        shouldRunAi,
        conv,
        lead,
        integration,
        recentMessages,
        availableProperties,
      };
    });

    if (inboundContext.duplicate) {
      duplicatesIgnored++;
      continue;
    }

    processedMessages++;

    // Run AI WhatsApp Agent outside the initial DB lock, then persist validated updates inside a fresh tenant transaction
    if (inboundContext.shouldRunAi) {
      const aiResult = await runAiWhatsAppAgent({
        companyId,
        companyName,
        conversationId: inboundContext.conv.id,
        messageText: msg.text,
        lead: {
          id: inboundContext.lead.id,
          fullName: inboundContext.lead.fullName,
          status: inboundContext.lead.status,
          intent: inboundContext.lead.intent,
          budgetMin: inboundContext.lead.budgetMin ? Number(inboundContext.lead.budgetMin) : null,
          budgetMax: inboundContext.lead.budgetMax ? Number(inboundContext.lead.budgetMax) : null,
          preferredLocation: inboundContext.lead.preferredLocation,
          preferredPropertyType: inboundContext.lead.preferredPropertyType,
          preferredBhk: inboundContext.lead.preferredBhk,
          purchaseTimeline: inboundContext.lead.purchaseTimeline,
        },
        recentMessages: inboundContext.recentMessages,
        availableProperties: inboundContext.availableProperties.map((p) => ({
          ...p,
          price: p.price ? Number(p.price) : null,
        })),
      });

      const provider = createWhatsAppProvider(inboundContext.integration);
      const sendRes = await provider.sendTextMessage({
        to: normalizedPhone,
        body: aiResult.reply_text,
      });

      await runInTenantTransaction(companyId, false, async (tx) => {
        const now = new Date();
        const upd = aiResult.extracted_updates;

        // Validate recommended property IDs strictly belong to this company
        const allowedPropIds = new Set(inboundContext.availableProperties.map((p) => p.id));
        const validRecommendedIds = aiResult.recommended_property_ids.filter((id) =>
          allowedPropIds.has(id)
        );

        await tx.lead.update({
          where: { id: inboundContext.lead.id },
          data: {
            ...(upd.intent ? { intent: upd.intent } : {}),
            ...(upd.budget_min !== undefined ? { budgetMin: upd.budget_min } : {}),
            ...(upd.budget_max !== undefined ? { budgetMax: upd.budget_max } : {}),
            ...(upd.preferred_location ? { preferredLocation: upd.preferred_location } : {}),
            ...(upd.preferred_property_type
              ? { preferredPropertyType: upd.preferred_property_type }
              : {}),
            ...(upd.preferred_bhk !== undefined ? { preferredBhk: upd.preferred_bhk } : {}),
            ...(upd.purchase_timeline ? { purchaseTimeline: upd.purchase_timeline } : {}),
            ...(upd.next_status ? { status: upd.next_status } : {}),
            ...(upd.next_status === "QUALIFIED" && !inboundContext.lead.qualifiedAt
              ? { qualifiedAt: now }
              : {}),
            ...(upd.next_action ? { nextAction: upd.next_action } : {}),
            ...(validRecommendedIds[0] && !inboundContext.lead.interestedPropertyId
              ? { interestedPropertyId: validRecommendedIds[0] }
              : {}),
          },
        });

        for (const propId of validRecommendedIds) {
          const exists = await tx.leadPropertyInterest.findUnique({
            where: {
              leadId_propertyId: { leadId: inboundContext.lead.id, propertyId: propId },
            },
          });
          if (!exists) {
            await tx.leadPropertyInterest.create({
              data: {
                companyId,
                leadId: inboundContext.lead.id,
                propertyId: propId,
                notes: "Recommended by AI WhatsApp Agent",
              },
            });
            await tx.property.update({
              where: { id: propId },
              data: { enquiryCount: { increment: 1 } },
            });
          }
        }

        if (upd.next_status === "QUALIFIED") {
          await tx.leadActivity.create({
            data: {
              companyId,
              leadId: inboundContext.lead.id,
              customerId: inboundContext.lead.customerId,
              activityType: "AI_QUALIFIED",
              summary: "Lead qualified automatically by AI WhatsApp Agent",
              metadataJson: upd,
            },
          });
        }

        if (aiResult.schedule_follow_up) {
          const dueAt = new Date(
            now.getTime() + aiResult.schedule_follow_up.due_hours_from_now * 60 * 60 * 1000
          );
          await tx.followUp.create({
            data: {
              companyId,
              leadId: inboundContext.lead.id,
              customerId: inboundContext.lead.customerId,
              assignedToUserId: inboundContext.lead.assignedToUserId,
              title: aiResult.schedule_follow_up.title,
              followUpType: aiResult.schedule_follow_up.follow_up_type,
              priority: aiResult.schedule_follow_up.priority,
              dueAt,
              status: "PENDING",
            },
          });
        }

        if (aiResult.escalate_to_human) {
          await tx.conversation.update({
            where: { id: inboundContext.conv.id },
            data: {
              status: "HUMAN_HANDOVER",
              aiEnabled: false,
              handoverReason: aiResult.handover_reason ?? "AI escalation triggered",
              lastMessageAt: now,
              lastMessagePreview: aiResult.reply_text.slice(0, 240),
            },
          });
          await tx.leadActivity.create({
            data: {
              companyId,
              leadId: inboundContext.lead.id,
              customerId: inboundContext.lead.customerId,
              activityType: "HUMAN_HANDOVER",
              summary: `AI escalated conversation to human: ${aiResult.handover_reason ?? "Customer request"}`,
            },
          });
        } else {
          await tx.conversation.update({
            where: { id: inboundContext.conv.id },
            data: {
              status: "AI_HANDLING",
              lastMessageAt: now,
              lastMessagePreview: aiResult.reply_text.slice(0, 240),
            },
          });
        }

        await tx.communicationLog.create({
          data: {
            companyId,
            leadId: inboundContext.lead.id,
            conversationId: inboundContext.conv.id,
            channel: "WHATSAPP",
            direction: "OUTBOUND",
            status: sendRes.status,
            providerMessageId: sendRes.providerMessageId ?? null,
            bodyText: aiResult.reply_text,
            errorMessage: sendRes.errorMessage ?? null,
            isAiGenerated: true,
            failedAt: sendRes.status === "FAILED" ? now : null,
          },
        });
      });
    }
  }

  return { processedMessages, duplicatesIgnored, updatedStatuses };
}

export async function ingestSignedMetaWebhook(rawBody: string, signatureHeader: string | null) {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    throw new ServiceError("INVALID_JSON", "Invalid webhook JSON body.", 400);
  }

  const normalized = parseMetaWebhookPayload(parsedJson);
  if (!normalized.phoneNumberId) {
    throw new ServiceError(
      "MISSING_PHONE_NUMBER_ID",
      "Webhook payload missing metadata.phone_number_id.",
      400
    );
  }

  const integration = await withWebhookIntegrationLookup((tx) =>
    tx.integration.findFirst({
      where: { channel: "WHATSAPP", phoneNumberId: normalized.phoneNumberId },
      include: { company: { select: { id: true, name: true, status: true } } },
    })
  );

  if (!integration || integration.company.status === "SUSPENDED") {
    throw new ServiceError(
      "TENANT_INTEGRATION_NOT_FOUND",
      "No active WhatsApp integration registered for phone_number_id.",
      404
    );
  }

  const creds = parseIntegrationCredentials(integration.credentialsEnc);
  const secret = creds.appSecret ?? process.env.WHATSAPP_APP_SECRET ?? "";
  if (!verifyMetaWebhookSignature(rawBody, signatureHeader, secret)) {
    throw new AuthorizationError("Invalid webhook signature.", "INVALID_WEBHOOK_SIGNATURE", 401);
  }

  const rawPayloadHash = crypto.createHash("sha256").update(rawBody).digest("hex");
  return processNormalizedWhatsAppEvents({
    companyId: integration.company.id,
    companyName: integration.company.name,
    rawPayloadHash,
    normalized,
  });
}

export async function simulateInboundWhatsAppMessage(
  ctx: AuthContext,
  input: {
    companyId?: string;
    fromPhone: string;
    contactName?: string;
    text: string;
    externalMessageId?: string;
  },
  ipAddress?: string | null
) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { id: true, name: true },
  });
  if (!company) {
    throw new ServiceError("COMPANY_NOT_FOUND", "Company not found.", 404);
  }

  const integration = await prisma.integration.findUnique({
    where: { companyId_channel: { companyId, channel: "WHATSAPP" } },
  });
  const cfg = (integration?.configJson ?? {}) as { mode?: string };
  if (cfg.mode === "CLOUD_API") {
    throw new ServiceError(
      "SIMULATION_DISABLED_IN_CLOUD_MODE",
      "Simulated inbound test is disabled while Cloud API mode is active.",
      400
    );
  }

  const msgId = input.externalMessageId ?? `wamid.sim_in_${crypto.randomBytes(8).toString("hex")}`;
  const rawHash = crypto.createHash("sha256").update(`${msgId}:${input.text}`).digest("hex");

  const result = await processNormalizedWhatsAppEvents({
    companyId: company.id,
    companyName: company.name,
    rawPayloadHash: rawHash,
    normalized: {
      messages: [
        {
          externalMessageId: msgId,
          fromPhone: input.fromPhone,
          contactName: input.contactName,
          text: input.text,
        },
      ],
      statuses: [],
    },
  });

  await writeAuditLog({
    companyId,
    actorUserId: ctx.userId,
    action: "whatsapp.simulated_inbound",
    resourceType: "webhook_event",
    resourceId: msgId,
    metadata: result,
    ipAddress,
  });

  return result;
}
