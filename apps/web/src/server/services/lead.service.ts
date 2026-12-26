import { Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, AuthorizationError } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { emitAutomationEvent } from "@/server/workflows/events";
import {
  assertAssigneeInCompany,
  assertPropertyInCompany,
  buildLeadStatusTimestampPatch,
  isValidLeadStatusTransition,
  normalizePhone,
  recordLeadActivityAndAudit,
  resolveCrmScope,
} from "@/server/services/crm-helpers";
import {
  BulkLeadActionInput,
  CreateLeadInput,
  LEAD_PIPELINE_STAGES,
  LeadListQuery,
  PipelineQuery,
  UpdateLeadInput,
  validateDateBounds,
} from "@/server/validation/crm";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const leadListSelect = {
  id: true,
  companyId: true,
  fullName: true,
  email: true,
  phone: true,
  source: true,
  status: true,
  priority: true,
  intent: true,
  budgetMin: true,
  budgetMax: true,
  preferredLocation: true,
  preferredPropertyType: true,
  preferredBhk: true,
  nextAction: true,
  nextFollowUpAt: true,
  archivedAt: true,
  customerId: true,
  createdAt: true,
  updatedAt: true,
  assignedToUser: {
    select: { id: true, fullName: true, email: true, role: true },
  },
  interestedProperty: {
    select: { id: true, title: true, location: true },
  },
  customer: {
    select: { id: true, fullName: true },
  },
} satisfies Prisma.LeadSelect;

export async function listLeads(ctx: AuthContext, query: LeadListQuery) {
  const scope = resolveCrmScope(ctx, query.companyId);
  const { start, end } = validateDateBounds(query.from, query.to);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const andClauses: Prisma.LeadWhereInput[] = [{ companyId: scope.companyId }];

    if (!query.includeArchived) {
      andClauses.push({ archivedAt: null });
    }

    if (scope.scopedUserId) {
      andClauses.push({ assignedToUserId: scope.scopedUserId });
    } else if (query.assignedToUserId) {
      andClauses.push({ assignedToUserId: query.assignedToUserId });
    }

    if (query.status) andClauses.push({ status: query.status });
    if (query.source) andClauses.push({ source: query.source });
    if (query.priority) andClauses.push({ priority: query.priority });

    if (query.budgetMin !== undefined) {
      andClauses.push({
        OR: [
          { budgetMax: { gte: query.budgetMin } },
          { budgetMin: { gte: query.budgetMin } },
        ],
      });
    }
    if (query.budgetMax !== undefined) {
      andClauses.push({
        OR: [
          { budgetMin: { lte: query.budgetMax } },
          { budgetMax: { lte: query.budgetMax } },
        ],
      });
    }

    if (start || end) {
      andClauses.push({
        createdAt: {
          ...(start ? { gte: start } : {}),
          ...(end ? { lte: end } : {}),
        },
      });
    }

    if (query.search) {
      const term = query.search.trim();
      const searchOr: Prisma.LeadWhereInput[] = [
        { fullName: { contains: term, mode: "insensitive" } },
        { email: { contains: term, mode: "insensitive" } },
        { phone: { contains: term, mode: "insensitive" } },
        { preferredLocation: { contains: term, mode: "insensitive" } },
      ];
      if (UUID_REGEX.test(term)) {
        searchOr.push({ id: term });
      }
      andClauses.push({ OR: searchOr });
    }

    const where: Prisma.LeadWhereInput = { AND: andClauses };

    const [items, total] = await Promise.all([
      tx.lead.findMany({
        where,
        select: leadListSelect,
        orderBy: [{ createdAt: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      tx.lead.count({ where }),
    ]);

    return { items, total, page: query.page, pageSize: query.pageSize, scope };
  });
}

export async function getLeadById(ctx: AuthContext, leadId: string, targetCompanyId?: string) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const lead = await tx.lead.findFirst({
      where: {
        id: leadId,
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
      include: {
        assignedToUser: {
          select: { id: true, fullName: true, email: true, role: true },
        },
        customer: {
          select: { id: true, fullName: true, email: true, phone: true, companyName: true },
        },
        interestedProperty: {
          select: { id: true, title: true, location: true, propertyType: true, bhk: true, price: true, status: true },
        },
        propertyInterests: {
          orderBy: { createdAt: "desc" },
          include: {
            property: {
              select: { id: true, title: true, location: true, propertyType: true, bhk: true, price: true, status: true },
            },
          },
        },
        followUps: {
          orderBy: [{ status: "asc" }, { dueAt: "asc" }],
          include: {
            assignedToUser: { select: { id: true, fullName: true } },
          },
        },
        activities: {
          orderBy: { createdAt: "desc" },
          take: 50,
          include: {
            actorUser: { select: { id: true, fullName: true, role: true } },
          },
        },
        communicationLogs: {
          orderBy: { createdAt: "desc" },
          take: 25,
        },
        voiceCallLogs: {
          orderBy: { createdAt: "desc" },
          take: 25,
        },
      },
    });

    if (!lead) {
      throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or access denied.", 404);
    }

    return lead;
  });
}

