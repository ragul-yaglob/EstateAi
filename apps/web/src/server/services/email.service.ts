import crypto from "node:crypto";
import { EmailCampaignStatus, Prisma, TemplateStatus } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { getServerEnv } from "@/lib/env";
import { ServiceError } from "@/server/http/api-response";
import { encryptSecret } from "@/server/security/crypto";
import {
  assertValidWebhookTimestamp,
  withWebhookIntegrationLookup,
} from "@/server/security/webhook-security";
import {
  AuthContext,
  AuthorizationError,
  assertSameTenant,
  requirePermission,
} from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { emitAutomationEvent } from "@/server/workflows/events";
import { searchHybridProperties } from "@/server/ml/hybrid-search";
import { resolveCrmScope } from "@/server/services/crm-helpers";
import {
  ApproveEmailDraftInput,
  CreateEmailCampaignInput,
  CreateEmailTemplateInput,
  EmailComposeInput,
  EmailConfigInput,
  EmailMessageListQuery,
  EmailSuppressionInput,
  SimulateEmailEventInput,
  UpdateEmailCampaignInput,
  UpdateEmailTemplateInput,
  hasHeaderInjection,
} from "@/server/validation/email";
import {
  EmailConfigJson,
  createEmailProvider,
  parseEmailCredentials,
} from "@/server/email/provider";
import { runAiEmailAgent } from "@/server/email/ai-bridge";

const UNSUBSCRIBE_KEYWORDS = ["unsubscribe", "opt out", "opt-out", "remove me", "stop emailing"];

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function renderEmailTemplateString(
  template: string,
  variables: Record<string, string> = {}
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => variables[key] ?? `{{${key}}}`);
}

export function createSignedUnsubscribeToken(companyId: string, email: string): string {
  const secret = getServerEnv().SESSION_SECRET;
  const payloadB64 = Buffer.from(
    JSON.stringify({ companyId, email: normalizeEmail(email) }),
    "utf8"
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payloadB64).digest("hex");
  return `${payloadB64}.${sig}`;
}

export function verifySignedUnsubscribeToken(
  token: string
): { companyId: string; email: string } | null {
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sigHex = token.slice(dotIdx + 1);
  if (!/^[0-9a-f]+$/i.test(sigHex)) return null;
  const secret = getServerEnv().SESSION_SECRET;
  const expectedHex = crypto.createHmac("sha256", secret).update(payloadB64).digest("hex");
  if (sigHex.length !== expectedHex.length) return null;

  const a = Buffer.from(sigHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length === 0 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      companyId?: string;
      email?: string;
    };
    if (!parsed.companyId || !parsed.email) return null;
    return { companyId: parsed.companyId, email: normalizeEmail(parsed.email) };
  } catch {
    return null;
  }
}

export function verifyEmailWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const cleanSig = signatureHeader.startsWith("sha256=")
    ? signatureHeader.slice(7).trim()
    : signatureHeader.trim();
  if (!/^[0-9a-f]+$/i.test(cleanSig)) return false;
  const expectedHex = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
  if (cleanSig.length !== expectedHex.length) return false;
  const a = Buffer.from(cleanSig, "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function formatEmailConfig(
  integration: {
    status: string;
    provider: string;
    credentialsEnc: string | null;
    configJson: Prisma.JsonValue;
    lastSyncedAt: Date | null;
  } | null
) {
  if (!integration) {
    return {
      configured: false,
      status: "DISCONNECTED",
      provider: "EstateAI Simulated Email",
      mode: "SIMULATED",
      fromEmail: null,
      fromName: null,
      replyToEmail: null,
      smtpHost: null,
      smtpPort: null,
      smtpSecure: true,
      smtpUser: null,
      hasSmtpPassword: false,
      hasOauthToken: false,
      hasWebhookSecret: false,
      trackOpensClicks: false,
      autoDraftAiReplies: true,
      lastSyncedAt: null,
    };
  }

  const creds = parseEmailCredentials(integration.credentialsEnc);
  const cfg = (integration.configJson ?? {}) as EmailConfigJson;

  return {
    configured: true,
    status: integration.status,
    provider: integration.provider,
    mode: cfg.mode ?? "SIMULATED",
    fromEmail: cfg.fromEmail ?? null,
    fromName: cfg.fromName ?? null,
    replyToEmail: cfg.replyToEmail ?? null,
    smtpHost: cfg.smtpHost ?? null,
    smtpPort: cfg.smtpPort ?? null,
    smtpSecure: cfg.smtpSecure ?? true,
    smtpUser: cfg.smtpUser ?? null,
    hasSmtpPassword: Boolean(creds.smtpPassword),
    hasOauthToken: Boolean(creds.oauthAccessToken || creds.oauthRefreshToken),
    hasWebhookSecret: Boolean(creds.webhookSecret),
    trackOpensClicks: Boolean(cfg.trackOpensClicks),
    autoDraftAiReplies: cfg.autoDraftAiReplies ?? true,
    lastSyncedAt: integration.lastSyncedAt ? integration.lastSyncedAt.toISOString() : null,
  };
}

export async function getEmailConfig(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);
  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const integration = await tx.integration.findUnique({
      where: { companyId_channel: { companyId, channel: "EMAIL" } },
    });
    return formatEmailConfig(integration);
  });
}

export async function saveEmailConfig(
  ctx: AuthContext,
  input: EmailConfigInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.integration.findUnique({
      where: { companyId_channel: { companyId, channel: "EMAIL" } },
    });
    const prevCreds = parseEmailCredentials(existing?.credentialsEnc ?? null);
    const nextCreds = {
      smtpPassword: input.smtpPassword || prevCreds.smtpPassword,
      oauthAccessToken: input.oauthAccessToken || prevCreds.oauthAccessToken,
      oauthRefreshToken: input.oauthRefreshToken || prevCreds.oauthRefreshToken,
      webhookSecret: input.webhookSecret || prevCreds.webhookSecret,
    };

    if (input.mode === "SMTP" && (!input.smtpHost || !input.smtpPort)) {
      throw new ServiceError(
        "MISSING_SMTP_CONFIG",
        "SMTP host and port are required when enabling SMTP mode.",
        400
      );
    }
    if (
      (input.mode === "GMAIL_API" || input.mode === "MICROSOFT_GRAPH") &&
      !nextCreds.oauthAccessToken
    ) {
      throw new ServiceError(
        "MISSING_OAUTH_TOKEN",
        `OAuth access token is required when enabling ${input.mode} mode.`,
        400
      );
    }

    const credentialsEnc =
      nextCreds.smtpPassword ||
      nextCreds.oauthAccessToken ||
      nextCreds.oauthRefreshToken ||
      nextCreds.webhookSecret
        ? encryptSecret(JSON.stringify(nextCreds))
        : existing?.credentialsEnc ?? null;

    const saved = await tx.integration.upsert({
      where: { companyId_channel: { companyId, channel: "EMAIL" } },
      create: {
        companyId,
        channel: "EMAIL",
        provider: input.provider,
        status: input.markConnected ? "CONNECTED" : "DISCONNECTED",
        credentialsEnc,
        configJson: {
          mode: input.mode,
          fromEmail: input.fromEmail ?? null,
          fromName: input.fromName ?? null,
          replyToEmail: input.replyToEmail ?? null,
          smtpHost: input.smtpHost ?? null,
          smtpPort: input.smtpPort ?? null,
          smtpSecure: input.smtpSecure,
          smtpUser: input.smtpUser ?? null,
          trackOpensClicks: input.trackOpensClicks,
          autoDraftAiReplies: input.autoDraftAiReplies,
        },
        lastSyncedAt: new Date(),
      },
      update: {
        provider: input.provider,
        status: input.markConnected ? "CONNECTED" : "DISCONNECTED",
        credentialsEnc,
        configJson: {
          mode: input.mode,
          fromEmail: input.fromEmail ?? null,
          fromName: input.fromName ?? null,
          replyToEmail: input.replyToEmail ?? null,
          smtpHost: input.smtpHost ?? null,
          smtpPort: input.smtpPort ?? null,
          smtpSecure: input.smtpSecure,
          smtpUser: input.smtpUser ?? null,
          trackOpensClicks: input.trackOpensClicks,
          autoDraftAiReplies: input.autoDraftAiReplies,
        },
        lastSyncedAt: new Date(),
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "email.config_updated",
        resourceType: "integration",
        resourceId: saved.id,
        metadata: {
          mode: input.mode,
          status: saved.status,
          trackOpensClicks: input.trackOpensClicks,
          autoDraftAiReplies: input.autoDraftAiReplies,
        },
        ipAddress,
      },
      tx
    );

    return formatEmailConfig(saved);
  });
}

export async function testEmailConnection(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  const integration = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", (tx) =>
    tx.integration.findUnique({
      where: { companyId_channel: { companyId, channel: "EMAIL" } },
    })
  );
  const provider = createEmailProvider(integration);
  const result = await provider.testConnection();
  return { mode: provider.mode, ...result };
}

export async function listEmailTemplates(ctx: AuthContext, targetCompanyId?: string) {
  const scope = resolveCrmScope(ctx, targetCompanyId);
  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, (tx) =>
    tx.emailTemplate.findMany({
      where: { companyId: scope.companyId },
      orderBy: [{ status: "asc" }, { purpose: "asc" }, { name: "asc" }],
    })
  );
}

