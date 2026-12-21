import { Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, AuthorizationError } from "@/server/security/rbac";
import {
  assertAssigneeInCompany,
  recordLeadActivityAndAudit,
  resolveCrmScope,
} from "@/server/services/crm-helpers";
import {
  CreateFollowUpInput,
  FollowUpListQuery,
  UpdateFollowUpInput,
} from "@/server/validation/crm";

export async function listFollowUps(ctx: AuthContext, query: FollowUpListQuery) {
  const scope = resolveCrmScope(ctx, query.companyId);

  const now = new Date();
  const todayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
  );
  const todayEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)
  );

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const baseClauses: Prisma.FollowUpWhereInput[] = [{ companyId: scope.companyId }];

    if (scope.scopedUserId) {
      baseClauses.push({ assignedToUserId: scope.scopedUserId });
    } else if (query.assignedToUserId) {
      baseClauses.push({ assignedToUserId: query.assignedToUserId });
    }

    if (query.priority) baseClauses.push({ priority: query.priority });
    if (query.followUpType) baseClauses.push({ followUpType: query.followUpType });
    if (query.leadId) baseClauses.push({ leadId: query.leadId });

    if (query.search) {
      baseClauses.push({
        OR: [
          { title: { contains: query.search, mode: "insensitive" } },
          { lead: { fullName: { contains: query.search, mode: "insensitive" } } },
        ],
      });
    }

    let tabFilter: Prisma.FollowUpWhereInput = {};
    if (query.tab === "today") {
      tabFilter = { status: "PENDING", dueAt: { gte: todayStart, lte: todayEnd } };
    } else if (query.tab === "overdue") {
      tabFilter = { status: "PENDING", dueAt: { lt: todayStart } };
    } else if (query.tab === "upcoming") {
      tabFilter = { status: "PENDING", dueAt: { gt: todayEnd } };
    } else if (query.tab === "completed") {
      tabFilter = { status: "COMPLETED" };
    }

    const where: Prisma.FollowUpWhereInput = { AND: [...baseClauses, tabFilter] };

    const [items, total, dueTodayCount, overdueCount, upcomingCount, completedCount] =
      await Promise.all([
        tx.followUp.findMany({
          where,
          orderBy: query.tab === "completed" ? { completedAt: "desc" } : { dueAt: "asc" },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: {
            lead: { select: { id: true, fullName: true, phone: true, status: true } },
            customer: { select: { id: true, fullName: true } },
            assignedToUser: { select: { id: true, fullName: true, role: true } },
          },
        }),
        tx.followUp.count({ where }),
        tx.followUp.count({
          where: {
            AND: [...baseClauses, { status: "PENDING", dueAt: { gte: todayStart, lte: todayEnd } }],
          },
        }),
        tx.followUp.count({
          where: { AND: [...baseClauses, { status: "PENDING", dueAt: { lt: todayStart } }] },
        }),
        tx.followUp.count({
          where: { AND: [...baseClauses, { status: "PENDING", dueAt: { gt: todayEnd } }] },
        }),
        tx.followUp.count({
          where: { AND: [...baseClauses, { status: "COMPLETED" }] },
        }),
      ]);

    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      counts: {
        today: dueTodayCount,
        overdue: overdueCount,
        upcoming: upcomingCount,
        completed: completedCount,
      },
      scope,
    };
  });
}