export async function createLead(
  ctx: AuthContext,
  input: CreateLeadInput,
  ipAddress?: string | null
) {
  const scope = resolveCrmScope(ctx, input.companyId);
  if (input.status === "CONVERTED") {
    throw new ServiceError(
      "LEAD_CONVERSION_REQUIRED",
      "Use the lead conversion action to create or link its customer record.",
      409
    );
  }

  if (scope.isSalesRep && input.assignedToUserId && input.assignedToUserId !== ctx.userId) {
    throw new AuthorizationError(
      "Sales representatives cannot assign leads to other users.",
      "FORBIDDEN_INSUFFICIENT_PERMISSION",
      403
    );
  }

  const effectiveAssigneeId = scope.isSalesRep ? ctx.userId : (input.assignedToUserId ?? null);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    if (effectiveAssigneeId) {
      await assertAssigneeInCompany(tx, scope.companyId, effectiveAssigneeId);
    }

    if (input.interestedPropertyId) {
      await assertPropertyInCompany(tx, scope.companyId, input.interestedPropertyId);
    }

    const timestamps = buildLeadStatusTimestampPatch(input.status, {
      qualifiedAt: null,
      convertedAt: null,
      lostAt: null,
    });

    const lead = await tx.lead.create({
      data: {
        companyId: scope.companyId,
        fullName: input.fullName,
        email: input.email ?? null,
        phone: normalizePhone(input.phone),
        source: input.source,
        status: input.status,
        priority: input.priority,
        intent: input.intent,
        budgetMin: input.budgetMin ?? null,
        budgetMax: input.budgetMax ?? null,
        preferredLocation: input.preferredLocation ?? null,
        preferredPropertyType: input.preferredPropertyType ?? null,
        preferredBhk: input.preferredBhk ?? null,
        assignedToUserId: effectiveAssigneeId,
        interestedPropertyId: input.interestedPropertyId ?? null,
        nextAction: input.nextAction ?? null,
        nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null,
        notes: input.notes ?? null,
        ...timestamps,
      },
      select: leadListSelect,
    });

    if (input.interestedPropertyId) {
      await tx.leadPropertyInterest.create({
        data: {
          companyId: scope.companyId,
          leadId: lead.id,
          propertyId: input.interestedPropertyId,
          notes: "Initial property enquiry",
        },
      });
      await tx.property.update({
        where: { id: input.interestedPropertyId },
        data: { enquiryCount: { increment: 1 } },
      });
      await emitAutomationEvent(tx, {
        companyId: scope.companyId,
        eventType: "property.interest_added",
        aggregateType: "lead",
        aggregateId: lead.id,
        idempotencyKey: `propint:${lead.id}:${input.interestedPropertyId}`,
        payload: { leadId: lead.id, propertyId: input.interestedPropertyId },
      });
    }

    await recordLeadActivityAndAudit(tx, {
      companyId: scope.companyId,
      leadId: lead.id,
      actorUserId: ctx.userId,
      activityType: "CREATED",
      summary: `Lead created from ${lead.source} (${lead.status})`,
      auditAction: "crm.lead_created",
      automationEventType: "lead.created",
      metadata: {
        source: lead.source,
        status: lead.status,
        priority: lead.priority,
        assignedToUserId: lead.assignedToUser?.id ?? null,
      },
      ipAddress,
    });

    return lead;
  });
}

