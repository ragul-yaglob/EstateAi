import { LeadActivityType, LeadStatus, Prisma } from "@prisma/client";
import { ServiceError } from "@/server/http/api-response";
import {
  AuthContext,
  AuthorizationError,
  assertSameTenant,
  hasPermission,
} from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { emitAutomationEvent } from "@/server/workflows/events";

export interface CrmScope {
  companyId: string;
  isSuperAdmin: boolean;
  isSalesRep: boolean;
  scopedUserId: string | null;
}

const LEAD_STATUS_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  NEW: ["CONTACTED", "INTERESTED", "QUALIFIED", "FOLLOW_UP", "LOST"],
  CONTACTED: ["INTERESTED", "QUALIFIED", "SITE_VISIT", "FOLLOW_UP", "LOST"],
  INTERESTED: ["CONTACTED", "QUALIFIED", "SITE_VISIT", "FOLLOW_UP", "LOST"],
  QUALIFIED: ["CONTACTED", "INTERESTED", "SITE_VISIT", "NEGOTIATION", "FOLLOW_UP", "LOST"],
  SITE_VISIT: ["CONTACTED", "INTERESTED", "QUALIFIED", "NEGOTIATION", "FOLLOW_UP", "LOST"],
  NEGOTIATION: ["QUALIFIED", "SITE_VISIT", "FOLLOW_UP", "LOST"],
  CONVERTED: [],
  LOST: ["NEW", "CONTACTED", "INTERESTED", "QUALIFIED", "SITE_VISIT", "NEGOTIATION", "FOLLOW_UP"],
  FOLLOW_UP: ["CONTACTED", "INTERESTED", "QUALIFIED", "SITE_VISIT", "NEGOTIATION", "LOST"],
};

export function isValidLeadStatusTransition(from: LeadStatus, to: LeadStatus): boolean {
  return from === to || LEAD_STATUS_TRANSITIONS[from].includes(to);
}

/**
 * Resolves tenant + record-level CRM scope.
 * - SUPER_ADMIN, COMPANY_OWNER, COMPANY_ADMIN, SALES_MANAGER: company-wide CRM access (`leads:read:all`).
 * - SALES_REP: strictly scoped to records assigned to `ctx.userId`.
 */
export function resolveCrmScope(ctx: AuthContext, targetCompanyId?: string): CrmScope {
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  if (hasPermission(ctx.role, "leads:read:all")) {
    return {
      companyId,
      isSuperAdmin: ctx.role === "SUPER_ADMIN",
      isSalesRep: false,
      scopedUserId: null,
    };
  }

  if (ctx.role === "SALES_REP" && hasPermission(ctx.role, "leads:write")) {
    return {
      companyId,
      isSuperAdmin: false,
      isSalesRep: true,
      scopedUserId: ctx.userId,
    };
  }

  throw new AuthorizationError(
    `Role ${ctx.role} lacks CRM access permissions.`,
    "FORBIDDEN_INSUFFICIENT_PERMISSION",
    403
  );
}

export function buildCrmTeamMetadataWhere(scope: CrmScope): Prisma.UserWhereInput {
  return {
    companyId: scope.companyId,
    status: "ACTIVE",
    role: { in: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"] },
    ...(scope.scopedUserId ? { id: scope.scopedUserId } : {}),
  };
}

export async function assertAssigneeInCompany(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string
): Promise<{ id: string; fullName: string }> {
  const user = await tx.user.findFirst({
    where: { id: userId, companyId, status: "ACTIVE" },
    select: { id: true, fullName: true },
  });
  if (!user) {
    throw new ServiceError(
      "ASSIGNEE_NOT_FOUND",
      "Assigned sales representative does not exist or is inactive in this company.",
      400
    );
  }
  return user;
}

export async function assertPropertyInCompany(
  tx: Prisma.TransactionClient,
  companyId: string,
  propertyId: string
): Promise<{ id: string; title: string }> {
  const property = await tx.property.findFirst({
    where: { id: propertyId, companyId },
    select: { id: true, title: true },
  });
  if (!property) {
    throw new ServiceError(
      "PROPERTY_NOT_FOUND",
      "Selected property does not exist in this company.",
      400
    );
  }
  return property;
}

export function buildLeadStatusTimestampPatch(
  nextStatus: LeadStatus,
  current: { qualifiedAt: Date | null; convertedAt: Date | null; lostAt: Date | null }
): Partial<{ qualifiedAt: Date | null; convertedAt: Date | null; lostAt: Date | null }> {
  const now = new Date();
  const patch: Partial<{ qualifiedAt: Date | null; convertedAt: Date | null; lostAt: Date | null }> =
    {};

  if (
    (nextStatus === "QUALIFIED" ||
      nextStatus === "SITE_VISIT" ||
      nextStatus === "NEGOTIATION" ||
      nextStatus === "CONVERTED") &&
    !current.qualifiedAt
  ) {
    patch.qualifiedAt = now;
  }

  if (nextStatus === "CONVERTED" && !current.convertedAt) {
    patch.convertedAt = now;
  }

  if (nextStatus === "LOST" && !current.lostAt) {
    patch.lostAt = now;
  } else if (nextStatus !== "LOST" && current.lostAt) {
    patch.lostAt = null;
  }

  return patch;
}

export async function recordLeadActivityAndAudit(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    leadId: string;
    customerId?: string | null;
    actorUserId: string;
    activityType: LeadActivityType;
    summary: string;
    auditAction: string;
    metadata?: Record<string, unknown>;
    automationEventType?: string;
    automationIdempotencyKey?: string | null;
    ipAddress?: string | null;
  }
): Promise<void> {
  await tx.leadActivity.create({
    data: {
      companyId: params.companyId,
      leadId: params.leadId,
      customerId: params.customerId ?? null,
      actorUserId: params.actorUserId,
      activityType: params.activityType,
      summary: params.summary,
      metadataJson: (params.metadata ?? {}) as Prisma.InputJsonValue,
    },
  });

  if (params.automationEventType) {
    await emitAutomationEvent(tx, {
      companyId: params.companyId,
      eventType: params.automationEventType,
      aggregateType: "lead",
      aggregateId: params.leadId,
      payload: params.metadata ?? {},
      idempotencyKey: params.automationIdempotencyKey ?? null,
    });
  }

  await writeAuditLog(
    {
      companyId: params.companyId,
      actorUserId: params.actorUserId,
      action: params.auditAction,
      resourceType: "lead",
      resourceId: params.leadId,
      metadata: params.metadata,
      ipAddress: params.ipAddress,
    },
    tx
  );
}

export async function syncLeadFollowUpSummary(
  tx: Prisma.TransactionClient,
  leadId: string,
  companyId: string
): Promise<void> {
  const nextFollowUp = await tx.followUp.findFirst({
    where: { companyId, leadId, status: "PENDING" },
    orderBy: { dueAt: "asc" },
    select: { dueAt: true, title: true },
  });
  await tx.lead.update({
    where: { id: leadId },
    data: {
      nextFollowUpAt: nextFollowUp?.dueAt ?? null,
      nextAction: nextFollowUp?.title ?? null,
    },
  });
}

export function normalizePhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, "");
  return digits.length >= 6 ? digits : phone.trim();
}
