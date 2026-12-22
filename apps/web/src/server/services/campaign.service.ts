import { CampaignStatus, Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import {
  ALLOWED_CAMPAIGN_TRANSITIONS,
  CampaignListQuery,
  CreateCampaignInput,
} from "@/server/validation/stage10";

export function isValidCampaignTransition(from: CampaignStatus, to: CampaignStatus): boolean {
  if (from === to) return true;
  return ALLOWED_CAMPAIGN_TRANSITIONS[from].includes(to);
}

export async function listCampaigns(ctx: AuthContext, query: CampaignListQuery) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = assertSameTenant(ctx, query.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const where: Prisma.CampaignWhereInput = {
      companyId,
      ...(query.channel ? { channel: query.channel } : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [total, items] = await Promise.all([
      tx.campaign.count({ where }),
      tx.campaign.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip,
        take: query.limit,
        include: {
          audiences: true,
          messages: true,
          approvals: { orderBy: { createdAt: "desc" }, take: 1 },
        },
      }),
    ]);

    return { companyId, page: query.page, limit: query.limit, total, items };
  });
}

export async function getCampaignById(
  ctx: AuthContext,
  campaignId: string,
  targetCompanyId?: string
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const campaign = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      include: {
        audiences: true,
        messages: true,
        approvals: { orderBy: { createdAt: "desc" }, take: 10 },
        executionHistory: { orderBy: { createdAt: "desc" }, take: 25 },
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
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    if (input.idempotencyKey) {
      const existing = await tx.campaign.findFirst({
        where: { companyId, idempotencyKey: input.idempotencyKey },
        include: { audiences: true, messages: true },
      });
      if (existing) {
        return { campaign: existing, replayed: true };
      }
    }

    const created = await tx.campaign.create({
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
        audiences: input.audience
          ? {
              create: {
                companyId,
                name: input.audience.name,
                filterJson: input.audience.filterJson as Prisma.InputJsonValue,
                includeLeads: input.audience.includeLeads,
                includeCustomers: input.audience.includeCustomers,
                requireOptIn: input.audience.requireOptIn,
              },
            }
          : undefined,
        messages: input.message
          ? {
              create: {
                companyId,
                variantKey: input.message.variantKey,
                channel: input.channel,
                subject: input.message.subject ?? null,
                bodyPreview: input.message.bodyPreview,
                templateRefId: input.message.templateRefId ?? null,
                language: input.message.language,
              },
            }
          : undefined,
        executionHistory: {
          create: {
            companyId,
            actorUserId: ctx.userId,
            fromStatus: null,
            toStatus: "DRAFT",
            eventType: "CREATED",
            notes: "Campaign draft created (sending disabled in Phase 1)",
          },
        },
      },
      include: { audiences: true, messages: true },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "campaign.created",
        resourceType: "campaign",
        resourceId: created.id,
        ipAddress: ipAddress ?? null,
        metadata: { channel: created.channel, status: created.status },
      },
      tx
    );

    return { campaign: created, replayed: false };
  });
}

export async function transitionCampaignStatus(
  ctx: AuthContext,
  campaignId: string,
  nextStatus: CampaignStatus,
  options?: { companyId?: string; notes?: string; ipAddress?: string | null }
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = assertSameTenant(ctx, options?.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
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

    if (existing.status === nextStatus) {
      return existing;
    }

    const now = new Date();
    const updated = await tx.campaign.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        updatedByUserId: ctx.userId,
        startedAt: nextStatus === "RUNNING" ? (existing.startedAt ?? now) : existing.startedAt,
        pausedAt: nextStatus === "PAUSED" ? now : existing.pausedAt,
        completedAt: nextStatus === "COMPLETED" ? now : existing.completedAt,
        cancelledAt: nextStatus === "CANCELLED" ? now : existing.cancelledAt,
      },
    });

    if (nextStatus === "PENDING_APPROVAL") {
      await tx.campaignApproval.create({
        data: {
          companyId,
          campaignId: existing.id,
          status: "PENDING",
          requestedByUserId: ctx.userId,
          decisionNotes: options?.notes ?? null,
        },
      });
    } else if (nextStatus === "APPROVED") {
      const pending = await tx.campaignApproval.findFirst({
        where: { companyId, campaignId: existing.id, status: "PENDING" },
        orderBy: { createdAt: "desc" },
      });
      if (pending) {
        await tx.campaignApproval.update({
          where: { id: pending.id },
          data: {
            status: "APPROVED",
            decidedByUserId: ctx.userId,
            decisionNotes: options?.notes ?? null,
            decidedAt: now,
          },
        });
      }
    }

    await tx.campaignExecutionHistory.create({
      data: {
        companyId,
        campaignId: existing.id,
        actorUserId: ctx.userId,
        fromStatus: existing.status,
        toStatus: nextStatus,
        eventType: "STATUS_CHANGED",
        notes: options?.notes ?? null,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "campaign.status_changed",
        resourceType: "campaign",
        resourceId: existing.id,
        ipAddress: options?.ipAddress ?? null,
        metadata: { fromStatus: existing.status, toStatus: nextStatus },
      },
      tx
    );

    return updated;
  });
}
