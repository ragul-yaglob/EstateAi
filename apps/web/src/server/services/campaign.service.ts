import {
  CampaignStatus,
  CommunicationChannel,
  LeadIntent,
  LeadSource,
  LeadStatus,
  Prisma,
} from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, requirePermission } from "@/server/security/rbac";
import { redactPii } from "@/server/ai-agents/pii";
import { writeAuditLog } from "@/server/services/audit.service";
import { emitAutomationEvent } from "@/server/workflows/events";
import {
  ALLOWED_CAMPAIGN_TRANSITIONS,
  CampaignAudiencePreviewInput,
  CampaignListQuery,
  CampaignRecipientsQuery,
  CreateCampaignInput,
  ExecuteSimulatedCampaignInput,
  MaterializeRecipientsInput,
  UpdateCampaignInput,
} from "@/server/validation/stage10";

function resolveScopedCompanyId(ctx: AuthContext, requestedCompanyId?: string): string {
  if (ctx.role === "SUPER_ADMIN") {
    const companyId = requestedCompanyId ?? ctx.companyId ?? null;
    if (!companyId) {
      throw new ServiceError("COMPANY_CONTEXT_REQUIRED", "Company context is required.", 400);
    }
    return companyId;
  }

  if (requestedCompanyId && requestedCompanyId !== ctx.companyId) {
    throw new ServiceError(
      "TENANT_SCOPE_VIOLATION",
      "Cross-tenant campaign access is forbidden.",
      403
    );
  }

  if (!ctx.companyId) {
    throw new ServiceError("COMPANY_CONTEXT_REQUIRED", "Company context is required.", 400);
  }

  return ctx.companyId;
}

export function isValidCampaignTransition(from: CampaignStatus, to: CampaignStatus): boolean {
  if (from === to) return false;
  return ALLOWED_CAMPAIGN_TRANSITIONS[from].includes(to);
}

function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 1) return "***" + (at >= 0 ? trimmed.slice(at) : "");
  return `${trimmed.slice(0, 2)}***${trimmed.slice(at)}`;
}