export async function createEmailTemplate(
  ctx: AuthContext,
  input: CreateEmailTemplateInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.emailTemplate.findUnique({
      where: { companyId_name: { companyId, name: input.name } },
    });
    if (existing) {
      throw new ServiceError(
        "EMAIL_TEMPLATE_EXISTS",
        `Email template '${input.name}' already exists.`,
        409
      );
    }

    const template = await tx.emailTemplate.create({
      data: {
        companyId,
        name: input.name,
        purpose: input.purpose,
        subjectTemplate: input.subjectTemplate,
        bodyText: input.bodyText,
        bodyHtml: input.bodyHtml ?? null,
        variablesJson: input.variables,
        status: input.status,
        triggerEvent: input.triggerEvent ?? null,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "email.template_created",
        resourceType: "email_template",
        resourceId: template.id,
        metadata: { name: template.name, purpose: template.purpose, status: template.status },
        ipAddress,
      },
      tx
    );

    return template;
  });
}

export async function updateEmailTemplate(
  ctx: AuthContext,
  templateId: string,
  input: UpdateEmailTemplateInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.emailTemplate.findFirst({
      where: { id: templateId, companyId },
    });
    if (!existing) {
      throw new ServiceError("EMAIL_TEMPLATE_NOT_FOUND", "Email template not found.", 404);
    }

    const updated = await tx.emailTemplate.update({
      where: { id: existing.id },
      data: {
        ...(input.subjectTemplate !== undefined ? { subjectTemplate: input.subjectTemplate } : {}),
        ...(input.bodyText !== undefined ? { bodyText: input.bodyText } : {}),
        ...(input.bodyHtml !== undefined ? { bodyHtml: input.bodyHtml } : {}),
        ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.variables !== undefined ? { variablesJson: input.variables } : {}),
        ...(input.triggerEvent !== undefined ? { triggerEvent: input.triggerEvent } : {}),
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "email.template_updated",
        resourceType: "email_template",
        resourceId: updated.id,
        metadata: { status: updated.status },
        ipAddress,
      },
      tx
    );

    return updated;
  });
}

export async function seedDefaultEmailTemplates(
  ctx: AuthContext,
  targetCompanyId?: string,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  const defaults: Array<{
    name: string;
    purpose: CreateEmailTemplateInput["purpose"];
    subjectTemplate: string;
    bodyText: string;
    variables: string[];
    triggerEvent: string;
    status: TemplateStatus;
  }> = [
    {
      name: "welcome_email",
      purpose: "WELCOME",
      subjectTemplate: "Welcome to {{company}} Property Advisory",
      bodyText:
        "Dear {{name}},\n\nWelcome to {{company}}. Our team is ready to assist you in discovering verified residential and investment properties aligned with your goals.\n\nWarm regards,\n{{company}}",
      variables: ["name", "company"],
      triggerEvent: "lead.created",
      status: "APPROVED",
    },
    {
      name: "new_lead_ack",
      purpose: "NEW_LEAD_ACK",
      subjectTemplate: "We received your property enquiry — {{company}}",
      bodyText:
        "Dear {{name}},\n\nThank you for submitting your enquiry with {{company}}. Advisor {{advisor}} has been assigned to review your requirements and reach out shortly.\n\nRegards,\n{{company}}",
      variables: ["name", "company", "advisor"],
      triggerEvent: "lead.created",
      status: "APPROVED",
    },
    {
      name: "property_enquiry_response",
      purpose: "PROPERTY_ENQUIRY",
      subjectTemplate: "Details for {{property}} — {{company}}",
      bodyText:
        "Dear {{name}},\n\nThank you for enquiring about {{property}} in {{location}}. Indicative pricing starts at {{price}}. Let us know if you would like floor plans or a site visit.\n\nRegards,\n{{company}}",
      variables: ["name", "company", "property", "location", "price"],
      triggerEvent: "email.inbound_enquiry",
      status: "APPROVED",
    },
    {
      name: "property_recommendation",
      purpose: "PROPERTY_RECOMMENDATION",
      subjectTemplate: "Curated Property Matches for You — {{company}}",
      bodyText:
        "Dear {{name}},\n\nBased on your preference for {{configuration}} in {{location}}, we recommend reviewing {{property}}.\n\nReply to schedule a guided viewing.\n\nWarm regards,\n{{company}}",
      variables: ["name", "company", "configuration", "location", "property"],
      triggerEvent: "lead.qualified",
      status: "APPROVED",
    },
    {
      name: "site_visit_confirmation",
      purpose: "SITE_VISIT_CONFIRM",
      subjectTemplate: "Site Visit Confirmed: {{property}} on {{datetime}}",
      bodyText:
        "Dear {{name}},\n\nYour site visit for {{property}} is confirmed for {{datetime}}. Advisor {{advisor}} will meet you at the property reception.\n\nWarm regards,\n{{company}}",
      variables: ["name", "property", "datetime", "advisor", "company"],
      triggerEvent: "site_visit.scheduled",
      status: "APPROVED",
    },
    {
      name: "follow_up_reminder",
      purpose: "FOLLOW_UP_REMINDER",
      subjectTemplate: "Following up on your property search — {{company}}",
      bodyText:
        "Dear {{name}},\n\nChecking in ahead of our scheduled follow-up on {{date}} regarding {{property}}. Reply directly if you want to adjust timings or preferences.\n\nRegards,\n{{company}}",
      variables: ["name", "company", "date", "property"],
      triggerEvent: "followup.due",
      status: "APPROVED",
    },
    {
      name: "payment_booking_ack",
      purpose: "PAYMENT_ACK",
      subjectTemplate: "Booking / Payment Acknowledgement — {{property}}",
      bodyText:
        "Dear {{name}},\n\nWe acknowledge receipt of reference {{reference}} for {{property}}. Our documentation desk will share formal receipts and next steps.\n\nRegards,\n{{company}}",
      variables: ["name", "reference", "property", "company"],
      triggerEvent: "booking.recorded",
      status: "APPROVED",
    },
    {
      name: "human_handover_notice",
      purpose: "HUMAN_HANDOVER",
      subjectTemplate: "Your dedicated property advisor: {{advisor}}",
      bodyText:
        "Dear {{name}},\n\nTo ensure you receive personalized assistance, senior advisor {{advisor}} has taken over this thread and will respond to all remaining questions.\n\nRegards,\n{{company}}",
      variables: ["name", "advisor", "company"],
      triggerEvent: "conversation.handover",
      status: "APPROVED",
    },
  ];

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    let createdCount = 0;
    for (const tpl of defaults) {
      const exists = await tx.emailTemplate.findUnique({
        where: { companyId_name: { companyId, name: tpl.name } },
      });
      if (!exists) {
        await tx.emailTemplate.create({
          data: {
            companyId,
            name: tpl.name,
            purpose: tpl.purpose,
            subjectTemplate: tpl.subjectTemplate,
            bodyText: tpl.bodyText,
            variablesJson: tpl.variables,
            status: tpl.status,
            triggerEvent: tpl.triggerEvent,
          },
        });
        createdCount++;
      }
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "email.templates_seeded",
        resourceType: "email_template",
        metadata: { createdCount },
        ipAddress,
      },
      tx
    );

    return tx.emailTemplate.findMany({
      where: { companyId },
      orderBy: [{ status: "asc" }, { purpose: "asc" }, { name: "asc" }],
    });
  });
}

export async function listEmailSuppressions(ctx: AuthContext, targetCompanyId?: string) {
  const scope = resolveCrmScope(ctx, targetCompanyId);
  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, (tx) =>
    tx.emailSuppression.findMany({
      where: { companyId: scope.companyId },
      orderBy: { createdAt: "desc" },
      take: 200,
    })
  );
}

export async function addEmailSuppression(
  ctx: AuthContext,
  input: EmailSuppressionInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const email = normalizeEmail(input.email);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const matchedLead = await tx.lead.findFirst({
      where: { companyId, archivedAt: null, email: { equals: email, mode: "insensitive" } },
    });

    const record = await tx.emailSuppression.upsert({
      where: { companyId_email: { companyId, email } },
      create: {
        companyId,
        email,
        reason: input.reason,
        source: input.source ?? "console",
        leadId: matchedLead?.id ?? null,
      },
      update: {
        reason: input.reason,
        source: input.source ?? "console",
      },
    });

    await tx.lead.updateMany({
      where: { companyId, email: { equals: email, mode: "insensitive" } },
      data: { emailOptIn: false, emailUnsubscribedAt: new Date() },
    });

    await tx.conversation.updateMany({
      where: { companyId, channel: "EMAIL", externalContact: { equals: email, mode: "insensitive" } },
      data: { status: "OPTED_OUT", aiEnabled: false },
    });

    if (matchedLead) {
      await tx.leadActivity.create({
        data: {
          companyId,
          leadId: matchedLead.id,
          actorUserId: ctx.userId,
          activityType: input.reason === "HARD_BOUNCE" ? "EMAIL_BOUNCED" : "EMAIL_UNSUBSCRIBE",
          summary: `Email suppressed (${input.reason}): ${email}`,
        },
      });
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "email.suppression_added",
        resourceType: "email_suppression",
        resourceId: record.id,
        metadata: { email, reason: input.reason },
        ipAddress,
      },
      tx
    );

    return record;
  });
}

