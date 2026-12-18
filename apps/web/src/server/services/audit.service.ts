import { Prisma } from "@prisma/client";
import { applyTenantContext, runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";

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

export async function listAuditLogs(
  ctx: AuthContext,
  options: { targetCompanyId?: string; page?: number; pageSize?: number; action?: string } = {}
) {
  requirePermission(ctx, "audit_logs:read");
  const companyId = assertSameTenant(ctx, options.targetCompanyId ?? ctx.companyId);
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 25));

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const where: Prisma.AuditLogWhereInput = {
      companyId,
      ...(options.action ? { action: options.action } : {}),
    };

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

    return { items, total, page, pageSize };
  });
}