export async function updateLead(
  ctx: AuthContext,
  leadId: string,
  input: UpdateLeadInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);
  if (input.status === "CONVERTED") {
    throw new ServiceError(
      "LEAD_CONVERSION_REQUIRED",
      "Use the lead conversion action to create or link its customer record.",
      409
    );
  }

  if (
    scope.isSalesRep &&
    input.assignedToUserId !== undefined &&
    input.assignedToUserId !== ctx.userId
  ) {
    throw new AuthorizationError(
      "Sales representatives cannot reassign leads.",
      "FORBIDDEN_INSUFFICIENT_PERMISSION",
      403
    );
  }

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const existing = await tx.lead.findFirst({
      where: {
        id: leadId,
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
    });

    if (!existing) {
      throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or access denied.", 404);
    }

    if (input.status && !isValidLeadStatusTransition(existing.status, input.status)) {
      throw new ServiceError(
        "INVALID_LEAD_STATUS_TRANSITION",
        `Cannot change lead status from ${existing.status} to ${input.status}.`,
        409
      );
    }

    const nextBudgetMin =
      input.budgetMin !== undefined ? input.budgetMin : existing.budgetMin ? Number(existing.budgetMin) : null;
    const nextBudgetMax =
      input.budgetMax !== undefined ? input.budgetMax : existing.budgetMax ? Number(existing.budgetMax) : null;
    if (nextBudgetMin !== null && nextBudgetMax !== null && nextBudgetMin > nextBudgetMax) {
      throw new ServiceError(
        "INVALID_BUDGET_RANGE",
        "Maximum budget must be greater than or equal to minimum budget.",
        400
      );
    }

    let assigneeName: string | null = null;
    if (input.assignedToUserId) {
      const user = await assertAssigneeInCompany(tx, scope.companyId, input.assignedToUserId);
      assigneeName = user.fullName;
    }

    if (input.interestedPropertyId) {
      await assertPropertyInCompany(tx, scope.companyId, input.interestedPropertyId);
    }

    const statusPatch = input.status
      ? buildLeadStatusTimestampPatch(input.status, existing)
      : {};

    const archivePatch =
      input.archived === true
        ? { archivedAt: existing.archivedAt ?? new Date() }
        : input.archived === false
          ? { archivedAt: null }
          : {};

    const updated = await tx.lead.update({
      where: { id: existing.id },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.phone !== undefined ? { phone: normalizePhone(input.phone) } : {}),
        ...(input.source !== undefined ? { source: input.source } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.intent !== undefined ? { intent: input.intent } : {}),
        ...(input.budgetMin !== undefined ? { budgetMin: input.budgetMin } : {}),
        ...(input.budgetMax !== undefined ? { budgetMax: input.budgetMax } : {}),
        ...(input.preferredLocation !== undefined
          ? { preferredLocation: input.preferredLocation }
          : {}),
        ...(input.preferredPropertyType !== undefined
          ? { preferredPropertyType: input.preferredPropertyType }
          : {}),
        ...(input.preferredBhk !== undefined ? { preferredBhk: input.preferredBhk } : {}),
        ...(input.assignedToUserId !== undefined
          ? { assignedToUserId: input.assignedToUserId }
          : {}),
        ...(input.interestedPropertyId !== undefined
          ? { interestedPropertyId: input.interestedPropertyId }
          : {}),
        ...(input.nextAction !== undefined ? { nextAction: input.nextAction } : {}),
        ...(input.nextFollowUpAt !== undefined
          ? { nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...statusPatch,
        ...archivePatch,
      },
      select: leadListSelect,
    });

    const statusChanged = input.status !== undefined && input.status !== existing.status;
    const assigneeChanged =
      input.assignedToUserId !== undefined && input.assignedToUserId !== existing.assignedToUserId;
    const archiveChanged =
      input.archived !== undefined && Boolean(input.archived) !== Boolean(existing.archivedAt);

    if (statusChanged) {
      await recordLeadActivityAndAudit(tx, {
        companyId: scope.companyId,
        leadId: existing.id,
        customerId: existing.customerId,
        actorUserId: ctx.userId,
        activityType: "STATUS_CHANGED",
        summary: `Status changed from ${existing.status} to ${input.status}`,
        auditAction: "crm.lead_status_changed",
        automationEventType: "lead.status_changed",
        metadata: { from: existing.status, to: input.status },
        ipAddress,
      });
    }

    if (assigneeChanged) {
      await recordLeadActivityAndAudit(tx, {
        companyId: scope.companyId,
        leadId: existing.id,
        customerId: existing.customerId,
        actorUserId: ctx.userId,
        activityType: "ASSIGNED",
        summary: input.assignedToUserId
          ? `Assigned to ${assigneeName ?? input.assignedToUserId}`
          : "Lead unassigned",
        auditAction: "crm.lead_assigned",
        automationEventType: "lead.assigned",
        metadata: {
          previousAssigneeId: existing.assignedToUserId,
          nextAssigneeId: input.assignedToUserId,
        },
        ipAddress,
      });
    }

    if (archiveChanged) {
      await recordLeadActivityAndAudit(tx, {
        companyId: scope.companyId,
        leadId: existing.id,
        customerId: existing.customerId,
        actorUserId: ctx.userId,
        activityType: input.archived ? "ARCHIVED" : "RESTORED",
        summary: input.archived ? "Lead archived" : "Lead restored from archive",
        auditAction: input.archived ? "crm.lead_archived" : "crm.lead_restored",
        ipAddress,
      });
    }

    if (!statusChanged && !assigneeChanged && !archiveChanged) {
      await recordLeadActivityAndAudit(tx, {
        companyId: scope.companyId,
        leadId: existing.id,
        customerId: existing.customerId,
        actorUserId: ctx.userId,
        activityType: "UPDATED",
        summary: "Lead details updated",
        auditAction: "crm.lead_updated",
        metadata: { updatedFields: Object.keys(input) },
        ipAddress,
      });
    }

    return updated;
  });
}