export async function removeEmailSuppression(
  ctx: AuthContext,
  suppressionId: string,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.emailSuppression.findFirst({
      where: { id: suppressionId, companyId },
    });
    if (!existing) {
      throw new ServiceError("SUPPRESSION_NOT_FOUND", "Suppression record not found.", 404);
    }

    await tx.emailSuppression.delete({ where: { id: existing.id } });
    await tx.lead.updateMany({
      where: { companyId, email: { equals: existing.email, mode: "insensitive" } },
      data: { emailOptIn: true, emailUnsubscribedAt: null },
    });
    await tx.conversation.updateMany({
      where: {
        companyId,
        channel: "EMAIL",
        externalContact: { equals: existing.email, mode: "insensitive" },
        status: "OPTED_OUT",
      },
      data: { status: "OPEN" },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "email.suppression_removed",
        resourceType: "email_suppression",
        resourceId: existing.id,
        metadata: { email: existing.email },
        ipAddress,
      },
      tx
    );

    return { removed: true, email: existing.email };
  });
}

export async function previewUnsubscribeToken(token: string) {
  const verified = verifySignedUnsubscribeToken(token);
  if (!verified) {
    throw new ServiceError("INVALID_UNSUBSCRIBE_TOKEN", "Invalid or tampered unsubscribe token.", 400);
  }

  const { companyId, email } = verified;
  return runInTenantTransaction(companyId, false, async (tx) => {
    const [company, suppression, activeOptInLead] = await Promise.all([
      tx.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } }),
      tx.emailSuppression.findUnique({ where: { companyId_email: { companyId, email } } }),
      tx.lead.findFirst({
        where: {
          companyId,
          archivedAt: null,
          email: { equals: email, mode: "insensitive" },
          emailOptIn: true,
        },
        select: { id: true },
      }),
    ]);

    if (!company) {
      throw new ServiceError("UNKNOWN_UNSUBSCRIBE_TENANT", "Organization not found.", 404);
    }

    return {
      valid: true,
      email,
      companyName: company.name,
      alreadyUnsubscribed: Boolean(suppression) && !activeOptInLead,
    };
  });
}

export async function processSignedUnsubscribeToken(
  token: string,
  ipAddress?: string | null,
  via: "confirmation_page" | "one_click_post" = "one_click_post"
) {
  const verified = verifySignedUnsubscribeToken(token);
  if (!verified) {
    throw new ServiceError("INVALID_UNSUBSCRIBE_TOKEN", "Invalid or tampered unsubscribe token.", 400);
  }

  const { companyId, email } = verified;
  return runInTenantTransaction(companyId, false, async (tx) => {
    const [company, existingSuppression, matchingLeads] = await Promise.all([
      tx.company.findUnique({ where: { id: companyId }, select: { name: true } }),
      tx.emailSuppression.findUnique({ where: { companyId_email: { companyId, email } } }),
      tx.lead.findMany({
        where: { companyId, archivedAt: null, email: { equals: email, mode: "insensitive" } },
        select: { id: true, emailOptIn: true, emailUnsubscribedAt: true },
      }),
    ]);

    if (!company) {
      throw new ServiceError("UNKNOWN_UNSUBSCRIBE_TENANT", "Organization not found.", 404);
    }

    const hadActiveOptInLead = matchingLeads.some((l) => l.emailOptIn);
    const alreadyUnsubscribed = Boolean(existingSuppression) && !hadActiveOptInLead;
    const now = new Date();

    if (!existingSuppression) {
      await tx.emailSuppression.create({
        data: {
          companyId,
          email,
          reason: "UNSUBSCRIBE",
          source: via,
          leadId: matchingLeads[0]?.id ?? null,
        },
      });
    }

    if (hadActiveOptInLead || matchingLeads.some((l) => !l.emailUnsubscribedAt)) {
      await tx.lead.updateMany({
        where: { companyId, email: { equals: email, mode: "insensitive" } },
        data: { emailOptIn: false, emailUnsubscribedAt: now },
      });
    }

    await tx.conversation.updateMany({
      where: { companyId, channel: "EMAIL", externalContact: { equals: email, mode: "insensitive" } },
      data: { status: "OPTED_OUT", aiEnabled: false },
    });

    if (!alreadyUnsubscribed) {
      for (const lead of matchingLeads) {
        await tx.leadActivity.create({
          data: {
            companyId,
            leadId: lead.id,
            activityType: "EMAIL_UNSUBSCRIBE",
            summary: `Customer unsubscribed via signed email request (${via}: ${email})`,
          },
        });
      }

      await writeAuditLog(
        {
          companyId,
          actorUserId: null,
          action: "email.unsubscribed",
          resourceType: "email_suppression",
          metadata: { email, via, idempotentDuplicate: false },
          ipAddress,
        },
        tx
      );
    }

    return {
      unsubscribed: true,
      alreadyUnsubscribed,
      email,
      companyName: company.name,
    };
  });
}

async function assertEmailNotSuppressed(
  tx: Prisma.TransactionClient,
  companyId: string,
  recipientEmail: string
): Promise<void> {
  const email = normalizeEmail(recipientEmail);
  const suppressed = await tx.emailSuppression.findUnique({
    where: { companyId_email: { companyId, email } },
  });
  if (suppressed) {
    throw new ServiceError(
      "EMAIL_SUPPRESSED",
      `Recipient ${email} is suppressed (${suppressed.reason}) and cannot receive emails.`,
      403
    );
  }
  const optedOutLead = await tx.lead.findFirst({
    where: {
      companyId,
      archivedAt: null,
      email: { equals: email, mode: "insensitive" },
      emailOptIn: false,
    },
    select: { id: true },
  });
  if (optedOutLead) {
    throw new ServiceError(
      "EMAIL_OPTED_OUT",
      `Lead ${email} has opted out of email communications.`,
      403
    );
  }
}

async function findOrLinkEmailLeadAndConversation(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    email: string;
    contactName?: string | null;
    subject: string;
    preferredLeadId?: string;
    actorUserId?: string;
    sourceOnCreate?: "WEBSITE" | "MANUAL";
  }
) {
  const normalized = normalizeEmail(params.email);

  let lead = params.preferredLeadId
    ? await tx.lead.findFirst({
        where: { id: params.preferredLeadId, companyId: params.companyId, archivedAt: null },
      })
    : null;

  if (!lead) {
    lead = await tx.lead.findFirst({
      where: {
        companyId: params.companyId,
        archivedAt: null,
        email: { equals: normalized, mode: "insensitive" },
      },
    });
  }

  const customer = await tx.customer.findFirst({
    where: {
      companyId: params.companyId,
      archivedAt: null,
      email: { equals: normalized, mode: "insensitive" },
    },
  });

  if (!lead) {
    lead = await tx.lead.create({
      data: {
        companyId: params.companyId,
        customerId: customer?.id ?? null,
        assignedToUserId: params.actorUserId ?? null,
        fullName: params.contactName ?? customer?.fullName ?? normalized,
        email: normalized,
        phone: customer?.phone ?? null,
        source: params.sourceOnCreate ?? "MANUAL",
        status: "NEW",
      },
    });

    await tx.leadActivity.create({
      data: {
        companyId: params.companyId,
        leadId: lead.id,
        customerId: customer?.id ?? null,
        actorUserId: params.actorUserId ?? null,
        activityType: "CREATED",
        summary: `Lead created automatically from Email (${normalized})`,
      },
    });
  }

  let conv = await tx.conversation.findUnique({
    where: {
      companyId_channel_externalContact: {
        companyId: params.companyId,
        channel: "EMAIL",
        externalContact: normalized,
      },
    },
  });

  if (!conv) {
    conv = await tx.conversation.create({
      data: {
        companyId: params.companyId,
        leadId: lead.id,
        customerId: customer?.id ?? lead.customerId ?? null,
        assignedToUserId: lead.assignedToUserId,
        channel: "EMAIL",
        externalContact: normalized,
        contactName: params.contactName ?? lead.fullName,
        subject: params.subject.slice(0, 240),
        status: lead.emailOptIn ? "OPEN" : "OPTED_OUT",
        aiEnabled: true,
      },
    });
  }

  return { lead, customer, conversation: conv };
}

