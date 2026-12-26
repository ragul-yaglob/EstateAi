import { CompanyStatus, PlanTier, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, requirePermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";

function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const listPlatformTenantsQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.nativeEnum(CompanyStatus).optional(),
  planTier: z.nativeEnum(PlanTier).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
});

export const createPlatformTenantSchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must use lowercase letters, numbers, and hyphens.")
    .min(2)
    .max(80)
    .optional(),
  status: z.enum(["ACTIVE", "TRIAL"]).default("ACTIVE"),
  planTier: z.nativeEnum(PlanTier).default("STARTER"),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine(isValidIanaTimezone, "Invalid IANA timezone.")
    .default("Asia/Kolkata"),
  currency: z.enum(["INR", "USD", "AED", "EUR", "GBP"]).default("INR"),
});

export const updatePlatformTenantSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    status: z.nativeEnum(CompanyStatus).optional(),
    planTier: z.nativeEnum(PlanTier).optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine(isValidIanaTimezone, "Invalid IANA timezone.")
      .optional(),
    currency: z.enum(["INR", "USD", "AED", "EUR", "GBP"]).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .refine(
    (v) =>
      v.name !== undefined ||
      v.status !== undefined ||
      v.planTier !== undefined ||
      v.timezone !== undefined ||
      v.currency !== undefined,
    { message: "Provide at least one tenant field to update." }
  );

export type ListPlatformTenantsQuery = z.infer<typeof listPlatformTenantsQuerySchema>;
export type CreatePlatformTenantInput = z.infer<typeof createPlatformTenantSchema>;
export type UpdatePlatformTenantInput = z.infer<typeof updatePlatformTenantSchema>;

function slugifyTenantName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base || `tenant-${Date.now().toString(36)}`;
}

export async function listPlatformTenants(
  ctx: AuthContext,
  rawQuery: Partial<ListPlatformTenantsQuery> = {}
) {
  requirePermission(ctx, "platform:tenants:manage");
  const query = listPlatformTenantsQuerySchema.parse(rawQuery);
  const search = query.search?.trim();
  const skip = (query.page - 1) * query.pageSize;

  const where: Prisma.CompanyWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.planTier ? { planTier: query.planTier } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { slug: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [items, total, grouped] = await Promise.all([
    prisma.company.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      skip,
      take: query.pageSize,
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        planTier: true,
        timezone: true,
        currency: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            users: true,
            leads: true,
            properties: true,
          },
        },
      },
    }),
    prisma.company.count({ where }),
    prisma.company.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
  ]);

  const statusCounts: Record<CompanyStatus, number> = {
    ACTIVE: 0,
    SUSPENDED: 0,
    TRIAL: 0,
  };
  let allTenantsTotal = 0;
  for (const row of grouped) {
    statusCounts[row.status] = row._count._all;
    allTenantsTotal += row._count._all;
  }

  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    summary: {
      total: allTenantsTotal,
      active: statusCounts.ACTIVE,
      trial: statusCounts.TRIAL,
      suspended: statusCounts.SUSPENDED,
    },
  };
}

export async function createPlatformTenant(
  ctx: AuthContext,
  rawInput: CreatePlatformTenantInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "platform:tenants:manage");
  const input = createPlatformTenantSchema.parse(rawInput);
  const slug = input.slug ?? slugifyTenantName(input.name);

  const existing = await prisma.company.findUnique({
    where: { slug },
    select: { id: true },
  });
  if (existing) {
    throw new ServiceError(
      "TENANT_SLUG_EXISTS",
      `A tenant with slug "${slug}" already exists.`,
      409
    );
  }

  const created = await prisma.$transaction(async (tx) => {
    const company = await tx.company.create({
      data: {
        name: input.name,
        slug,
        status: input.status,
        planTier: input.planTier,
        timezone: input.timezone,
        currency: input.currency,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        planTier: true,
        timezone: true,
        currency: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            users: true,
            leads: true,
            properties: true,
          },
        },
      },
    });

    await writeAuditLog(
      {
        companyId: company.id,
        actorUserId: ctx.userId,
        action: "platform.tenant_created",
        resourceType: "company",
        resourceId: company.id,
        ipAddress: ipAddress ?? null,
        metadata: {
          slug: company.slug,
          status: company.status,
          planTier: company.planTier,
        },
      },
      tx
    );

    return company;
  });

  return created;
}

export async function updatePlatformTenant(
  ctx: AuthContext,
  companyId: string,
  rawInput: UpdatePlatformTenantInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "platform:tenants:manage");
  const input = updatePlatformTenantSchema.parse(rawInput);

  return runInTenantTransaction(companyId, true, async (tx) => {
    const existing = await tx.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        planTier: true,
        timezone: true,
        currency: true,
      },
    });

    if (!existing) {
      throw new ServiceError("TENANT_NOT_FOUND", "Tenant workspace not found.", 404);
    }

    const updated = await tx.company.update({
      where: { id: companyId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.planTier !== undefined ? { planTier: input.planTier } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
      },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        planTier: true,
        timezone: true,
        currency: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            users: true,
            leads: true,
            properties: true,
          },
        },
      },
    });

    let revokedSessions = 0;
    if (input.status === "SUSPENDED" && existing.status !== "SUSPENDED") {
      const revoked = await tx.session.deleteMany({
        where: { user: { companyId } },
      });
      revokedSessions = revoked.count;
    }

    const changedFields = [
      ...(input.name !== undefined && input.name !== existing.name ? ["name"] : []),
      ...(input.status !== undefined && input.status !== existing.status ? ["status"] : []),
      ...(input.planTier !== undefined && input.planTier !== existing.planTier ? ["planTier"] : []),
      ...(input.timezone !== undefined && input.timezone !== existing.timezone ? ["timezone"] : []),
      ...(input.currency !== undefined && input.currency !== existing.currency ? ["currency"] : []),
    ];

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action:
          input.status === "SUSPENDED" && existing.status !== "SUSPENDED"
            ? "platform.tenant_suspended"
            : "platform.tenant_updated",
        resourceType: "company",
        resourceId: companyId,
        ipAddress: ipAddress ?? null,
        metadata: {
          previousStatus: existing.status,
          nextStatus: updated.status,
          changedFields,
          revokedSessions,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      },
      tx
    );

    return updated;
  });
}