export async function bulkUpdateLeads(
  ctx: AuthContext,
  input: BulkLeadActionInput,
  ipAddress?: string | null
) {
  const scope = resolveCrmScope(ctx, input.companyId);
  if (input.action === "UPDATE_STATUS" && input.status === "CONVERTED") {
    throw new ServiceError(
      "LEAD_CONVERSION_REQUIRED",
      "Convert leads individually so each one is linked to a customer record.",
      409
    );
  }

  if (input.action === "ASSIGN" && scope.isSalesRep) {
    throw new AuthorizationError(
      "Sales representatives cannot perform bulk lead assignment.",
      "FORBIDDEN_INSUFFICIENT_PERMISSION",
      403
    );
  }

  if (input.action === "UPDATE_STATUS" && !input.status) {
    throw new ServiceError("STATUS_REQUIRED", "Target status is required for bulk update.", 400);
  }

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const requestedLeadIds = [...new Set(input.leadIds)];
    let assigneeName: string | null = null;
    if (input.action === "ASSIGN" && input.assignedToUserId) {
      const user = await assertAssigneeInCompany(tx, scope.companyId, input.assignedToUserId);
      assigneeName = user.fullName;
    }

    const targets = await tx.lead.findMany({
      where: {
        id: { in: requestedLeadIds },
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
      select: {
        id: true,
        status: true,
        customerId: true,
        qualifiedAt: true,
        convertedAt: true,
        lostAt: true,
        assignedToUserId: true,
        updatedAt: true,
      },
    });

    if (targets.length === 0 || targets.length !== requestedLeadIds.length) {
      throw new ServiceError("LEADS_NOT_FOUND", "No authorized leads matched selection.", 404);
    }
    if (
      input.action === "UPDATE_STATUS" &&
      input.status &&
      targets.some((target) => !isValidLeadStatusTransition(target.status, input.status!))
    ) {
      throw new ServiceError(
        "INVALID_LEAD_STATUS_TRANSITION",
        "At least one selected lead cannot move to the requested status.",
        409
      );
    }

    const now = new Date();
    for (const target of targets) {
      if (input.action === "UPDATE_STATUS" && input.status) {
        const tsPatch = buildLeadStatusTimestampPatch(input.status, target);
        await tx.lead.update({
          where: { id: target.id },
          data: { status: input.status, ...tsPatch },
        });
        await tx.leadActivity.create({
          data: {
            companyId: scope.companyId,
            leadId: target.id,
            customerId: target.customerId,
            actorUserId: ctx.userId,
            activityType: "STATUS_CHANGED",
            summary: `Bulk status change from ${target.status} to ${input.status}`,
            metadataJson: { from: target.status, to: input.status, bulk: true },
          },
        });
        if (target.status !== input.status) {
          await emitAutomationEvent(tx, {
            companyId: scope.companyId,
            eventType: "lead.status_changed",
            aggregateType: "lead",
            aggregateId: target.id,
            idempotencyKey: `crm-bulk:status:${target.id}:${target.updatedAt.toISOString()}`,
            payload: { leadId: target.id, from: target.status, to: input.status, bulk: true },
          });
        }
      } else if (input.action === "ASSIGN") {
        await tx.lead.update({
          where: { id: target.id },
          data: { assignedToUserId: input.assignedToUserId ?? null },
        });
        await tx.leadActivity.create({
          data: {
            companyId: scope.companyId,
            leadId: target.id,
            customerId: target.customerId,
            actorUserId: ctx.userId,
            activityType: "ASSIGNED",
            summary: input.assignedToUserId
              ? `Bulk assigned to ${assigneeName ?? input.assignedToUserId}`
              : "Bulk unassigned",
          },
        });
        const nextAssigneeId = input.assignedToUserId ?? null;
        if (target.assignedToUserId !== nextAssigneeId) {
          await emitAutomationEvent(tx, {
            companyId: scope.companyId,
            eventType: "lead.assigned",
            aggregateType: "lead",
            aggregateId: target.id,
            idempotencyKey: `crm-bulk:assignment:${target.id}:${target.updatedAt.toISOString()}`,
            payload: {
              leadId: target.id,
              previousAssigneeId: target.assignedToUserId,
              nextAssigneeId,
              bulk: true,
            },
          });
        }
      } else if (input.action === "ARCHIVE") {
        await tx.lead.update({
          where: { id: target.id },
          data: { archivedAt: now },
        });
        await tx.leadActivity.create({
          data: {
            companyId: scope.companyId,
            leadId: target.id,
            customerId: target.customerId,
            actorUserId: ctx.userId,
            activityType: "ARCHIVED",
            summary: "Lead archived via bulk action",
          },
        });
      }
    }

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: `crm.leads_bulk_${input.action.toLowerCase()}`,
        resourceType: "lead",
        metadata: {
          count: targets.length,
          leadIds: targets.map((t) => t.id),
          status: input.status ?? null,
          assignedToUserId: input.assignedToUserId ?? null,
        },
        ipAddress,
      },
      tx
    );

    return { updatedCount: targets.length };
  });
}