export async function listEmailMessages(ctx: AuthContext, query: EmailMessageListQuery) {
  const scope = resolveCrmScope(ctx, query.companyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const clauses: Prisma.CommunicationLogWhereInput[] = [
      { companyId: scope.companyId, channel: "EMAIL" },
    ];

    if (scope.scopedUserId) {
      clauses.push({
        OR: [
          { lead: { assignedToUserId: scope.scopedUserId } },
          { conversation: { assignedToUserId: scope.scopedUserId } },
        ],
      });
    }

    if (query.leadId) clauses.push({ leadId: query.leadId });

    switch (query.folder) {
      case "INBOX":
        clauses.push({ direction: "INBOUND" });
        break;
      case "PENDING_APPROVAL":
        clauses.push({ status: "PENDING_APPROVAL" });
        break;
      case "SENT":
        clauses.push({
          direction: "OUTBOUND",
          status: { in: ["SENT", "DELIVERED", "OPENED", "CLICKED", "READ"] },
        });
        break;
      case "DRAFTS":
        clauses.push({ status: "DRAFT" });
        break;
      case "SCHEDULED":
        clauses.push({ status: "SCHEDULED" });
        break;
      case "FAILED":
        clauses.push({ status: "FAILED" });
        break;
      case "BOUNCED":
        clauses.push({ status: "BOUNCED" });
        break;
      case "ALL":
      default:
        break;
    }

    if (query.search) {
      const term = query.search.trim();
      clauses.push({
        OR: [
          { subject: { contains: term, mode: "insensitive" } },
          { toEmail: { contains: term, mode: "insensitive" } },
          { fromEmail: { contains: term, mode: "insensitive" } },
          { bodyText: { contains: term, mode: "insensitive" } },
          { lead: { fullName: { contains: term, mode: "insensitive" } } },
        ],
      });
    }

    const where: Prisma.CommunicationLogWhereInput = { AND: clauses };

    const [items, total, folderRows] = await Promise.all([
      tx.communicationLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          lead: {
            select: {
              id: true,
              fullName: true,
              email: true,
              status: true,
              priority: true,
              emailOptIn: true,
              assignedToUser: { select: { id: true, fullName: true } },
            },
          },
          conversation: {
            select: {
              id: true,
              status: true,
              externalContact: true,
              subject: true,
            },
          },
          emailTemplate: { select: { id: true, name: true, purpose: true } },
          approvedByUser: { select: { id: true, fullName: true } },
        },
      }),
      tx.communicationLog.count({ where }),
      tx.communicationLog.findMany({
        where: {
          companyId: scope.companyId,
          channel: "EMAIL",
          ...(scope.scopedUserId
            ? {
                OR: [
                  { lead: { assignedToUserId: scope.scopedUserId } },
                  { conversation: { assignedToUserId: scope.scopedUserId } },
                ],
              }
            : {}),
        },
        select: { direction: true, status: true },
      }),
    ]);

    const counts = {
      ALL: folderRows.length,
      INBOX: folderRows.filter((r) => r.direction === "INBOUND").length,
      PENDING_APPROVAL: folderRows.filter((r) => r.status === "PENDING_APPROVAL").length,
      SENT: folderRows.filter(
        (r) =>
          r.direction === "OUTBOUND" &&
          ["SENT", "DELIVERED", "OPENED", "CLICKED", "READ"].includes(r.status)
      ).length,
      DRAFTS: folderRows.filter((r) => r.status === "DRAFT").length,
      SCHEDULED: folderRows.filter((r) => r.status === "SCHEDULED").length,
      FAILED: folderRows.filter((r) => r.status === "FAILED").length,
      BOUNCED: folderRows.filter((r) => r.status === "BOUNCED").length,
    };

    return { items, total, page: query.page, pageSize: query.pageSize, counts, scope };
  });
}

export async function getEmailMessageDetail(
  ctx: AuthContext,
  messageId: string,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const message = await tx.communicationLog.findFirst({
      where: {
        id: messageId,
        companyId: scope.companyId,
        channel: "EMAIL",
        ...(scope.scopedUserId
          ? {
              OR: [
                { lead: { assignedToUserId: scope.scopedUserId } },
                { conversation: { assignedToUserId: scope.scopedUserId } },
              ],
            }
          : {}),
      },
      include: {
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
            emailOptIn: true,
            nextAction: true,
            customer: { select: { id: true, fullName: true } },
            assignedToUser: { select: { id: true, fullName: true, role: true } },
          },
        },
        conversation: {
          include: {
            messages: {
              where: { channel: "EMAIL" },
              orderBy: { createdAt: "asc" },
              take: 50,
              include: {
                approvedByUser: { select: { id: true, fullName: true } },
                emailTemplate: { select: { id: true, name: true } },
              },
            },
          },
        },
        emailTemplate: { select: { id: true, name: true, purpose: true } },
        approvedByUser: { select: { id: true, fullName: true } },
      },
    });

    if (!message) {
      throw new ServiceError("EMAIL_NOT_FOUND", "Email message not found or access denied.", 404);
    }

    if (message.conversationId && message.conversation && message.conversation.unreadCount > 0) {
      await tx.conversation.update({
        where: { id: message.conversationId },
        data: { unreadCount: 0 },
      });
    }

    return message;
  });
}

async function dispatchEmailRecord(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    messageId: string;
    actorUserId?: string;
    fromEmail: string;
    fromName?: string | null;
    replyToEmail?: string | null;
    toEmail: string;
    ccEmails: string[];
    subject: string;
    bodyText: string;
    htmlBody?: string | null;
    attachments?: Array<{ filename: string; mimeType: string; sizeBytes: number }>;
    leadId?: string | null;
    conversationId?: string | null;
    ipAddress?: string | null;
  }
) {
  const integration = await tx.integration.findUnique({
    where: { companyId_channel: { companyId: params.companyId, channel: "EMAIL" } },
  });
  const cfg = (integration?.configJson ?? {}) as EmailConfigJson;
  const provider = createEmailProvider(integration);

  const senderEmail = params.fromEmail || cfg.fromEmail || "noreply@estateai.local";
  const senderName = params.fromName ?? cfg.fromName ?? "EstateAI Property Advisory";
  const unsubscribeToken = createSignedUnsubscribeToken(params.companyId, params.toEmail);
  const appBaseUrl = getServerEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const unsubscribeUrl = `${appBaseUrl}/api/v1/email/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`;

  const sendResult = await provider.sendEmail({
    fromEmail: senderEmail,
    fromName: senderName,
    replyToEmail: params.replyToEmail ?? cfg.replyToEmail ?? senderEmail,
    toEmail: params.toEmail,
    ccEmails: params.ccEmails,
    subject: params.subject,
    bodyText: `${params.bodyText}\n\n---\nTo unsubscribe from email updates: ${unsubscribeUrl}`,
    htmlBody: params.htmlBody,
    attachments: params.attachments,
    unsubscribeUrl,
  });

  const now = new Date();
  const updated = await tx.communicationLog.update({
    where: { id: params.messageId },
    data: {
      fromEmail: senderEmail,
      status: sendResult.status,
      providerMessageId: sendResult.providerMessageId ?? null,
      errorMessage: sendResult.errorMessage ?? null,
      sentAt: sendResult.ok ? now : null,
      failedAt: sendResult.ok ? null : now,
    },
  });

  if (params.conversationId) {
    await tx.conversation.update({
      where: { id: params.conversationId },
      data: {
        lastMessageAt: now,
        lastMessagePreview: `${params.subject}: ${params.bodyText}`.slice(0, 240),
      },
    });
  }

  await tx.automationEvent.create({
    data: {
      companyId: params.companyId,
      eventType: sendResult.ok ? "email.sent" : "email.failed",
      aggregateType: "communication_log",
      aggregateId: params.messageId,
      payloadJson: {
        providerMode: provider.mode,
        status: sendResult.status,
        toEmail: params.toEmail,
      },
      status: sendResult.ok ? "COMPLETED" : "FAILED",
      lastError: sendResult.errorMessage ?? null,
      processedAt: now,
    },
  });

  if (params.leadId && sendResult.ok) {
    await tx.leadActivity.create({
      data: {
        companyId: params.companyId,
        leadId: params.leadId,
        actorUserId: params.actorUserId ?? null,
        activityType: "UPDATED",
        summary: `Outbound email sent: "${params.subject.slice(0, 120)}"`,
      },
    });
  }

  await writeAuditLog(
    {
      companyId: params.companyId,
      actorUserId: params.actorUserId ?? null,
      action: sendResult.ok ? "email.sent" : "email.send_failed",
      resourceType: "communication_log",
      resourceId: params.messageId,
      metadata: {
        toEmail: params.toEmail,
        providerMode: provider.mode,
        status: sendResult.status,
      },
      ipAddress: params.ipAddress,
    },
    tx
  );

  return { message: updated, providerMode: provider.mode };
}