export async function createFollowUp(
  ctx: AuthContext,
  input: CreateFollowUpInput,
  ipAddress?: string | null
) {
  const scope = resolveCrmScope(ctx, input.companyId);

  if (scope.isSalesRep && input.assignedToUserId && input.assignedToUserId !== ctx.userId) {
    throw new AuthorizationError(
      "Sales representatives cannot assign follow-ups to other users.",
      "FORBIDDEN_INSUFFICIENT_PERMISSION",
      403
    );
  }

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const lead = await tx.lead.findFirst({
      where: {
        id: input.leadId,
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
      select: { id: true, customerId: true, assignedToUserId: true },
    });
    if (!lead) {
      throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or access denied.", 404);
    }

    const effectiveCustomerId = input.customerId ?? lead.customerId ?? null;
    if (effectiveCustomerId) {
      const cust = await tx.customer.findFirst({
        where: { id: effectiveCustomerId, companyId: scope.companyId },
        select: { id: true },
      });
      if (!cust) {
        throw new ServiceError("CUSTOMER_NOT_FOUND", "Linked customer not found.", 404);
      }
    }

    const effectiveAssignee = scope.isSalesRep
      ? ctx.userId
      : (input.assignedToUserId ?? lead.assignedToUserId ?? ctx.userId);
    if (effectiveAssignee) {
      await assertAssigneeInCompany(tx, scope.companyId, effectiveAssignee);
    }

    const dueAt = new Date(input.dueAt);
    const followUp = await tx.followUp.create({
      data: {
        companyId: scope.companyId,
        leadId: lead.id,
        customerId: effectiveCustomerId,
        assignedToUserId: effectiveAssignee,
        title: input.title,
        followUpType: input.followUpType,
        priority: input.priority,
        dueAt,
        notes: input.notes ?? null,
        status: "PENDING",
      },
      include: {
        lead: { select: { id: true, fullName: true } },
        assignedToUser: { select: { id: true, fullName: true } },
      },
    });

    await tx.lead.update({
      where: { id: lead.id },
      data: {
        nextFollowUpAt: dueAt,
        nextAction: input.title,
      },
    });

    await recordLeadActivityAndAudit(tx, {
      companyId: scope.companyId,
      leadId: lead.id,
      customerId: effectiveCustomerId,
      actorUserId: ctx.userId,
      activityType: "FOLLOW_UP_CREATED",
      summary: `Scheduled ${input.followUpType} follow-up: ${input.title}`,
      auditAction: "crm.follow_up_created",
      automationEventType: "follow_up.created",
      automationIdempotencyKey: `fu:created:${followUp.id}`,
      metadata: { followUpId: followUp.id, dueAt: dueAt.toISOString(), type: input.followUpType },
      ipAddress,
    });

    return followUp;
  });
}

export async function updateFollowUp(
  ctx: AuthContext,
  followUpId: string,
  input: UpdateFollowUpInput,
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
      "Sales representatives cannot reassign follow-ups.",
      "FORBIDDEN_INSUFFICIENT_PERMISSION",
      403
    );
  }

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const existing = await tx.followUp.findFirst({
      where: {
        id: followUpId,
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
    });
    if (!existing) {
      throw new ServiceError("FOLLOW_UP_NOT_FOUND", "Follow-up not found or access denied.", 404);
    }

    if (input.assignedToUserId) {
      await assertAssigneeInCompany(tx, scope.companyId, input.assignedToUserId);
    }

    const isCompleting = input.status === "COMPLETED" && existing.status !== "COMPLETED";

    const updated = await tx.followUp.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.followUpType !== undefined ? { followUpType: input.followUpType } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.dueAt !== undefined ? { dueAt: new Date(input.dueAt) } : {}),
        ...(input.assignedToUserId !== undefined
          ? { assignedToUserId: input.assignedToUserId }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
        ...(isCompleting ? { completedAt: new Date() } : {}),
      },
      include: {
        lead: { select: { id: true, fullName: true } },
        assignedToUser: { select: { id: true, fullName: true } },
      },
    });

    if (isCompleting) {
      await recordLeadActivityAndAudit(tx, {
        companyId: scope.companyId,
        leadId: existing.leadId,
        customerId: existing.customerId,
        actorUserId: ctx.userId,
        activityType: "FOLLOW_UP_COMPLETED",
        summary: `Completed follow-up: ${updated.title}${input.outcome ? ` — ${input.outcome}` : ""}`,
        auditAction: "crm.follow_up_completed",
        metadata: { followUpId: updated.id, outcome: input.outcome ?? null },
        ipAddress,
      });
    }

    return updated;
  });
}