export async function addLeadNote(
  ctx: AuthContext,
  leadId: string,
  note: string,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const lead = await tx.lead.findFirst({
      where: {
        id: leadId,
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
      select: { id: true, customerId: true },
    });

    if (!lead) {
      throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or access denied.", 404);
    }

    const activity = await tx.leadActivity.create({
      data: {
        companyId: scope.companyId,
        leadId: lead.id,
        customerId: lead.customerId,
        actorUserId: ctx.userId,
        activityType: "NOTE_ADDED",
        summary: note,
      },
      include: {
        actorUser: { select: { id: true, fullName: true, role: true } },
      },
    });

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "crm.lead_note_added",
        resourceType: "lead",
        resourceId: lead.id,
        ipAddress,
      },
      tx
    );

    return activity;
  });
}

export async function linkLeadPropertyInterest(
  ctx: AuthContext,
  leadId: string,
  propertyId: string,
  notes?: string,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const lead = await tx.lead.findFirst({
      where: {
        id: leadId,
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
      select: { id: true, customerId: true, interestedPropertyId: true },
    });
    if (!lead) {
      throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or access denied.", 404);
    }

    const property = await assertPropertyInCompany(tx, scope.companyId, propertyId);

    const existing = await tx.leadPropertyInterest.findUnique({
      where: { leadId_propertyId: { leadId: lead.id, propertyId: property.id } },
    });
    if (existing) {
      throw new ServiceError(
        "PROPERTY_ALREADY_LINKED",
        "This property is already linked to the lead.",
        409
      );
    }

    const interest = await tx.leadPropertyInterest.create({
      data: {
        companyId: scope.companyId,
        leadId: lead.id,
        propertyId: property.id,
        notes: notes ?? null,
      },
      include: {
        property: {
          select: { id: true, title: true, location: true, propertyType: true, bhk: true, price: true, status: true },
        },
      },
    });

    await tx.property.update({
      where: { id: property.id },
      data: { enquiryCount: { increment: 1 } },
    });

    if (!lead.interestedPropertyId) {
      await tx.lead.update({
        where: { id: lead.id },
        data: { interestedPropertyId: property.id },
      });
    }

    await recordLeadActivityAndAudit(tx, {
      companyId: scope.companyId,
      leadId: lead.id,
      customerId: lead.customerId,
      actorUserId: ctx.userId,
      activityType: "PROPERTY_INTEREST_LINKED",
      summary: `Linked property interest: ${property.title}`,
      auditAction: "crm.lead_property_linked",
      automationEventType: "property.interest_added",
      automationIdempotencyKey: `propint:${lead.id}:${property.id}`,
      metadata: { leadId: lead.id, propertyId: property.id, propertyTitle: property.title },
      ipAddress,
    });

    return interest;
  });
}