function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return "****";
  return `${"*".repeat(Math.max(2, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

type ComplianceContact = {
  phone?: string | null;
  email?: string | null;
  whatsappOptIn?: boolean;
  whatsappOptedOutAt?: Date | null;
  emailOptIn?: boolean;
  emailUnsubscribedAt?: Date | null;
  voiceOptIn?: boolean;
};

type ComplianceContext = {
  channel: CommunicationChannel;
  suppressedEmails: Set<string>;
  voiceOptOutPhones: Set<string>;
  globalDndPhones: Set<string>;
  platformVoiceBlocked: boolean;
};

export function evaluateRecipientCompliance(
  contact: ComplianceContact,
  compliance: ComplianceContext
): { eligible: boolean; suppressionReason: string | null } {
  if (compliance.channel === "WHATSAPP") {
    if (!contact.phone?.trim()) {
      return { eligible: false, suppressionReason: "MISSING_PHONE" };
    }
    if (contact.whatsappOptedOutAt != null || contact.whatsappOptIn !== true) {
      return { eligible: false, suppressionReason: "WHATSAPP_OPT_OUT" };
    }
    return { eligible: true, suppressionReason: null };
  }

  if (compliance.channel === "EMAIL") {
    const normalizedEmail = contact.email?.trim().toLowerCase() ?? "";
    if (!normalizedEmail) {
      return { eligible: false, suppressionReason: "MISSING_EMAIL" };
    }
    if (compliance.suppressedEmails.has(normalizedEmail)) {
      return { eligible: false, suppressionReason: "EMAIL_SUPPRESSION" };
    }
    if (contact.emailUnsubscribedAt != null || contact.emailOptIn !== true) {
      return { eligible: false, suppressionReason: "EMAIL_UNSUBSCRIBED" };
    }
    return { eligible: true, suppressionReason: null };
  }

  // VOICE: strict opt-in + tenant opt-out + global DND + platform emergency switch
  if (compliance.platformVoiceBlocked) {
    return { eligible: false, suppressionReason: "PLATFORM_VOICE_DISABLED" };
  }
  const normalizedPhone = contact.phone?.trim() ?? "";
  if (!normalizedPhone) {
    return { eligible: false, suppressionReason: "MISSING_PHONE" };
  }
  if (contact.voiceOptIn !== true) {
    return { eligible: false, suppressionReason: "VOICE_OPT_IN_REQUIRED" };
  }
  if (compliance.voiceOptOutPhones.has(normalizedPhone)) {
    return { eligible: false, suppressionReason: "TENANT_VOICE_OPT_OUT" };
  }
  if (compliance.globalDndPhones.has(normalizedPhone)) {
    return { eligible: false, suppressionReason: "GLOBAL_VOICE_DND" };
  }
  return { eligible: true, suppressionReason: null };
}

async function loadComplianceContext(
  tx: Prisma.TransactionClient,
  companyId: string,
  channel: CommunicationChannel
): Promise<ComplianceContext> {
  const [suppressions, voiceOptOuts, globalDnds, voiceControl] = await Promise.all([
    channel === "EMAIL"
      ? tx.emailSuppression.findMany({
          where: { companyId },
          select: { email: true },
        })
      : Promise.resolve([]),
    channel === "VOICE"
      ? tx.voiceOptOut.findMany({
          where: { companyId },
          select: { phone: true },
        })
      : Promise.resolve([]),
    channel === "VOICE"
      ? tx.globalVoiceDnd.findMany({
          select: { phone: true },
        })
      : Promise.resolve([]),
    channel === "VOICE"
      ? tx.platformVoiceControl.findUnique({
          where: { id: "default" },
          select: { outboundCallingDisabled: true, allVoiceCallingDisabled: true },
        })
      : Promise.resolve(null),
  ]);

  return {
    channel,
    suppressedEmails: new Set(suppressions.map((s) => s.email.trim().toLowerCase())),
    voiceOptOutPhones: new Set(voiceOptOuts.map((o) => o.phone.trim())),
    globalDndPhones: new Set(globalDnds.map((g) => g.phone.trim())),
    platformVoiceBlocked: Boolean(
      voiceControl?.allVoiceCallingDisabled || voiceControl?.outboundCallingDisabled
    ),
  };
}

type AudienceFilterParsed = {
  leadStatuses?: LeadStatus[];
  leadSources?: LeadSource[];
  leadIds?: string[];
  intent?: LeadIntent;
  preferredLocation?: string;
};

function parseAudienceFilter(raw: Record<string, unknown> | undefined): AudienceFilterParsed {
  if (!raw) return {};
  const validStatuses = new Set<string>(Object.values(LeadStatus));
  const validSources = new Set<string>(Object.values(LeadSource));
  const validIntents = new Set<string>(Object.values(LeadIntent));

  const leadStatuses = Array.isArray(raw.leadStatuses)
    ? raw.leadStatuses.filter((v): v is LeadStatus => typeof v === "string" && validStatuses.has(v))
    : undefined;
  const leadSources = Array.isArray(raw.leadSources)
    ? raw.leadSources.filter((v): v is LeadSource => typeof v === "string" && validSources.has(v))
    : undefined;
  const leadIds = Array.isArray(raw.leadIds)
    ? raw.leadIds.filter(
        (value): value is string =>
          typeof value === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            value
          )
      )
    : undefined;
  const intent =
    typeof raw.intent === "string" && validIntents.has(raw.intent)
      ? (raw.intent as LeadIntent)
      : undefined;
  const preferredLocation =
    typeof raw.preferredLocation === "string" && raw.preferredLocation.trim()
      ? raw.preferredLocation.trim()
      : undefined;

  return {
    ...(leadStatuses && leadStatuses.length > 0 ? { leadStatuses } : {}),
    ...(leadSources && leadSources.length > 0 ? { leadSources } : {}),
    ...(leadIds && leadIds.length > 0 ? { leadIds } : {}),
    ...(intent ? { intent } : {}),
    ...(preferredLocation ? { preferredLocation } : {}),
  };
}

export async function listCampaigns(ctx: AuthContext, query: CampaignListQuery) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, query.companyId);
  const skip = (query.page - 1) * query.limit;
  const search = query.search?.trim();

  const where: Prisma.CampaignWhereInput = {
    companyId,
    ...(query.channel ? { channel: query.channel } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [items, total] = await Promise.all([
      tx.campaign.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip,
        take: query.limit,
        include: {
          audiences: { orderBy: { createdAt: "asc" } },
          messages: { orderBy: { createdAt: "asc" } },
          approvals: { orderBy: { createdAt: "desc" }, take: 1 },
        },
      }),
      tx.campaign.count({ where }),
    ]);

    return {
      companyId,
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      items,
    };
  });
}

export async function getCampaignSummary(ctx: AuthContext, requestedCompanyId?: string) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, requestedCompanyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [grouped, agg] = await Promise.all([
      tx.campaign.groupBy({
        by: ["status"],
        where: { companyId },
        _count: { _all: true },
      }),
      tx.campaign.aggregate({
        where: { companyId },
        _sum: {
          totalRecipients: true,
          eligibleRecipients: true,
          suppressedRecipients: true,
          sentCount: true,
          deliveredCount: true,
          failedCount: true,
        },
      }),
    ]);

    const counts: Record<CampaignStatus, number> = {
      DRAFT: 0,
      PENDING_APPROVAL: 0,
      APPROVED: 0,
      SCHEDULED: 0,
      RUNNING: 0,
      PAUSED: 0,
      COMPLETED: 0,
      CANCELLED: 0,
      FAILED: 0,
    };

    let total = 0;
    for (const row of grouped) {
      counts[row.status] = row._count._all;
      total += row._count._all;
    }

    return {
      companyId,
      total,
      draft: counts.DRAFT,
      pendingApproval: counts.PENDING_APPROVAL,
      approved: counts.APPROVED,
      scheduled: counts.SCHEDULED,
      running: counts.RUNNING,
      paused: counts.PAUSED,
      completed: counts.COMPLETED,
      cancelled: counts.CANCELLED,
      failed: counts.FAILED,
      aggregateStats: {
        totalRecipients: agg._sum.totalRecipients ?? 0,
        eligibleRecipients: agg._sum.eligibleRecipients ?? 0,
        suppressedRecipients: agg._sum.suppressedRecipients ?? 0,
        sentCount: agg._sum.sentCount ?? 0,
        deliveredCount: agg._sum.deliveredCount ?? 0,
        failedCount: agg._sum.failedCount ?? 0,
      },
    };
  });
}

export async function listReusableCampaignTemplates(
  ctx: AuthContext,
  channel?: CommunicationChannel,
  requestedCompanyId?: string
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, requestedCompanyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [whatsappTemplates, emailTemplates, voiceAgentConfig] = await Promise.all([
      !channel || channel === "WHATSAPP"
        ? tx.whatsAppTemplate.findMany({
            where: { companyId, status: { in: ["APPROVED", "DRAFT"] } },
            orderBy: { updatedAt: "desc" },
            take: 50,
            select: {
              id: true,
              name: true,
              category: true,
              language: true,
              purpose: true,
              bodyText: true,
              status: true,
            },
          })
        : Promise.resolve([]),
      !channel || channel === "EMAIL"
        ? tx.emailTemplate.findMany({
            where: { companyId },
            orderBy: { updatedAt: "desc" },
            take: 50,
            select: {
              id: true,
              name: true,
              purpose: true,
              subjectTemplate: true,
              bodyText: true,
              status: true,
            },
          })
        : Promise.resolve([]),
      !channel || channel === "VOICE"
        ? tx.voiceAgentConfig.findUnique({
            where: { companyId },
            select: {
              id: true,
              agentName: true,
              language: true,
              greetingEn: true,
              greetingTa: true,
            },
          })
        : Promise.resolve(null),
    ]);

    return {
      companyId,
      whatsappTemplates,
      emailTemplates,
      voiceAgentConfig,
    };
  });
}

export async function getCampaignById(
  ctx: AuthContext,
  campaignId: string,
  requestedCompanyId?: string
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, requestedCompanyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const campaign = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      include: {
        audiences: { orderBy: { createdAt: "asc" } },
        messages: { orderBy: { createdAt: "asc" } },
        approvals: { orderBy: { createdAt: "desc" } },
        executionHistory: { orderBy: { createdAt: "desc" }, take: 50 },
        performanceEvents: { orderBy: { occurredAt: "desc" }, take: 25 },
      },
    });

    if (!campaign) {
      throw new ServiceError("CAMPAIGN_NOT_FOUND", "Campaign not found.", 404);
    }

    return campaign;
  });
}

export async function createCampaign(
  ctx: AuthContext,
  input: CreateCampaignInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, input.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const aiRun = input.aiAssistance
      ? await tx.aiAgentRun.findFirst({
          where: {
            id: input.aiAssistance.agentRunId,
            companyId,
            actorUserId: ctx.userId,
            agentType: "MANAGER_ASSISTANT",
            status: "COMPLETED",
          },
          select: { id: true, outputJson: true, executionMode: true },
        })
      : null;
    if (input.aiAssistance && !aiRun) {
      throw new ServiceError(
        "CAMPAIGN_AI_RUN_NOT_FOUND",
        "The campaign assistant run is unavailable for this tenant or user. Generate the draft again.",
        409
      );
    }

    const assistantOutput =
      aiRun?.outputJson && typeof aiRun.outputJson === "object" && !Array.isArray(aiRun.outputJson)
        ? (aiRun.outputJson as Record<string, unknown>)
        : null;
    const assistantExplanation =
      assistantOutput && typeof assistantOutput.answer === "string"
        ? redactPii(assistantOutput.answer, 1000)
        : null;

    if (input.idempotencyKey) {
      const existing = await tx.campaign.findFirst({
        where: { companyId, idempotencyKey: input.idempotencyKey },
        include: {
          audiences: true,
          messages: true,
          approvals: { orderBy: { createdAt: "desc" } },
          executionHistory: { orderBy: { createdAt: "desc" }, take: 20 },
        },
      });
      if (existing) {
        return { campaign: existing, replayed: true };
      }
    }

    const campaign = await tx.campaign.create({
      data: {
        companyId,
        idempotencyKey: input.idempotencyKey ?? null,
        name: input.name,
        description: input.description ?? null,
        channel: input.channel,
        status: "DRAFT",
        timezone: input.timezone,
        scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
        templateRefType: input.templateRefType ?? null,
        templateRefId: input.templateRefId ?? null,
        createdByUserId: ctx.userId,
        updatedByUserId: ctx.userId,
        metadataJson: {
          executionMode: "SIMULATED",
          ...(input.aiAssistance && aiRun
            ? {
                aiAssistance: {
                  agentRunId: aiRun.id,
                  objective: redactPii(input.aiAssistance.objective, 240),
                  executionMode: aiRun.executionMode,
                  explanation: assistantExplanation,
                  generatedAt: new Date().toISOString(),
                  stage7FollowUpPresetKey: "campaign-lead-follow-up",
                  requiresApproval: true,
                },
              }
            : {}),
        },
      },
    });

    if (input.audience) {
      await tx.campaignAudience.create({
        data: {
          companyId,
          campaignId: campaign.id,
          name: input.audience.name,
          filterJson: input.audience.filterJson as Prisma.InputJsonValue,
          includeLeads: input.audience.includeLeads,
          includeCustomers: input.audience.includeCustomers,
          requireOptIn: input.audience.requireOptIn,
        },
      });
    }

    if (input.message) {
      await tx.campaignMessage.create({
        data: {
          companyId,
          campaignId: campaign.id,
          variantKey: input.message.variantKey,
          channel: input.channel,
          subject: input.message.subject ?? null,
          bodyPreview: input.message.bodyPreview,
          templateRefId: input.message.templateRefId ?? null,
          language: input.message.language,
        },
      });
    }

    await tx.campaignExecutionHistory.create({
      data: {
        companyId,
        campaignId: campaign.id,
        actorUserId: ctx.userId,
        fromStatus: null,
        toStatus: "DRAFT",
        eventType: "CREATED",
        notes: "Campaign draft created in SIMULATED mode.",
      },
    });
    if (input.aiAssistance && aiRun) {
      await tx.campaignExecutionHistory.create({
        data: {
          companyId,
          campaignId: campaign.id,
          actorUserId: ctx.userId,
          fromStatus: "DRAFT",
          toStatus: "DRAFT",
          eventType: "AI_ASSISTED_DRAFT_CREATED",
          notes: assistantExplanation ?? "Draft created from a tenant-scoped campaign assistant run.",
          metadataJson: {
            agentRunId: aiRun.id,
            executionMode: aiRun.executionMode,
            requiresApproval: true,
          },
        },
      });
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "campaign.created",
        resourceType: "campaign",
        resourceId: campaign.id,
        ipAddress,
        metadata: {
          channel: input.channel,
          status: "DRAFT",
        },
      },
      tx
    );

    const full = await tx.campaign.findFirst({
      where: { id: campaign.id, companyId },
      include: {
        audiences: true,
        messages: true,
        approvals: { orderBy: { createdAt: "desc" } },
        executionHistory: { orderBy: { createdAt: "desc" }, take: 20 },
      },
    });

    return { campaign: full, replayed: false };
  });
}

export async function updateCampaign(
  ctx: AuthContext,
  campaignId: string,
  input: UpdateCampaignInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, input.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      include: { audiences: true, messages: true },
    });

    if (!existing) {
      throw new ServiceError("CAMPAIGN_NOT_FOUND", "Campaign not found.", 404);
    }

    if (!["DRAFT", "PAUSED", "FAILED"].includes(existing.status)) {
      throw new ServiceError(
        "CAMPAIGN_NOT_EDITABLE",
        `Campaign in status ${existing.status} cannot be edited.`,
        409
      );
    }

    await tx.campaign.update({
      where: { id: campaignId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        ...(input.scheduledAt !== undefined
          ? { scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null }
          : {}),
        ...(input.templateRefType !== undefined ? { templateRefType: input.templateRefType } : {}),
        ...(input.templateRefId !== undefined ? { templateRefId: input.templateRefId } : {}),
        updatedByUserId: ctx.userId,
      },
    });

    if (input.audience) {
      const firstAudience = existing.audiences[0];
      if (firstAudience) {
        await tx.campaignAudience.update({
          where: { id: firstAudience.id },
          data: {
            name: input.audience.name,
            filterJson: input.audience.filterJson as Prisma.InputJsonValue,
            includeLeads: input.audience.includeLeads,
            includeCustomers: input.audience.includeCustomers,
            requireOptIn: input.audience.requireOptIn,
          },
        });
      } else {
        await tx.campaignAudience.create({
          data: {
            companyId,
            campaignId,
            name: input.audience.name,
            filterJson: input.audience.filterJson as Prisma.InputJsonValue,
            includeLeads: input.audience.includeLeads,
            includeCustomers: input.audience.includeCustomers,
            requireOptIn: input.audience.requireOptIn,
          },
        });
      }
    }

    if (input.message) {
      await tx.campaignMessage.upsert({
        where: {
          companyId_campaignId_variantKey: {
            companyId,
            campaignId,
            variantKey: input.message.variantKey,
          },
        },
        create: {
          companyId,
          campaignId,
          variantKey: input.message.variantKey,
          channel: existing.channel,
          subject: input.message.subject ?? null,
          bodyPreview: input.message.bodyPreview,
          templateRefId: input.message.templateRefId ?? null,
          language: input.message.language,
        },
        update: {
          subject: input.message.subject ?? null,
          bodyPreview: input.message.bodyPreview,
          templateRefId: input.message.templateRefId ?? null,
          language: input.message.language,
        },
      });
    }

    await tx.campaignExecutionHistory.create({
      data: {
        companyId,
        campaignId,
        actorUserId: ctx.userId,
        fromStatus: existing.status,
        toStatus: existing.status,
        eventType: "UPDATED",
        notes: "Campaign configuration updated.",
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "campaign.updated",
        resourceType: "campaign",
        resourceId: campaignId,
        ipAddress,
        metadata: { status: existing.status },
      },
      tx
    );

    return tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      include: {
        audiences: { orderBy: { createdAt: "asc" } },
        messages: { orderBy: { createdAt: "asc" } },
        approvals: { orderBy: { createdAt: "desc" } },
        executionHistory: { orderBy: { createdAt: "desc" }, take: 50 },
        performanceEvents: { orderBy: { occurredAt: "desc" }, take: 25 },
      },
    });
  });
}

async function queryAudienceCandidates(
  tx: Prisma.TransactionClient,
  companyId: string,
  params: {
    channel: CommunicationChannel;
    filterJson: Record<string, unknown>;
    includeLeads: boolean;
    includeCustomers: boolean;
    requireOptIn: boolean;
    limit: number;
  }
) {
  const parsed = parseAudienceFilter(params.filterJson);
  const compliance = await loadComplianceContext(
    tx,
    companyId,
    params.channel
  );

  const leads = params.includeLeads
    ? await tx.lead.findMany({
        where: {
          companyId,
          archivedAt: null,
          ...(parsed.leadStatuses ? { status: { in: parsed.leadStatuses } } : {}),
          ...(parsed.leadSources ? { source: { in: parsed.leadSources } } : {}),
          ...(parsed.leadIds ? { id: { in: parsed.leadIds } } : {}),
          ...(parsed.intent ? { intent: parsed.intent } : {}),
          ...(parsed.preferredLocation
            ? { preferredLocation: { contains: parsed.preferredLocation, mode: "insensitive" } }
            : {}),
        },
        orderBy: { updatedAt: "desc" },
        take: params.limit,
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          status: true,
          source: true,
          intent: true,
          preferredLocation: true,
          whatsappOptIn: true,
          whatsappOptedOutAt: true,
          emailOptIn: true,
          emailUnsubscribedAt: true,
          voiceOptIn: true,
        },
      })
    : [];

  const remaining = Math.max(0, params.limit - leads.length);
  const customers =
    params.includeCustomers && remaining > 0
      ? await tx.customer.findMany({
          where: {
            companyId,
            archivedAt: null,
            ...(parsed.preferredLocation
              ? { preferredLocation: { contains: parsed.preferredLocation, mode: "insensitive" } }
              : {}),
          },
          orderBy: { updatedAt: "desc" },
          take: remaining,
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            preferredLocation: true,
            leads: {
              where: { archivedAt: null },
              take: 1,
              orderBy: { updatedAt: "desc" },
              select: {
                whatsappOptIn: true,
                whatsappOptedOutAt: true,
                emailOptIn: true,
                emailUnsubscribedAt: true,
                voiceOptIn: true,
              },
            },
          },
        })
      : [];

  type CandidateItem = {
    targetType: "LEAD" | "CUSTOMER";
    leadId: string | null;
    customerId: string | null;
    fullName: string;
    maskedContact: string | null;
    statusLabel: string;
    eligible: boolean;
    suppressionReason: string | null;
  };

  const items: CandidateItem[] = [];

  for (const lead of leads) {
    const check = evaluateRecipientCompliance(lead, compliance);
    items.push({
      targetType: "LEAD",
      leadId: lead.id,
      customerId: null,
      fullName: lead.fullName,
      maskedContact:
        params.channel === "EMAIL" ? maskEmail(lead.email) : maskPhone(lead.phone),
      statusLabel: `${lead.status} (${lead.source})`,
      eligible: check.eligible,
      suppressionReason: check.suppressionReason,
    });
  }

  for (const customer of customers) {
    const linkedLead = customer.leads[0];
    const check = evaluateRecipientCompliance(
      {
        email: customer.email,
        phone: customer.phone,
        whatsappOptIn: linkedLead?.whatsappOptIn,
        whatsappOptedOutAt: linkedLead?.whatsappOptedOutAt,
        emailOptIn: linkedLead?.emailOptIn,
        emailUnsubscribedAt: linkedLead?.emailUnsubscribedAt,
        voiceOptIn: linkedLead?.voiceOptIn,
      },
      compliance
    );
    items.push({
      targetType: "CUSTOMER",
      leadId: null,
      customerId: customer.id,
      fullName: customer.fullName,
      maskedContact:
        params.channel === "EMAIL" ? maskEmail(customer.email) : maskPhone(customer.phone),
      statusLabel: "CUSTOMER",
      eligible: check.eligible,
      suppressionReason: check.suppressionReason,
    });
  }

  const eligibleCount = items.filter((item) => item.eligible).length;
  const suppressedCount = items.length - eligibleCount;

  return {
    companyId,
    channel: params.channel,
    platformVoiceBlocked: compliance.platformVoiceBlocked,
    totalMatched: items.length,
    eligibleCount,
    suppressedCount,
    items,
  };
}

export async function previewCampaignAudience(
  ctx: AuthContext,
  input: CampaignAudiencePreviewInput
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, input.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return queryAudienceCandidates(tx, companyId, {
      channel: input.channel,
      filterJson: input.filterJson as Record<string, unknown>,
      includeLeads: input.includeLeads,
      includeCustomers: input.includeCustomers,
      requireOptIn: input.requireOptIn,
      limit: input.limit,
    });
  });
}

export async function materializeCampaignRecipients(
  ctx: AuthContext,
  campaignId: string,
  input: MaterializeRecipientsInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, input.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const campaign = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      include: { audiences: { orderBy: { createdAt: "asc" }, take: 1 } },
    });

    if (!campaign) {
      throw new ServiceError("CAMPAIGN_NOT_FOUND", "Campaign not found.", 404);
    }

    if (["COMPLETED", "CANCELLED"].includes(campaign.status)) {
      throw new ServiceError(
        "CAMPAIGN_CLOSED",
        "Cannot materialize recipients for a completed or cancelled campaign.",
        409
      );
    }

    const audience = campaign.audiences[0];
    const preview = await queryAudienceCandidates(tx, companyId, {
      channel: campaign.channel,
      filterJson: (audience?.filterJson as Record<string, unknown> | undefined) ?? {},
      includeLeads: audience?.includeLeads ?? true,
      includeCustomers: audience?.includeCustomers ?? false,
      requireOptIn: audience?.requireOptIn ?? true,
      limit: input.limit,
    });

    for (const item of preview.items) {
      const idempotencyKey = item.leadId
        ? `camp:${campaignId}:lead:${item.leadId}`
        : `camp:${campaignId}:cust:${item.customerId}`;

      const existingRecipient = await tx.campaignRecipient.findUnique({
        where: {
          companyId_idempotencyKey: {
            companyId,
            idempotencyKey,
          },
        },
        select: { id: true, status: true },
      });

      if (!existingRecipient) {
        await tx.campaignRecipient.create({
          data: {
            companyId,
            campaignId,
            leadId: item.leadId,
            customerId: item.customerId,
            status: item.eligible ? "ELIGIBLE" : "SUPPRESSED",
            suppressionReason: item.suppressionReason,
            idempotencyKey,
          },
        });
      } else if (
        existingRecipient.status === "PENDING" ||
        existingRecipient.status === "ELIGIBLE" ||
        existingRecipient.status === "SUPPRESSED"
      ) {
        await tx.campaignRecipient.update({
          where: { id: existingRecipient.id },
          data: {
            status: item.eligible ? "ELIGIBLE" : "SUPPRESSED",
            suppressionReason: item.suppressionReason,
          },
        });
      }
    }

    if (audience) {
      await tx.campaignAudience.update({
        where: { id: audience.id },
        data: { estimatedCount: preview.totalMatched },
      });
    }

    const [totalRecipients, eligibleRecipients, suppressedRecipients] = await Promise.all([
      tx.campaignRecipient.count({ where: { companyId, campaignId } }),
      tx.campaignRecipient.count({
        where: { companyId, campaignId, status: { in: ["ELIGIBLE", "SENT", "DELIVERED"] } },
      }),
      tx.campaignRecipient.count({ where: { companyId, campaignId, status: "SUPPRESSED" } }),
    ]);

    const updated = await tx.campaign.update({
      where: { id: campaignId },
      data: {
        totalRecipients,
        eligibleRecipients,
        suppressedRecipients,
        updatedByUserId: ctx.userId,
      },
      include: {
        audiences: true,
        messages: true,
        approvals: { orderBy: { createdAt: "desc" } },
        executionHistory: { orderBy: { createdAt: "desc" }, take: 50 },
      },
    });

    await tx.campaignExecutionHistory.create({
      data: {
        companyId,
        campaignId,
        actorUserId: ctx.userId,
        fromStatus: campaign.status,
        toStatus: campaign.status,
        eventType: "AUDIENCE_MATERIALIZED",
        notes: `Materialized ${preview.totalMatched} candidates (${preview.eligibleCount} eligible, ${preview.suppressedCount} suppressed).`,
        metadataJson: {
          totalRecipients,
          eligibleRecipients,
          suppressedRecipients,
        },
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "campaign.recipients_materialized",
        resourceType: "campaign",
        resourceId: campaignId,
        ipAddress,
        metadata: { totalRecipients, eligibleRecipients, suppressedRecipients },
      },
      tx
    );

    return { campaign: updated, preview };
  });
}

export async function listCampaignRecipients(
  ctx: AuthContext,
  campaignId: string,
  query: CampaignRecipientsQuery
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, query.companyId);
  const skip = (query.page - 1) * query.limit;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const campaign = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      select: { id: true, channel: true },
    });
    if (!campaign) {
      throw new ServiceError("CAMPAIGN_NOT_FOUND", "Campaign not found.", 404);
    }

    const [rows, total] = await Promise.all([
      tx.campaignRecipient.findMany({
        where: { companyId, campaignId },
        orderBy: [{ createdAt: "desc" }],
        skip,
        take: query.limit,
        include: {
          lead: {
            select: { id: true, fullName: true, email: true, phone: true, status: true, source: true },
          },
          customer: {
            select: { id: true, fullName: true, email: true, phone: true },
          },
        },
      }),
      tx.campaignRecipient.count({ where: { companyId, campaignId } }),
    ]);

    const items = rows.map((row) => ({
      id: row.id,
      status: row.status,
      suppressionReason: row.suppressionReason,
      processedAt: row.processedAt,
      leadId: row.leadId,
      customerId: row.customerId,
      fullName: row.lead?.fullName ?? row.customer?.fullName ?? "Unknown Contact",
      maskedContact:
        campaign.channel === "EMAIL"
          ? maskEmail(row.lead?.email ?? row.customer?.email)
          : maskPhone(row.lead?.phone ?? row.customer?.phone),
      leadStatus: row.lead?.status ?? null,
    }));

    return {
      companyId,
      campaignId,
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      items,
    };
  });
}

export async function transitionCampaignStatus(
  ctx: AuthContext,
  campaignId: string,
  nextStatus: CampaignStatus,
  options?: { companyId?: string; notes?: string; ipAddress?: string | null }
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = resolveScopedCompanyId(ctx, options?.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id::text AS id
      FROM campaigns
      WHERE id = ${campaignId}::uuid
        AND company_id = ${companyId}::uuid
      FOR UPDATE
    `;
    const existing = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      include: {
        approvals: { orderBy: { createdAt: "desc" } },
      },
    });

    if (!existing) {
      throw new ServiceError("CAMPAIGN_NOT_FOUND", "Campaign not found.", 404);
    }

    if (!isValidCampaignTransition(existing.status, nextStatus)) {
      throw new ServiceError(
        "INVALID_CAMPAIGN_TRANSITION",
        `Cannot transition campaign from ${existing.status} to ${nextStatus}.`,
        409
      );
    }

    if (
      ["APPROVED", "SCHEDULED"].includes(nextStatus) ||
      (nextStatus === "RUNNING" && existing.status !== "PAUSED")
    ) {
      throw new ServiceError(
        "STAGE7_WORKFLOW_REQUIRED",
        "Campaign approval, scheduling, and execution must be advanced by a Stage 7 workflow.",
        409
      );
    }

    const now = new Date();

    if (nextStatus === "PENDING_APPROVAL") {
      await emitAutomationEvent(tx, {
        companyId,
        eventType: "campaign.approval_requested",
        aggregateType: "campaign",
        aggregateId: campaignId,
        payload: {
          campaignId,
          channel: existing.channel,
          requestedByUserId: ctx.userId,
        },
        idempotencyKey: `campaign:${campaignId}:approval_req:${existing.approvals.length + 1}`,
      });
    } else if (existing.status === "PENDING_APPROVAL" && nextStatus === "DRAFT") {
      throw new ServiceError(
        "STAGE7_WORKFLOW_REQUIRED",
        "A pending campaign approval must be decided through Stage 7.",
        409
      );
    }

    const updated = await tx.campaign.update({
      where: { id: campaignId },
      data: {
        status: nextStatus,
        updatedByUserId: ctx.userId,
        ...(nextStatus === "RUNNING" && !existing.startedAt ? { startedAt: now } : {}),
        ...(nextStatus === "PAUSED" ? { pausedAt: now } : {}),
        ...(nextStatus === "COMPLETED" ? { completedAt: now } : {}),
        ...(nextStatus === "CANCELLED" ? { cancelledAt: now } : {}),
      },
      include: {
        audiences: true,
        messages: true,
        approvals: { orderBy: { createdAt: "desc" } },
        executionHistory: { orderBy: { createdAt: "desc" }, take: 50 },
        performanceEvents: { orderBy: { occurredAt: "desc" }, take: 25 },
      },
    });

    await tx.campaignExecutionHistory.create({
      data: {
        companyId,
        campaignId,
        actorUserId: ctx.userId,
        fromStatus: existing.status,
        toStatus: nextStatus,
        eventType: "STATUS_CHANGED",
        notes: options?.notes ?? null,
      },
    });

    if (nextStatus === "CANCELLED") {
      await tx.workflowRun.updateMany({
        where: {
          companyId,
          status: { in: ["PENDING", "RUNNING", "WAITING", "WAITING_APPROVAL"] },
          triggerEvent: { aggregateType: "campaign", aggregateId: campaignId },
        },
        data: {
          status: "CANCELLED",
          errorMessage: "Campaign was cancelled by an authorized campaign manager.",
          nextRunAt: null,
          lockToken: null,
          lockedBy: null,
          leaseExpiresAt: null,
          completedAt: now,
        },
      });
      await tx.workflowApproval.updateMany({
        where: {
          companyId,
          status: "PENDING",
          run: { triggerEvent: { aggregateType: "campaign", aggregateId: campaignId } },
        },
        data: {
          status: "REJECTED",
          decidedByUserId: ctx.userId,
          decidedAt: now,
          decisionNotes: options?.notes ?? "Campaign cancelled.",
        },
      });
      await tx.campaignApproval.updateMany({
        where: { companyId, campaignId, status: "PENDING" },
        data: {
          status: "REJECTED",
          decidedByUserId: ctx.userId,
          decidedAt: now,
          decisionNotes: options?.notes ?? "Campaign cancelled.",
        },
      });
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "campaign.status_changed",
        resourceType: "campaign",
        resourceId: campaignId,
        ipAddress: options?.ipAddress,
        metadata: {
          fromStatus: existing.status,
          toStatus: nextStatus,
        },
      },
      tx
    );

    return updated;
  });
}