export async function composeOrSaveEmail(
  ctx: AuthContext,
  input: EmailComposeInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const toEmail = normalizeEmail(input.toEmail);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    if (ctx.role === "SALES_REP" && input.leadId) {
      const owned = await tx.lead.findFirst({
        where: { id: input.leadId, companyId, assignedToUserId: ctx.userId },
      });
      if (!owned) {
        throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or not assigned to you.", 404);
      }
    }

    if (input.action !== "SAVE_DRAFT") {
      await assertEmailNotSuppressed(tx, companyId, toEmail);
    }

    let finalSubject = input.subject;
    let finalBody = input.bodyText;
    let usedTemplateId: string | null = null;

    if (input.templateId) {
      const tpl = await tx.emailTemplate.findFirst({
        where: { id: input.templateId, companyId },
      });
      if (!tpl) {
        throw new ServiceError("EMAIL_TEMPLATE_NOT_FOUND", "Email template not found.", 404);
      }
      if (input.action !== "SAVE_DRAFT" && tpl.status !== "APPROVED") {
        throw new ServiceError(
          "EMAIL_TEMPLATE_NOT_APPROVED",
          "Only APPROVED templates can be sent or scheduled.",
          400
        );
      }
      usedTemplateId = tpl.id;
      if (input.templateVariables) {
        finalSubject = renderEmailTemplateString(finalSubject, input.templateVariables);
        finalBody = renderEmailTemplateString(finalBody, input.templateVariables);
      }
      if (hasHeaderInjection(finalSubject)) {
        throw new ServiceError("INVALID_EMAIL_HEADER", "Rendered subject contains invalid CR/LF.", 400);
      }
    }

    const { lead, conversation } = await findOrLinkEmailLeadAndConversation(tx, {
      companyId,
      email: toEmail,
      subject: finalSubject,
      preferredLeadId: input.leadId,
      actorUserId: ctx.userId,
      sourceOnCreate: "MANUAL",
    });

    if (
      ctx.role === "SALES_REP" &&
      lead.assignedToUserId &&
      lead.assignedToUserId !== ctx.userId
    ) {
      throw new AuthorizationError(
        "Sales representatives can only email leads assigned to them.",
        "FORBIDDEN_INSUFFICIENT_PERMISSION",
        403
      );
    }

    const initialStatus =
      input.action === "SAVE_DRAFT"
        ? "DRAFT"
        : input.action === "SCHEDULE"
          ? "SCHEDULED"
          : "QUEUED";

    const scheduledDate = input.scheduledAt ? new Date(input.scheduledAt) : null;
    const integration = await tx.integration.findUnique({
      where: { companyId_channel: { companyId, channel: "EMAIL" } },
    });
    const cfg = (integration?.configJson ?? {}) as EmailConfigJson;
    const fromEmail = cfg.fromEmail || "advisory@estateai.local";

    const created = await tx.communicationLog.create({
      data: {
        companyId,
        leadId: lead.id,
        conversationId: conversation.id,
        emailTemplateId: usedTemplateId,
        channel: "EMAIL",
        direction: "OUTBOUND",
        status: initialStatus,
        subject: finalSubject,
        fromEmail,
        toEmail,
        ccEmailsJson: input.ccEmails,
        bodyText: finalBody,
        htmlBody: input.htmlBody ?? null,
        attachmentsJson: input.attachments,
        scheduledAt: initialStatus === "SCHEDULED" ? scheduledDate : null,
        requiresApproval: false,
        approvedByUserId: input.action === "SEND_NOW" ? ctx.userId : null,
        approvedAt: input.action === "SEND_NOW" ? new Date() : null,
      },
    });

    if (input.action === "SEND_NOW") {
      return dispatchEmailRecord(tx, {
        companyId,
        messageId: created.id,
        actorUserId: ctx.userId,
        fromEmail,
        fromName: cfg.fromName,
        replyToEmail: cfg.replyToEmail,
        toEmail,
        ccEmails: input.ccEmails,
        subject: finalSubject,
        bodyText: finalBody,
        htmlBody: input.htmlBody,
        attachments: input.attachments,
        leadId: lead.id,
        conversationId: conversation.id,
        ipAddress,
      });
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: initialStatus === "SCHEDULED" ? "email.scheduled" : "email.draft_saved",
        resourceType: "communication_log",
        resourceId: created.id,
        metadata: { toEmail, status: initialStatus },
        ipAddress,
      },
      tx
    );

    return { message: created, providerMode: cfg.mode ?? "SIMULATED" };
  });
}

export async function approveAndSendEmail(
  ctx: AuthContext,
  messageId: string,
  input: ApproveEmailDraftInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "leads:write");
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const existing = await tx.communicationLog.findFirst({
      where: {
        id: messageId,
        companyId: scope.companyId,
        channel: "EMAIL",
        ...(scope.scopedUserId
          ? {
              OR: [
                { lead: { assignedToUserId: scope.scopedUserId } },
                { conversation: { assignedToUserId: scope.scopedUserId } },
              ],
            }
          : {}),
      },
    });
    if (!existing) {
      throw new ServiceError("EMAIL_NOT_FOUND", "Email draft not found or access denied.", 404);
    }
    if (!["PENDING_APPROVAL", "DRAFT"].includes(existing.status)) {
      throw new ServiceError(
        "INVALID_DRAFT_STATE",
        `Email status '${existing.status}' cannot be approved for dispatch.`,
        400
      );
    }
    if (!existing.toEmail) {
      throw new ServiceError("MISSING_RECIPIENT", "Recipient email address is missing.", 400);
    }

    await assertEmailNotSuppressed(tx, scope.companyId, existing.toEmail);

    const nextSubject = input.subject ?? existing.subject ?? "Property Advisory Update";
    const nextBody = input.bodyText ?? existing.bodyText ?? "";
    const scheduledDate = input.scheduledAt ? new Date(input.scheduledAt) : null;
    const now = new Date();

    await tx.communicationLog.update({
      where: { id: existing.id },
      data: {
        subject: nextSubject,
        bodyText: nextBody,
        requiresApproval: false,
        approvedByUserId: ctx.userId,
        approvedAt: now,
        ...(scheduledDate ? { status: "SCHEDULED", scheduledAt: scheduledDate } : {}),
      },
    });

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "email.draft_approved",
        resourceType: "communication_log",
        resourceId: existing.id,
        metadata: { toEmail: existing.toEmail, scheduled: Boolean(scheduledDate) },
        ipAddress,
      },
      tx
    );

    if (scheduledDate) {
      const updated = await tx.communicationLog.findUnique({ where: { id: existing.id } });
      return { message: updated, scheduled: true };
    }

    const ccEmails = Array.isArray(existing.ccEmailsJson)
      ? (existing.ccEmailsJson as string[])
      : [];
    const attachments = Array.isArray(existing.attachmentsJson)
      ? (existing.attachmentsJson as Array<{ filename: string; mimeType: string; sizeBytes: number }>)
      : [];

    return dispatchEmailRecord(tx, {
      companyId: scope.companyId,
      messageId: existing.id,
      actorUserId: ctx.userId,
      fromEmail: existing.fromEmail ?? "advisory@estateai.local",
      toEmail: existing.toEmail,
      ccEmails,
      subject: nextSubject,
      bodyText: nextBody,
      htmlBody: existing.htmlBody,
      attachments,
      leadId: existing.leadId,
      conversationId: existing.conversationId,
      ipAddress,
    });
  });
}

export async function retryFailedEmail(
  ctx: AuthContext,
  messageId: string,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "leads:write");
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const existing = await tx.communicationLog.findFirst({
      where: {
        id: messageId,
        companyId: scope.companyId,
        channel: "EMAIL",
        ...(scope.scopedUserId
          ? {
              OR: [
                { lead: { assignedToUserId: scope.scopedUserId } },
                { conversation: { assignedToUserId: scope.scopedUserId } },
              ],
            }
          : {}),
      },
    });
    if (!existing) {
      throw new ServiceError("EMAIL_NOT_FOUND", "Email record not found or access denied.", 404);
    }
    if (existing.status !== "FAILED") {
      throw new ServiceError("NOT_FAILED_EMAIL", "Only FAILED emails can be retried.", 400);
    }
    if (existing.retryCount >= 3) {
      throw new ServiceError("MAX_RETRIES_REACHED", "Maximum retry limit (3) reached for this email.", 400);
    }
    if (!existing.toEmail) {
      throw new ServiceError("MISSING_RECIPIENT", "Recipient email address is missing.", 400);
    }

    await assertEmailNotSuppressed(tx, scope.companyId, existing.toEmail);

    await tx.communicationLog.update({
      where: { id: existing.id },
      data: { retryCount: { increment: 1 } },
    });

    const ccEmails = Array.isArray(existing.ccEmailsJson)
      ? (existing.ccEmailsJson as string[])
      : [];
    const attachments = Array.isArray(existing.attachmentsJson)
      ? (existing.attachmentsJson as Array<{ filename: string; mimeType: string; sizeBytes: number }>)
      : [];

    return dispatchEmailRecord(tx, {
      companyId: scope.companyId,
      messageId: existing.id,
      actorUserId: ctx.userId,
      fromEmail: existing.fromEmail ?? "advisory@estateai.local",
      toEmail: existing.toEmail,
      ccEmails,
      subject: existing.subject ?? "Property Advisory Follow-up",
      bodyText: existing.bodyText ?? "",
      htmlBody: existing.htmlBody,
      attachments,
      leadId: existing.leadId,
      conversationId: existing.conversationId,
      ipAddress,
    });
  });
}

export async function dispatchDueScheduledEmails(
  ctx: AuthContext,
  targetCompanyId?: string,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const due = await tx.communicationLog.findMany({
      where: {
        companyId,
        channel: "EMAIL",
        status: "SCHEDULED",
        scheduledAt: { lte: new Date() },
      },
      orderBy: { scheduledAt: "asc" },
      take: 50,
    });

    let sent = 0;
    let suppressed = 0;
    let failed = 0;

    for (const msg of due) {
      if (!msg.toEmail) {
        failed++;
        continue;
      }
      try {
        await assertEmailNotSuppressed(tx, companyId, msg.toEmail);
      } catch {
        await tx.communicationLog.update({
          where: { id: msg.id },
          data: {
            status: "FAILED",
            failedAt: new Date(),
            errorMessage: "Cancelled at dispatch: recipient suppressed or opted out.",
          },
        });
        suppressed++;
        continue;
      }

      const ccEmails = Array.isArray(msg.ccEmailsJson) ? (msg.ccEmailsJson as string[]) : [];
      const attachments = Array.isArray(msg.attachmentsJson)
        ? (msg.attachmentsJson as Array<{ filename: string; mimeType: string; sizeBytes: number }>)
        : [];
      const res = await dispatchEmailRecord(tx, {
        companyId,
        messageId: msg.id,
        actorUserId: ctx.userId,
        fromEmail: msg.fromEmail ?? "advisory@estateai.local",
        toEmail: msg.toEmail,
        ccEmails,
        subject: msg.subject ?? "Scheduled Advisory Update",
        bodyText: msg.bodyText ?? "",
        htmlBody: msg.htmlBody,
        attachments,
        leadId: msg.leadId,
        conversationId: msg.conversationId,
        ipAddress,
      });
      if (res.message.status === "FAILED") failed++;
      else sent++;
    }

    return { processed: due.length, sent, suppressed, failed };
  });
}

