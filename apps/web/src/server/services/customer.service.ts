import { Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, AuthorizationError, hasPermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { normalizePhone, resolveCrmScope } from "@/server/services/crm-helpers";
import {
  CreateCustomerInput,
  CustomerListQuery,
  UpdateCustomerInput,
} from "@/server/validation/crm";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listCustomers(ctx: AuthContext, query: CustomerListQuery) {
  const scope = resolveCrmScope(ctx, query.companyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const andClauses: Prisma.CustomerWhereInput[] = [{ companyId: scope.companyId }];

    if (!query.includeArchived) {
      andClauses.push({ archivedAt: null });
    }

    if (scope.scopedUserId) {
      andClauses.push({
        leads: {
          some: { assignedToUserId: scope.scopedUserId },
        },
      });
    }

    if (query.search) {
      const term = query.search.trim();
      const searchOr: Prisma.CustomerWhereInput[] = [
        { fullName: { contains: term, mode: "insensitive" } },
        { email: { contains: term, mode: "insensitive" } },
        { phone: { contains: term, mode: "insensitive" } },
        { companyName: { contains: term, mode: "insensitive" } },
      ];
      if (UUID_REGEX.test(term)) {
        searchOr.push({ id: term });
      }
      andClauses.push({ OR: searchOr });
    }

    const where: Prisma.CustomerWhereInput = { AND: andClauses };

    const [items, total] = await Promise.all([
      tx.customer.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          _count: { select: { leads: true, followUps: true } },
        },
      }),
      tx.customer.count({ where }),
    ]);

    return { items, total, page: query.page, pageSize: query.pageSize, scope };
  });
}

export async function getCustomerById(
  ctx: AuthContext,
  customerId: string,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const customer = await tx.customer.findFirst({
      where: {
        id: customerId,
        companyId: scope.companyId,
        ...(scope.scopedUserId
          ? { leads: { some: { assignedToUserId: scope.scopedUserId } } }
          : {}),
      },
      include: {
        leads: {
          where: scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : undefined,
          orderBy: { createdAt: "desc" },
          include: {
            assignedToUser: { select: { id: true, fullName: true } },
            interestedProperty: { select: { id: true, title: true, location: true } },
            propertyInterests: {
              include: {
                property: {
                  select: { id: true, title: true, location: true, propertyType: true, status: true },
                },
              },
            },
          },
        },
        followUps: {
          where: scope.scopedUserId
            ? {
                OR: [
                  { assignedToUserId: scope.scopedUserId },
                  { lead: { assignedToUserId: scope.scopedUserId } },
                ],
              }
            : undefined,
          orderBy: { dueAt: "desc" },
          take: 25,
          include: {
            assignedToUser: { select: { id: true, fullName: true } },
            lead: { select: { id: true, fullName: true } },
          },
        },
        leadActivities: {
          where: scope.scopedUserId
            ? { lead: { assignedToUserId: scope.scopedUserId } }
            : undefined,
          orderBy: { createdAt: "desc" },
          take: 30,
          include: {
            actorUser: { select: { id: true, fullName: true, role: true } },
          },
        },
      },
    });

    if (!customer) {
      throw new ServiceError("CUSTOMER_NOT_FOUND", "Customer not found or access denied.", 404);
    }

    return customer;
  });
}

export async function createCustomer(
  ctx: AuthContext,
  input: CreateCustomerInput,
  ipAddress?: string | null
) {
  if (!hasPermission(ctx.role, "leads:read:all")) {
    throw new AuthorizationError(
      "Only managers, admins, or owners can create standalone customer records directly.",
      "FORBIDDEN_INSUFFICIENT_PERMISSION",
      403
    );
  }
  const scope = resolveCrmScope(ctx, input.companyId);
  const phone = normalizePhone(input.phone);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const dupOr: Prisma.CustomerWhereInput[] = [];
    if (input.email) {
      dupOr.push({ email: { equals: input.email, mode: "insensitive" } });
    }
    if (phone) {
      dupOr.push({ phone });
    }

    if (dupOr.length > 0) {
      const existing = await tx.customer.findFirst({
        where: { companyId: scope.companyId, archivedAt: null, OR: dupOr },
        select: { id: true, fullName: true },
      });
      if (existing) {
        throw new ServiceError(
          "DUPLICATE_CUSTOMER",
          `A customer with this email or phone already exists (${existing.fullName}).`,
          409
        );
      }
    }

    const customer = await tx.customer.create({
      data: {
        companyId: scope.companyId,
        fullName: input.fullName,
        email: input.email ?? null,
        phone,
        companyName: input.companyName ?? null,
        address: input.address ?? null,
        preferredLocation: input.preferredLocation ?? null,
        budgetMin: input.budgetMin ?? null,
        budgetMax: input.budgetMax ?? null,
        notes: input.notes ?? null,
      },
    });

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "crm.customer_created",
        resourceType: "customer",
        resourceId: customer.id,
        metadata: { fullName: customer.fullName },
        ipAddress,
      },
      tx
    );

    return customer;
  });
}

export async function updateCustomer(
  ctx: AuthContext,
  customerId: string,
  input: UpdateCustomerInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  if (!hasPermission(ctx.role, "leads:read:all")) {
    throw new AuthorizationError(
      "Only managers, admins, or owners can edit customer profiles.",
      "FORBIDDEN_INSUFFICIENT_PERMISSION",
      403
    );
  }
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const existing = await tx.customer.findFirst({
      where: { id: customerId, companyId: scope.companyId },
    });
    if (!existing) {
      throw new ServiceError("CUSTOMER_NOT_FOUND", "Customer not found.", 404);
    }

    const nextPhone = input.phone !== undefined ? normalizePhone(input.phone) : undefined;
    const dupOr: Prisma.CustomerWhereInput[] = [];
    if (input.email) {
      dupOr.push({ email: { equals: input.email, mode: "insensitive" } });
    }
    if (nextPhone) {
      dupOr.push({ phone: nextPhone });
    }
    if (dupOr.length > 0) {
      const conflict = await tx.customer.findFirst({
        where: {
          companyId: scope.companyId,
          id: { not: customerId },
          archivedAt: null,
          OR: dupOr,
        },
        select: { id: true },
      });
      if (conflict) {
        throw new ServiceError(
          "DUPLICATE_CUSTOMER",
          "Another customer already uses this email or phone.",
          409
        );
      }
    }

    const updated = await tx.customer.update({
      where: { id: customerId },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(nextPhone !== undefined ? { phone: nextPhone } : {}),
        ...(input.companyName !== undefined ? { companyName: input.companyName } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.preferredLocation !== undefined
          ? { preferredLocation: input.preferredLocation }
          : {}),
        ...(input.budgetMin !== undefined ? { budgetMin: input.budgetMin } : {}),
        ...(input.budgetMax !== undefined ? { budgetMax: input.budgetMax } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.archived !== undefined
          ? { archivedAt: input.archived ? (existing.archivedAt ?? new Date()) : null }
          : {}),
      },
    });

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "crm.customer_updated",
        resourceType: "customer",
        resourceId: customerId,
        metadata: { updatedFields: Object.keys(input) },
        ipAddress,
      },
      tx
    );

    return updated;
  });
}
