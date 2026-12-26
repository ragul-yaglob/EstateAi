import { Prisma } from "@prisma/client";
import { z } from "zod";
import { applyTenantContext, runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { sanitizeCsvCell } from "@/server/services/campaign-analytics-csv";

export const MAX_AUDIT_EXPORT_ROWS = 2000;

export const listAuditLogsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  action: z.string().trim().max(120).optional(),
  resourceType: z.string().trim().max(80).optional(),
  actorUserId: z.string().uuid().optional(),
  search: z.string().trim().max(120).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;

export interface AuditEntryInput {
  companyId: string | null;
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

export async function writeAuditLog(
  entry: AuditEntryInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const createData = {
    companyId: entry.companyId,
    actorUserId: entry.actorUserId,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId ?? null,
    metadataJson: (entry.metadata ?? {}) as Prisma.InputJsonValue,
    ipAddress: entry.ipAddress ?? null,
  };

  if (tx) {
    await applyTenantContext(tx, entry.companyId, entry.companyId === null);
    await tx.auditLog.create({ data: createData });
    return;
  }

  await runInTenantTransaction(entry.companyId, entry.companyId === null, async (scopedTx) => {
    await scopedTx.auditLog.create({ data: createData });
  });
}

function buildAuditWhere(
  companyId: string,
  options: {
    action?: string;
    resourceType?: string;
    actorUserId?: string;
    search?: string;
    from?: string;
    to?: string;
  }
): Prisma.AuditLogWhereInput {
  const createdAt: Prisma.DateTimeFilter = {};
  if (options.from) createdAt.gte = new Date(options.from);
  if (options.to) createdAt.lte = new Date(options.to);
  const search = options.search?.trim();

  return {
    companyId,
    ...(options.action?.trim() ? { action: options.action.trim() } : {}),
    ...(options.resourceType?.trim() ? { resourceType: options.resourceType.trim() } : {}),
    ...(options.actorUserId ? { actorUserId: options.actorUserId } : {}),
    ...(Object.keys(createdAt).length > 0 ? { createdAt } : {}),
    ...(search
      ? {
          OR: [
            { action: { contains: search, mode: "insensitive" } },
            { resourceType: { contains: search, mode: "insensitive" } },
            { resourceId: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

export async function listAuditLogs(
  ctx: AuthContext,
  options: {
    targetCompanyId?: string;
    companyId?: string;
    page?: number;
    pageSize?: number;
    action?: string;
    resourceType?: string;
    actorUserId?: string;
    search?: string;
    from?: string;
    to?: string;
  } = {}
) {
  requirePermission(ctx, "audit_logs:read");
  const companyId = assertSameTenant(
    ctx,
    options.targetCompanyId ?? options.companyId ?? ctx.companyId
  );
  const page = Math.max(1, Math.trunc(options.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(options.pageSize ?? 25)));

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const where = buildAuditWhere(companyId, options);

    const [items, total] = await Promise.all([
      tx.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          actorUser: {
            select: { id: true, fullName: true, email: true, role: true },
          },
        },
      }),
      tx.auditLog.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  });
}

export async function exportAuditLogsCsv(
  ctx: AuthContext,
  options: Omit<ListAuditLogsQuery, "page" | "pageSize"> = {}
) {
  requirePermission(ctx, "audit_logs:read");
  const companyId = assertSameTenant(ctx, options.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const where = buildAuditWhere(companyId, options);
    const [totalMatching, items] = await Promise.all([
      tx.auditLog.count({ where }),
      tx.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: MAX_AUDIT_EXPORT_ROWS,
        include: {
          actorUser: {
            select: { fullName: true, email: true, role: true },
          },
        },
      }),
    ]);

    const headers = [
      "Timestamp",
      "Action",
      "Resource Type",
      "Resource ID",
      "Actor Name",
      "Actor Email",
      "Actor Role",
      "IP Address",
    ];
    const rows = items.map((item) => [
      item.createdAt.toISOString(),
      item.action,
      item.resourceType,
      item.resourceId ?? "",
      item.actorUser?.fullName ?? "System",
      item.actorUser?.email ?? "",
      item.actorUser?.role ?? "",
      item.ipAddress ?? "",
    ]);

    const csv = [headers, ...rows]
      .map((row) => row.map(sanitizeCsvCell).join(","))
      .join("\r\n");

    return {
      csv,
      exportedCount: items.length,
      totalMatching,
      truncated: totalMatching > MAX_AUDIT_EXPORT_ROWS,
    };
  });
}