async function runSimulatedCampaignBatch(
  companyId: string,
  campaignId: string,
  input: ExecuteSimulatedCampaignInput,
  actorUserId: string | null,
  ipAddress?: string | null,
  workflowRunId?: string
) {
  return runInTenantTransaction(companyId, false, async (tx) => {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id::text AS id
      FROM campaigns
      WHERE id = ${campaignId}::uuid
        AND company_id = ${companyId}::uuid
      FOR UPDATE
    `;

    const campaign = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      include: {
        audiences: { orderBy: { createdAt: "asc" }, take: 1 },
        approvals: { orderBy: { createdAt: "desc" } },
      },
    });

    if (!campaign) {
      throw new ServiceError("CAMPAIGN_NOT_FOUND", "Campaign not found.", 404);
    }

    if (campaign.status === "COMPLETED" && workflowRunId) {
      const completedByRun = await tx.campaignExecutionHistory.findFirst({
        where: {
          companyId,
          campaignId,
          workflowRunId,
          eventType: "SIMULATED_BATCH_EXECUTED",
        },
        select: { id: true },
      });
      if (completedByRun) {
        return {
          campaign,
          batchSummary: {
            processed: 0,
            simulatedSent: 0,
            newlySuppressed: 0,
            remainingEligible: 0,
            mode: "SIMULATED" as const,
          },
        };
      }
    }

    if (!["APPROVED", "SCHEDULED", "RUNNING"].includes(campaign.status)) {
      throw new ServiceError(
        "CAMPAIGN_NOT_EXECUTABLE",
        `Campaign in status ${campaign.status} cannot be executed.`,
        409
      );
    }

    const approvedWorkflow = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT ca.id::text AS id
      FROM campaign_approvals ca
      INNER JOIN workflow_approvals wa
        ON wa.id = ca.workflow_approval_id
       AND wa.company_id = ca.company_id
      WHERE ca.company_id = ${companyId}::uuid
        AND ca.campaign_id = ${campaignId}::uuid
        AND ca.status = 'APPROVED'::"WorkflowApprovalStatus"
        AND wa.status = 'APPROVED'::"WorkflowApprovalStatus"
      LIMIT 1
    `;
    if (approvedWorkflow.length === 0) {
      throw new ServiceError(
        "CAMPAIGN_APPROVAL_REQUIRED",
        "Campaign must have an approved Stage 7 WorkflowApproval before simulated execution.",
        409
      );
    }

    const compliance = await loadComplianceContext(tx, companyId, campaign.channel);

    const lockedRecipients = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id::text AS id
      FROM campaign_recipients
      WHERE company_id = ${companyId}::uuid
        AND campaign_id = ${campaignId}::uuid
        AND status = 'ELIGIBLE'::"CampaignRecipientStatus"
      ORDER BY created_at ASC
      LIMIT ${input.batchSize}
      FOR UPDATE SKIP LOCKED
    `;
    const eligibleBatch = lockedRecipients.length
      ? await tx.campaignRecipient.findMany({
          where: { companyId, campaignId, id: { in: lockedRecipients.map((row) => row.id) } },
          orderBy: { createdAt: "asc" },
          include: {
            lead: {
              select: {
                email: true,
                phone: true,
                whatsappOptIn: true,
                whatsappOptedOutAt: true,
                emailOptIn: true,
                emailUnsubscribedAt: true,
                voiceOptIn: true,
              },
            },
            customer: {
              select: {
                email: true,
                phone: true,
                leads: {
                  where: { archivedAt: null },
                  take: 1,
                  orderBy: { updatedAt: "desc" },
                  select: {
                    whatsappOptIn: true,
                    whatsappOptedOutAt: true,
                    emailOptIn: true,
                    emailUnsubscribedAt: true,
                    voiceOptIn: true,
                  },
                },
              },
            },
          },
        })
      : [];

    const now = new Date();
    let simulatedSent = 0;
    let newlySuppressed = 0;

    for (const recipient of eligibleBatch) {
      const linkedLead = recipient.lead ?? recipient.customer?.leads?.[0];
      const check = evaluateRecipientCompliance(
        {
          email: recipient.lead?.email ?? recipient.customer?.email,
          phone: recipient.lead?.phone ?? recipient.customer?.phone,
          whatsappOptIn: linkedLead?.whatsappOptIn,
          whatsappOptedOutAt: linkedLead?.whatsappOptedOutAt,
          emailOptIn: linkedLead?.emailOptIn,
          emailUnsubscribedAt: linkedLead?.emailUnsubscribedAt,
          voiceOptIn: linkedLead?.voiceOptIn,
        },
        compliance
      );

      if (!check.eligible) {
        newlySuppressed += 1;
        await tx.campaignRecipient.update({
          where: { id: recipient.id },
          data: {
            status: "SUPPRESSED",
            suppressionReason: check.suppressionReason,
            processedAt: now,
          },
        });
        await tx.campaignPerformanceEvent.create({
          data: {
            companyId,
            campaignId,
            recipientId: recipient.id,
            eventType: "SUPPRESSED_AT_EXECUTION",
            occurredAt: now,
            metadataJson: {
              reason: check.suppressionReason,
              mode: "SIMULATED",
            },
          },
        });
      } else {
        simulatedSent += 1;
        await tx.campaignRecipient.update({
          where: { id: recipient.id },
          data: {
            status: "SENT",
            processedAt: now,
          },
        });
        await tx.campaignPerformanceEvent.create({
          data: {
            companyId,
            campaignId,
            recipientId: recipient.id,
            eventType: "SIMULATED_SENT",
            occurredAt: now,
            metadataJson: {
              channel: campaign.channel,
              mode: "SIMULATED",
            },
          },
        });
      }
    }

    const [remainingEligible, sentCount, suppressedRecipients] = await Promise.all([
      tx.campaignRecipient.count({ where: { companyId, campaignId, status: "ELIGIBLE" } }),
      tx.campaignRecipient.count({
        where: { companyId, campaignId, status: { in: ["SENT", "DELIVERED"] } },
      }),
      tx.campaignRecipient.count({ where: { companyId, campaignId, status: "SUPPRESSED" } }),
    ]);

    const nextStatus: CampaignStatus = remainingEligible === 0 ? "COMPLETED" : "RUNNING";

    const updated = await tx.campaign.update({
      where: { id: campaignId },
      data: {
        status: nextStatus,
        startedAt: campaign.startedAt ?? now,
        ...(nextStatus === "COMPLETED" ? { completedAt: now } : {}),
        sentCount,
        suppressedRecipients,
        eligibleRecipients: remainingEligible + sentCount,
        updatedByUserId: actorUserId,
      },
      include: {
        audiences: true,
        messages: true,
        approvals: { orderBy: { createdAt: "desc" } },
        executionHistory: { orderBy: { createdAt: "desc" }, take: 50 },
        performanceEvents: { orderBy: { occurredAt: "desc" }, take: 25 },
      },
    });

    await tx.campaignExecutionHistory.create({
      data: {
        companyId,
        campaignId,
        actorUserId,
        fromStatus: campaign.status,
        toStatus: nextStatus,
        eventType: "SIMULATED_BATCH_EXECUTED",
        workflowRunId: workflowRunId ?? null,
        notes: `Simulated batch processed ${eligibleBatch.length} recipients (${simulatedSent} sent, ${newlySuppressed} suppressed).`,
        metadataJson: {
          simulatedSent,
          newlySuppressed,
          remainingEligible,
          mode: "SIMULATED",
        },
      },
    });

    await emitAutomationEvent(tx, {
      companyId,
      eventType: "campaign.simulated_batch_completed",
      aggregateType: "campaign",
      aggregateId: campaignId,
      payload: {
        campaignId,
        channel: campaign.channel,
        simulatedSent,
        newlySuppressed,
        remainingEligible,
        status: nextStatus,
      },
      idempotencyKey: workflowRunId
        ? `campaign:${campaignId}:workflow-run:${workflowRunId}`
        : `campaign:${campaignId}:sim:${now.toISOString()}:${simulatedSent}:${newlySuppressed}`,
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId,
        action: "campaign.simulated_executed",
        resourceType: "campaign",
        resourceId: campaignId,
        ipAddress,
        metadata: {
          simulatedSent,
          newlySuppressed,
          remainingEligible,
          nextStatus,
          mode: "SIMULATED",
        },
      },
      tx
    );

    return {
      campaign: updated,
      batchSummary: {
        processed: eligibleBatch.length,
        simulatedSent,
        newlySuppressed,
        remainingEligible,
        mode: "SIMULATED",
      },
    };
  });
}

export async function executeSimulatedCampaignBatch(
  ctx: AuthContext,
  campaignId: string,
  input: ExecuteSimulatedCampaignInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "campaigns:manage");
  resolveScopedCompanyId(ctx, input.companyId);
  void input;
  void campaignId;
  void ipAddress;
  throw new ServiceError(
    "STAGE7_WORKFLOW_REQUIRED",
    "Campaign execution must be started by a Stage 7 workflow.",
    409
  );
}

export async function executeCampaignBatchFromWorkflow(params: {
  companyId: string;
  campaignId: string;
  workflowRunId: string;
  batchSize?: number;
}) {
  const validWorkflowRun = await runInTenantTransaction(params.companyId, false, async (tx) =>
    tx.$queryRaw<Array<{ id: string }>>`
      SELECT wr.id::text AS id
      FROM workflow_runs wr
      INNER JOIN automation_events ae
        ON ae.id = wr.trigger_event_id
       AND ae.company_id = wr.company_id
      WHERE wr.id = ${params.workflowRunId}::uuid
        AND wr.company_id = ${params.companyId}::uuid
        AND ae.aggregate_type = 'campaign'
        AND ae.aggregate_id = ${params.campaignId}::text
        AND ae.event_type = 'campaign.approval_requested'
      LIMIT 1
    `
  );
  if (validWorkflowRun.length === 0) {
    throw new ServiceError(
      "CAMPAIGN_WORKFLOW_RUN_REQUIRED",
      "Campaign execution must be associated with its tenant-scoped Stage 7 workflow run.",
      403
    );
  }

  const batchSize = params.batchSize ?? 50;
  let result = await runSimulatedCampaignBatch(
    params.companyId,
    params.campaignId,
    { batchSize },
    null,
    null,
    params.workflowRunId
  );
  let batches = 1;
  while (result.batchSummary.remainingEligible > 0) {
    if (batches >= 100) {
      throw new ServiceError(
        "CAMPAIGN_EXECUTION_LIMIT",
        "Campaign execution exceeded the Stage 7 workflow batch safety limit.",
        409
      );
    }
    const next = await runSimulatedCampaignBatch(
      params.companyId,
      params.campaignId,
      { batchSize },
      null,
      null,
      params.workflowRunId
    );
    if (next.batchSummary.processed === 0 && next.batchSummary.remainingEligible > 0) {
      throw new ServiceError(
        "CAMPAIGN_EXECUTION_BUSY",
        "Eligible campaign recipients remain but could not be claimed for execution.",
        409
      );
    }
    result = next;
    batches += 1;
  }
  return result;
}