export async function convertLeadToCustomer(
  ctx: AuthContext,
  leadId: string,
  input: { existingCustomerId?: string; companyName?: string; address?: string; notes?: string },
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const lead = await tx.lead.findFirst({
      where: {
        id: leadId,
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
    });

    if (!lead) {
      throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or access denied.", 404);
    }

    if (lead.customerId) {
      const linked = await tx.customer.findFirst({
        where: { id: lead.customerId, companyId: scope.companyId },
      });
      if (linked) {
        return { customer: linked, createdNew: false, alreadyLinked: true };
      }
    }

    let customer = null;
    let createdNew = false;

    if (input.existingCustomerId) {
      customer = await tx.customer.findFirst({
        where: {
          id: input.existingCustomerId,
          companyId: scope.companyId,
          archivedAt: null,
          ...(scope.scopedUserId
            ? { leads: { some: { assignedToUserId: scope.scopedUserId } } }
            : {}),
        },
      });
      if (!customer) {
        throw new ServiceError("CUSTOMER_NOT_FOUND", "Selected customer not found.", 404);
      }
    } else {
      // Duplicate prevention: match existing customer in same company by email or normalized phone
      const matchOr: Prisma.CustomerWhereInput[] = [];
      if (lead.email) {
        matchOr.push({ email: { equals: lead.email, mode: "insensitive" } });
      }
      if (lead.phone) {
        matchOr.push({ phone: lead.phone });
      }

      if (matchOr.length > 0) {
        customer = await tx.customer.findFirst({
          where: {
            companyId: scope.companyId,
            archivedAt: null,
            OR: matchOr,
            ...(scope.scopedUserId
              ? { leads: { some: { assignedToUserId: scope.scopedUserId } } }
              : {}),
          },
        });
      }

      if (!customer) {
        customer = await tx.customer.create({
          data: {
            companyId: scope.companyId,
            fullName: lead.fullName,
            email: lead.email,
            phone: lead.phone,
            companyName: input.companyName ?? null,
            address: input.address ?? null,
            preferredLocation: lead.preferredLocation,
            budgetMin: lead.budgetMin,
            budgetMax: lead.budgetMax,
            notes: input.notes ?? lead.notes,
          },
        });
        createdNew = true;
      }
    }

    const tsPatch = buildLeadStatusTimestampPatch("CONVERTED", lead);
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        customerId: customer.id,
        status: "CONVERTED",
        ...tsPatch,
      },
    });

    await recordLeadActivityAndAudit(tx, {
      companyId: scope.companyId,
      leadId: lead.id,
      customerId: customer.id,
      actorUserId: ctx.userId,
      activityType: "CONVERTED",
      summary: createdNew
        ? `Converted lead to new customer ${customer.fullName}`
        : `Converted lead and linked existing customer ${customer.fullName} (duplicate prevented)`,
      auditAction: "crm.lead_converted",
      automationEventType: "lead.converted",
      metadata: {
        customerId: customer.id,
        createdNew,
      },
      ipAddress,
    });

    return { customer, createdNew, alreadyLinked: false };
  });
}

export async function getPipelineOverview(ctx: AuthContext, query: PipelineQuery) {
  const scope = resolveCrmScope(ctx, query.companyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const baseWhere: Prisma.LeadWhereInput = {
      companyId: scope.companyId,
      archivedAt: null,
      ...(scope.scopedUserId
        ? { assignedToUserId: scope.scopedUserId }
        : query.assignedToUserId
          ? { assignedToUserId: query.assignedToUserId }
          : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(query.search
        ? {
            OR: [
              { fullName: { contains: query.search, mode: "insensitive" } },
              { email: { contains: query.search, mode: "insensitive" } },
              { phone: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const stageGroups = await tx.lead.groupBy({
      by: ["status"],
      where: baseWhere,
      _count: { _all: true },
    });
    const countMap = new Map(stageGroups.map((g) => [g.status, g._count._all]));

    const stages = await Promise.all(
      LEAD_PIPELINE_STAGES.map(async (stage) => {
        const leads = await tx.lead.findMany({
          where: { ...baseWhere, status: stage.status },
          select: leadListSelect,
          orderBy: [{ priority: "desc" }, { updatedAt: "desc" }],
          take: 25,
        });
        return {
          status: stage.status,
          label: stage.label,
          count: countMap.get(stage.status) ?? 0,
          leads,
        };
      })
    );

    return { stages, scope };
  });
}