export async function listEmailCampaigns(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", (tx) =>
    tx.emailCampaign.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      include: {
        template: { select: { id: true, name: true, status: true, purpose: true } },
        createdByUser: { select: { id: true, fullName: true } },
      },
    })
  );
}

export async function createEmailCampaign(
  ctx: AuthContext,
  input: CreateEmailCampaignInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const tpl = await tx.emailTemplate.findFirst({
      where: { id: input.templateId, companyId },
    });
    if (!tpl) {
      throw new ServiceError("EMAIL_TEMPLATE_NOT_FOUND", "Campaign template not found.", 404);
    }
    if (tpl.status !== "APPROVED") {
      throw new ServiceError(
        "EMAIL_TEMPLATE_NOT_APPROVED",
        "Campaigns require an APPROVED email template.",
        400
      );
    }

    const suppressedRows = await tx.emailSuppression.findMany({
      where: { companyId },
      select: { email: true },
    });
    const suppressedSet = new Set(suppressedRows.map((s) => normalizeEmail(s.email)));

    const leads = await tx.lead.findMany({
      where: {
        companyId,
        archivedAt: null,
        emailOptIn: true,
        email: { not: null },
        ...(input.leadStatuses.length > 0 ? { status: { in: input.leadStatuses } } : {}),
      },
      select: { email: true },
    });

    const eligibleCount = leads.filter(
      (l) => l.email && !suppressedSet.has(normalizeEmail(l.email))
    ).length;

    const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
    const status: EmailCampaignStatus = scheduledAt ? "SCHEDULED" : "DRAFT";

    const campaign = await tx.emailCampaign.create({
      data: {
        companyId,
        templateId: tpl.id,
        createdByUserId: ctx.userId,
        name: input.name,
        subject: input.subject,
        status,
        segmentFilterJson: { leadStatuses: input.leadStatuses },
        scheduledAt,
        totalRecipients: eligibleCount,
      },
      include: {
        template: { select: { id: true, name: true, status: true, purpose: true } },
        createdByUser: { select: { id: true, fullName: true } },
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "email.campaign_created",
        resourceType: "email_campaign",
        resourceId: campaign.id,
        metadata: { name: campaign.name, eligibleCount, status },
        ipAddress,
      },
      tx
    );

    return campaign;
  });
}

export async function updateEmailCampaignStatus(
  ctx: AuthContext,
  campaignId: string,
  input: UpdateEmailCampaignInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const campaign = await tx.emailCampaign.findFirst({
      where: { id: campaignId, companyId },
      include: { template: true },
    });
    if (!campaign) {
      throw new ServiceError("CAMPAIGN_NOT_FOUND", "Email campaign not found.", 404);
    }

    if (input.action === "PAUSE" || input.action === "CANCEL") {
      const nextStatus = input.action === "PAUSE" ? "PAUSED" : "CANCELLED";
      return tx.emailCampaign.update({
        where: { id: campaign.id },
        data: { status: nextStatus },
        include: {
          template: { select: { id: true, name: true, status: true, purpose: true } },
          createdByUser: { select: { id: true, fullName: true } },
        },
      });
    }

    if (campaign.template.status !== "APPROVED") {
      throw new ServiceError(
        "EMAIL_TEMPLATE_NOT_APPROVED",
        "Cannot launch campaign without an APPROVED template.",
        400
      );
    }

    if (input.action === "SCHEDULE") {
      if (!input.scheduledAt) {
        throw new ServiceError("MISSING_SCHEDULE_TIME", "Scheduled timestamp is required.", 400);
      }
      return tx.emailCampaign.update({
        where: { id: campaign.id },
        data: { status: "SCHEDULED", scheduledAt: new Date(input.scheduledAt) },
        include: {
          template: { select: { id: true, name: true, status: true, purpose: true } },
          createdByUser: { select: { id: true, fullName: true } },
        },
      });
    }

    // LAUNCH: dispatch strictly to opted-in, non-suppressed leads
    const company = await tx.company.findUnique({ where: { id: companyId }, select: { name: true } });
    const integration = await tx.integration.findUnique({
      where: { companyId_channel: { companyId, channel: "EMAIL" } },
    });
    const cfg = (integration?.configJson ?? {}) as EmailConfigJson;
    const fromEmail = cfg.fromEmail || "advisory@estateai.local";

    const suppressedRows = await tx.emailSuppression.findMany({
      where: { companyId },
      select: { email: true },
    });
    const suppressedSet = new Set(suppressedRows.map((s) => normalizeEmail(s.email)));

    const seg = (campaign.segmentFilterJson ?? {}) as { leadStatuses?: string[] };
    const statusFilter =
      Array.isArray(seg.leadStatuses) && seg.leadStatuses.length > 0
        ? (seg.leadStatuses as Prisma.EnumLeadStatusFilter<"Lead">["in"])
        : undefined;

    const leads = await tx.lead.findMany({
      where: {
        companyId,
        archivedAt: null,
        emailOptIn: true,
        email: { not: null },
        ...(statusFilter ? { status: { in: statusFilter } } : {}),
      },
      include: { assignedToUser: { select: { fullName: true } } },
      take: 200,
    });

    const eligibleLeads = leads.filter(
      (l) => l.email && !suppressedSet.has(normalizeEmail(l.email))
    );

    const now = new Date();
    let sentCount = 0;
    let failedCount = 0;

    for (const lead of eligibleLeads) {
      if (!lead.email) continue;
      const recipientEmail = normalizeEmail(lead.email);
      const vars = {
        name: lead.fullName,
        company: company?.name ?? "EstateAI",
        advisor: lead.assignedToUser?.fullName ?? "Sales Advisory",
        location: lead.preferredLocation ?? "your preferred location",
        configuration: lead.preferredBhk ? `${lead.preferredBhk} BHK` : "selected homes",
        property: "our available residences",
        date: "this week",
      };
      const renderedSubject = renderEmailTemplateString(campaign.subject, vars);
      const renderedBody = renderEmailTemplateString(campaign.template.bodyText, vars);
      const { conversation } = await findOrLinkEmailLeadAndConversation(tx, {
        companyId,
        email: recipientEmail,
        contactName: lead.fullName,
        subject: renderedSubject,
        preferredLeadId: lead.id,
        actorUserId: ctx.userId,
      });

      const log = await tx.communicationLog.create({
        data: {
          companyId,
          leadId: lead.id,
          conversationId: conversation.id,
          emailTemplateId: campaign.templateId,
          emailCampaignId: campaign.id,
          channel: "EMAIL",
          direction: "OUTBOUND",
          status: "QUEUED",
          subject: renderedSubject,
          fromEmail,
          toEmail: recipientEmail,
          bodyText: renderedBody,
          approvedByUserId: ctx.userId,
          approvedAt: now,
        },
      });

      const dispatched = await dispatchEmailRecord(tx, {
        companyId,
        messageId: log.id,
        actorUserId: ctx.userId,
        fromEmail,
        fromName: cfg.fromName,
        replyToEmail: cfg.replyToEmail,
        toEmail: recipientEmail,
        ccEmails: [],
        subject: renderedSubject,
        bodyText: renderedBody,
        leadId: lead.id,
        conversationId: conversation.id,
        ipAddress,
      });

      if (dispatched.message.status === "FAILED") failedCount++;
      else sentCount++;
    }

    const updated = await tx.emailCampaign.update({
      where: { id: campaign.id },
      data: {
        status: "COMPLETED",
        startedAt: now,
        completedAt: new Date(),
        totalRecipients: eligibleLeads.length,
        sentCount,
        failedCount,
      },
      include: {
        template: { select: { id: true, name: true, status: true, purpose: true } },
        createdByUser: { select: { id: true, fullName: true } },
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "email.campaign_completed",
        resourceType: "email_campaign",
        resourceId: campaign.id,
        metadata: { totalRecipients: eligibleLeads.length, sentCount, failedCount },
        ipAddress,
      },
      tx
    );

    return updated;
  });
}

export interface NormalizedEmailWebhookPayload {
  companyId?: string;
  events: Array<
    | {
        kind: "INBOUND";
        externalEventId: string;
        fromEmail: string;
        fromName?: string;
        subject: string;
        bodyText: string;
      }
    | {
        kind: "STATUS";
        externalEventId: string;
        providerMessageId: string;
        status: "delivered" | "opened" | "clicked" | "bounced" | "complained" | "failed";
        errorMessage?: string;
      }
  >;
}

export async function processNormalizedEmailEvents(params: {
  companyId: string;
  companyName: string;
  rawPayloadHash: string;
  payload: NormalizedEmailWebhookPayload;
}) {
  const { companyId, companyName, rawPayloadHash, payload } = params;
  let processedInbound = 0;
  let updatedStatuses = 0;
  let duplicatesIgnored = 0;

  for (const evt of payload.events) {
    if (evt.kind === "STATUS") {
      const dedupId = `email_status:${evt.externalEventId}`;
      const res = await runInTenantTransaction(companyId, false, async (tx) => {
        const dup = await tx.webhookEvent.findUnique({
          where: {
            companyId_channel_externalEventId: {
              companyId,
              channel: "EMAIL",
              externalEventId: dedupId,
            },
          },
        });
        if (dup) return { duplicate: true };

        await tx.webhookEvent.create({
          data: {
            companyId,
            channel: "EMAIL",
            externalEventId: dedupId,
            eventType: `email.status.${evt.status}`,
            payloadHash: rawPayloadHash,
            status: "PROCESSED",
          },
        });

        const integ = await tx.integration.findUnique({
          where: { companyId_channel: { companyId, channel: "EMAIL" } },
        });
        const cfg = (integ?.configJson ?? {}) as EmailConfigJson;
        const telemetryEnabled = Boolean(cfg.trackOpensClicks);

        const log = await tx.communicationLog.findFirst({
          where: { companyId, channel: "EMAIL", providerMessageId: evt.providerMessageId },
        });
        if (!log) return { duplicate: false };

        const now = new Date();
        if (evt.status === "delivered") {
          await tx.communicationLog.update({
            where: { id: log.id },
            data: { status: "DELIVERED", deliveredAt: now },
          });
        } else if (evt.status === "opened" && telemetryEnabled) {
          await tx.communicationLog.update({
            where: { id: log.id },
            data: { status: "OPENED", openedAt: now },
          });
          await emitAutomationEvent(tx, {
            companyId,
            eventType: "email.opened",
            aggregateType: "conversation",
            aggregateId: log.conversationId ?? log.id,
            idempotencyKey: `em:open:${dedupId}`,
            payload: {
              leadId: log.leadId,
              conversationId: log.conversationId,
              communicationLogId: log.id,
            },
          });
        } else if (evt.status === "clicked" && telemetryEnabled) {
          await tx.communicationLog.update({
            where: { id: log.id },
            data: { status: "CLICKED", clickedAt: now },
          });
        } else if (evt.status === "bounced" || evt.status === "complained") {
          const isComplaint = evt.status === "complained";
          await tx.communicationLog.update({
            where: { id: log.id },
            data: {
              status: "BOUNCED",
              bouncedAt: now,
              errorMessage:
                evt.errorMessage ??
                (isComplaint
                  ? "Spam complaint reported by mail provider"
                  : "Hard bounce reported by mail provider"),
            },
          });
          if (log.toEmail) {
            const addr = normalizeEmail(log.toEmail);
            const reason = isComplaint ? "COMPLAINT" : "HARD_BOUNCE";
            await tx.emailSuppression.upsert({
              where: { companyId_email: { companyId, email: addr } },
              create: {
                companyId,
                email: addr,
                reason,
                source: "provider_webhook",
                leadId: log.leadId,
              },
              update: { reason, source: "provider_webhook" },
            });
            if (log.leadId) {
              await tx.leadActivity.create({
                data: {
                  companyId,
                  leadId: log.leadId,
                  activityType: isComplaint ? "EMAIL_UNSUBSCRIBE" : "EMAIL_BOUNCED",
                  summary: isComplaint
                    ? `Email spam complaint suppressed (${addr})`
                    : `Email bounced (${addr}): ${evt.errorMessage ?? "Hard bounce"}`,
                },
              });
            }
          }
        } else if (evt.status === "failed") {
          await tx.communicationLog.update({
            where: { id: log.id },
            data: {
              status: "FAILED",
              failedAt: now,
              errorMessage: evt.errorMessage ?? "Email delivery failed",
            },
          });
        }

        return { duplicate: false };
      });

      if (res.duplicate) duplicatesIgnored++;
      else updatedStatuses++;
      continue;
    }

    // Inbound Email Event
    if (hasHeaderInjection(evt.subject) || hasHeaderInjection(evt.fromEmail)) {
      throw new ServiceError("INVALID_EMAIL_HEADER", "Inbound email contains invalid CR/LF headers.", 400);
    }

    const dedupId = `email_inbound:${evt.externalEventId}`;
    const inboundSetup = await runInTenantTransaction(companyId, false, async (tx) => {
      const dup = await tx.webhookEvent.findUnique({
        where: {
          companyId_channel_externalEventId: {
            companyId,
            channel: "EMAIL",
            externalEventId: dedupId,
          },
        },
      });
      if (dup) return { duplicate: true as const };

      await tx.webhookEvent.create({
        data: {
          companyId,
          channel: "EMAIL",
          externalEventId: dedupId,
          eventType: "email.inbound",
          payloadHash: rawPayloadHash,
          status: "PROCESSED",
        },
      });

      const fromAddr = normalizeEmail(evt.fromEmail);
      const { lead, customer, conversation } = await findOrLinkEmailLeadAndConversation(tx, {
        companyId,
        email: fromAddr,
        contactName: evt.fromName,
        subject: evt.subject,
        sourceOnCreate: "WEBSITE",
      });

      const lowerBody = `${evt.subject} ${evt.bodyText}`.toLowerCase();
      const wantsUnsubscribe = UNSUBSCRIBE_KEYWORDS.some((kw) => lowerBody.includes(kw));
      const now = new Date();

      const inboundLog = await tx.communicationLog.create({
        data: {
          companyId,
          leadId: lead.id,
          conversationId: conversation.id,
          channel: "EMAIL",
          direction: "INBOUND",
          status: "REPLIED",
          providerMessageId: evt.externalEventId,
          subject: evt.subject,
          fromEmail: fromAddr,
          toEmail: "inbox@estateai.local",
          bodyText: evt.bodyText,
          repliedAt: now,
        },
      });

      if (wantsUnsubscribe) {
        await tx.emailSuppression.upsert({
          where: { companyId_email: { companyId, email: fromAddr } },
          create: {
            companyId,
            email: fromAddr,
            reason: "UNSUBSCRIBE",
            source: "inbound_reply",
            leadId: lead.id,
          },
          update: { reason: "UNSUBSCRIBE", source: "inbound_reply" },
        });
        await tx.lead.update({
          where: { id: lead.id },
          data: { emailOptIn: false, emailUnsubscribedAt: now },
        });
        await tx.conversation.update({
          where: { id: conversation.id },
          data: { status: "OPTED_OUT", aiEnabled: false, unreadCount: { increment: 1 }, lastMessageAt: now, lastMessagePreview: evt.subject.slice(0, 240) },
        });
        await tx.leadActivity.create({
          data: {
            companyId,
            leadId: lead.id,
            customerId: customer?.id ?? null,
            activityType: "EMAIL_UNSUBSCRIBE",
            summary: `Lead unsubscribed via inbound email reply (${fromAddr})`,
          },
        });
        return { duplicate: false as const, skipAi: true as const };
      }

      const integ = await tx.integration.findUnique({
        where: { companyId_channel: { companyId, channel: "EMAIL" } },
      });
      const cfg = (integ?.configJson ?? {}) as EmailConfigJson;
      const shouldDraftAi = (cfg.autoDraftAiReplies ?? true) && conversation.aiEnabled;

      await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          unreadCount: { increment: 1 },
          lastCustomerMessageAt: now,
          lastMessageAt: now,
          lastMessagePreview: `${evt.subject}: ${evt.bodyText}`.slice(0, 240),
          subject: evt.subject.slice(0, 240),
        },
      });

      await emitAutomationEvent(tx, {
        companyId,
        eventType: "email.replied",
        aggregateType: "conversation",
        aggregateId: conversation.id,
        idempotencyKey: `em:replied:${dedupId}`,
        payload: {
          leadId: lead.id,
          conversationId: conversation.id,
          messageId: inboundLog.id,
        },
      });

      await tx.leadActivity.create({
        data: {
          companyId,
          leadId: lead.id,
          customerId: customer?.id ?? null,
          activityType: "UPDATED",
          summary: `Inbound email received: "${evt.subject.slice(0, 120)}"`,
        },
      });

      if (!shouldDraftAi) {
        return { duplicate: false as const, skipAi: true as const };
      }

      const [recentMessages, hybridAvailable] = await Promise.all([
        tx.communicationLog.findMany({
          where: { conversationId: conversation.id, channel: "EMAIL" },
          orderBy: { createdAt: "desc" },
          take: 6,
          select: { direction: true, bodyText: true },
        }),
        searchHybridProperties(tx, {
          companyId,
          leadId: lead.id,
          query: `${evt.subject ?? ""} ${evt.bodyText ?? ""}`.trim(),
          location: lead.preferredLocation,
          propertyType: lead.preferredPropertyType,
          bhk: lead.preferredBhk,
          budgetMin: lead.budgetMin ? Number(lead.budgetMin) : null,
          budgetMax: lead.budgetMax ? Number(lead.budgetMax) : null,
          intent: lead.intent,
          limit: 25,
          strictStructuredFilters: false,
        }),
      ]);
      const availableProperties = hybridAvailable.items;

      return {
        duplicate: false as const,
        skipAi: false as const,
        inboundLogId: inboundLog.id,
        conversationId: conversation.id,
        fromAddr,
        lead: {
          id: lead.id,
          fullName: lead.fullName,
          email: lead.email,
          phone: lead.phone,
          status: lead.status,
          intent: lead.intent,
          budgetMin: lead.budgetMin ? Number(lead.budgetMin) : null,
          budgetMax: lead.budgetMax ? Number(lead.budgetMax) : null,
          preferredLocation: lead.preferredLocation,
          preferredPropertyType: lead.preferredPropertyType,
          preferredBhk: lead.preferredBhk,
          purchaseTimeline: lead.purchaseTimeline,
        },
        recentMessages: recentMessages.reverse(),
        availableProperties: availableProperties.map((p) => ({
          id: p.id,
          title: p.title,
          location: p.location,
          propertyType: p.propertyType,
          bhk: p.bhk,
          price: p.price ? Number(p.price) : null,
          status: p.status,
        })),
      };
    });

    if (inboundSetup.duplicate) {
      duplicatesIgnored++;
      continue;
    }

    processedInbound++;
    if (inboundSetup.skipAi) continue;

    const aiResult = await runAiEmailAgent({
      companyId,
      companyName,
      conversationId: inboundSetup.conversationId,
      subject: evt.subject,
      bodyText: evt.bodyText,
      senderName: evt.fromName,
      lead: inboundSetup.lead,
      recentMessages: inboundSetup.recentMessages,
      availableProperties: inboundSetup.availableProperties,
    });

    await runInTenantTransaction(companyId, false, async (tx) => {
      const ext = aiResult.extracted_updates;
      const topPropId = aiResult.recommended_property_ids[0] ?? null;

      await tx.lead.update({
        where: { id: inboundSetup.lead.id },
        data: {
          ...(ext.full_name ? { fullName: ext.full_name } : {}),
          ...(ext.phone && !inboundSetup.lead.phone ? { phone: ext.phone } : {}),
          ...(ext.intent ? { intent: ext.intent } : {}),
          ...(ext.budget_min !== undefined ? { budgetMin: ext.budget_min } : {}),
          ...(ext.budget_max !== undefined ? { budgetMax: ext.budget_max } : {}),
          ...(ext.preferred_location ? { preferredLocation: ext.preferred_location } : {}),
          ...(ext.preferred_property_type ? { preferredPropertyType: ext.preferred_property_type } : {}),
          ...(ext.preferred_bhk !== undefined ? { preferredBhk: ext.preferred_bhk } : {}),
          ...(ext.purchase_timeline ? { purchaseTimeline: ext.purchase_timeline } : {}),
          ...(ext.next_status ? { status: ext.next_status } : {}),
          ...(ext.next_action ? { nextAction: ext.next_action } : {}),
          ...(topPropId ? { interestedPropertyId: topPropId } : {}),
          ...(ext.next_status === "QUALIFIED" ? { qualifiedAt: new Date() } : {}),
        },
      });

      for (const propId of aiResult.recommended_property_ids) {
        await tx.leadPropertyInterest.upsert({
          where: { leadId_propertyId: { leadId: inboundSetup.lead.id, propertyId: propId } },
          create: {
            companyId,
            leadId: inboundSetup.lead.id,
            propertyId: propId,
            notes: "Recommended by LangGraph AI Email Assistant",
          },
          update: {},
        });
      }

      if (aiResult.schedule_follow_up) {
        const dueAt = new Date(
          Date.now() + aiResult.schedule_follow_up.due_hours_from_now * 60 * 60 * 1000
        );
        await tx.followUp.create({
          data: {
            companyId,
            leadId: inboundSetup.lead.id,
            title: aiResult.schedule_follow_up.title,
            followUpType: aiResult.schedule_follow_up.follow_up_type,
            priority: aiResult.schedule_follow_up.priority,
            dueAt,
            notes: "Suggested by LangGraph AI Email Assistant",
          },
        });
        await tx.leadActivity.create({
          data: {
            companyId,
            leadId: inboundSetup.lead.id,
            activityType: "FOLLOW_UP_CREATED",
            summary: `AI scheduled email follow-up: ${aiResult.schedule_follow_up.title}`,
          },
        });
      }

      if (ext.next_status === "QUALIFIED") {
        await tx.leadActivity.create({
          data: {
            companyId,
            leadId: inboundSetup.lead.id,
            activityType: "AI_QUALIFIED",
            summary: `Lead qualified via AI Email Assistant: ${aiResult.thread_summary.slice(0, 180)}`,
          },
        });
      }

      if (aiResult.escalate_to_human) {
        await tx.conversation.update({
          where: { id: inboundSetup.conversationId },
          data: {
            status: "HUMAN_HANDOVER",
            aiEnabled: false,
            handoverReason: aiResult.handover_reason ?? "Escalated by AI Email Assistant",
          },
        });
        await tx.leadActivity.create({
          data: {
            companyId,
            leadId: inboundSetup.lead.id,
            activityType: "HUMAN_HANDOVER",
            summary: `Email escalation: ${aiResult.handover_reason ?? "Requires advisor review"}`,
          },
        });
      }

      await tx.communicationLog.update({
        where: { id: inboundSetup.inboundLogId },
        data: { aiSummary: aiResult.thread_summary },
      });

      // Strictly create AI-generated email reply in PENDING_APPROVAL state (requires human approval before sending by default)
      const integ = await tx.integration.findUnique({
        where: { companyId_channel: { companyId, channel: "EMAIL" } },
      });
      const cfg = (integ?.configJson ?? {}) as EmailConfigJson;

      await tx.communicationLog.create({
        data: {
          companyId,
          leadId: inboundSetup.lead.id,
          conversationId: inboundSetup.conversationId,
          channel: "EMAIL",
          direction: "OUTBOUND",
          status: "PENDING_APPROVAL",
          subject: aiResult.draft_subject,
          fromEmail: cfg.fromEmail || "advisory@estateai.local",
          toEmail: inboundSetup.fromAddr,
          bodyText: aiResult.draft_body,
          aiSummary: aiResult.thread_summary,
          isAiGenerated: true,
          requiresApproval: true,
        },
      });

      await tx.automationEvent.create({
        data: {
          companyId,
          eventType: "email.ai_draft_created",
          aggregateType: "conversation",
          aggregateId: inboundSetup.conversationId,
          payloadJson: {
            requiresApproval: true,
            escalated: aiResult.escalate_to_human,
            recommendedPropertyCount: aiResult.recommended_property_ids.length,
          },
          status: "COMPLETED",
          processedAt: new Date(),
        },
      });
    });
  }

  return { processedInbound, updatedStatuses, duplicatesIgnored };
}

export async function ingestSignedEmailWebhook(
  rawBody: string,
  signatureHeader: string | null,
  companyIdQuery?: string,
  timestampHeader?: string | null
) {
  if (timestampHeader !== undefined && timestampHeader !== null) {
    assertValidWebhookTimestamp(timestampHeader);
  }

  let parsed: NormalizedEmailWebhookPayload;
  try {
    parsed = JSON.parse(rawBody) as NormalizedEmailWebhookPayload;
  } catch {
    throw new ServiceError("INVALID_WEBHOOK_JSON", "Malformed JSON webhook body.", 400);
  }

  const companyId = parsed.companyId ?? companyIdQuery;
  if (!companyId) {
    throw new ServiceError("MISSING_TENANT_CONTEXT", "Webhook payload must identify companyId.", 400);
  }

  const integration = await withWebhookIntegrationLookup((tx) =>
    tx.integration.findFirst({
      where: { companyId, channel: "EMAIL" },
      include: { company: { select: { id: true, name: true, status: true } } },
    })
  );
  if (!integration || integration.company.status === "SUSPENDED") {
    throw new ServiceError("UNKNOWN_EMAIL_WEBHOOK", "Email integration not configured for active tenant.", 404);
  }

  const creds = parseEmailCredentials(integration.credentialsEnc);
  if (!creds.webhookSecret || !verifyEmailWebhookSignature(rawBody, signatureHeader, creds.webhookSecret)) {
    throw new ServiceError("INVALID_WEBHOOK_SIGNATURE", "Invalid email webhook signature.", 401);
  }

  const rawPayloadHash = crypto.createHash("sha256").update(rawBody).digest("hex");
  return processNormalizedEmailEvents({
    companyId: integration.company.id,
    companyName: integration.company.name,
    rawPayloadHash,
    payload: parsed,
  });
}

export async function simulateEmailEvent(
  ctx: AuthContext,
  input: SimulateEmailEventInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  const company = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", (tx) =>
    tx.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } })
  );
  if (!company) {
    throw new ServiceError("COMPANY_NOT_FOUND", "Company not found.", 404);
  }

  const externalEventId = input.externalEventId ?? `sim_email_${crypto.randomBytes(8).toString("hex")}`;
  const rawPayloadHash = crypto
    .createHash("sha256")
    .update(JSON.stringify({ externalEventId, input }))
    .digest("hex");

  const payload: NormalizedEmailWebhookPayload =
    input.kind === "INBOUND"
      ? {
          companyId,
          events: [
            {
              kind: "INBOUND",
              externalEventId,
              fromEmail: input.fromEmail,
              fromName: input.fromName,
              subject: input.subject,
              bodyText: input.bodyText,
            },
          ],
        }
      : {
          companyId,
          events: [
            {
              kind: "STATUS",
              externalEventId,
              providerMessageId: input.providerMessageId,
              status: input.status,
              errorMessage: input.errorMessage,
            },
          ],
        };

  const result = await processNormalizedEmailEvents({
    companyId: company.id,
    companyName: company.name,
    rawPayloadHash,
    payload,
  });

  await writeAuditLog({
    companyId,
    actorUserId: ctx.userId,
    action: "email.event_simulated",
    resourceType: "email_webhook",
    metadata: { kind: input.kind, externalEventId, result },
    ipAddress,
  });

  return result;
}
