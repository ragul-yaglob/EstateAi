import { CommunicationChannel, Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { rotateEncryptedSecret } from "@/server/security/crypto";
import { AuthContext, requirePermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { resolveSelectedTenant } from "@/server/services/tenant-context.service";

export const DEFAULT_DAILY_CHANNEL_QUOTAS: Record<CommunicationChannel, number> = {
  WHATSAPP: 1000,
  EMAIL: 2000,
  VOICE: 200,
};

export const DEFAULT_CHANNEL_UNIT_COST_MINOR: Record<CommunicationChannel, number> = {
  WHATSAPP: 80, // ₹0.80 / message in minor units (paise)
  EMAIL: 10,    // ₹0.10 / email
  VOICE: 150,   // ₹1.50 / call
};

function todayUtcDate(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Checks per-tenant daily quota and atomically increments UsageMeterRecord.
 */
export async function checkAndConsumeCommunicationQuota(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    channel: CommunicationChannel;
    dailyLimit?: number;
    unitCostMinor?: number;
    currency?: string;
    units?: number;
  }
): Promise<{ count: number; costMinor: number; limit: number }> {
  const units = Math.max(1, params.units ?? 1);
  const limit = params.dailyLimit ?? DEFAULT_DAILY_CHANNEL_QUOTAS[params.channel];
  const costDelta = (params.unitCostMinor ?? DEFAULT_CHANNEL_UNIT_COST_MINOR[params.channel]) * units;
  const currency = params.currency ?? "INR";
  const usageDate = todayUtcDate();

  const existing = await tx.usageMeterRecord.findUnique({
    where: {
      companyId_channel_usageDate: {
        companyId: params.companyId,
        channel: params.channel,
        usageDate,
      },
    },
    select: { count: true, costMinor: true },
  });

  const currentCount = existing?.count ?? 0;
  if (currentCount + units > limit) {
    throw new ServiceError(
      "COMMUNICATION_QUOTA_EXCEEDED",
      `Daily ${params.channel} quota exceeded (${limit}/day).`,
      429
    );
  }

  const updated = await tx.usageMeterRecord.upsert({
    where: {
      companyId_channel_usageDate: {
        companyId: params.companyId,
        channel: params.channel,
        usageDate,
      },
    },
    create: {
      companyId: params.companyId,
      channel: params.channel,
      usageDate,
      count: units,
      costMinor: costDelta,
      currency,
    },
    update: {
      count: { increment: units },
      costMinor: { increment: costDelta },
      currency,
    },
    select: { count: true, costMinor: true },
  });

  return { count: updated.count, costMinor: updated.costMinor, limit };
}

export async function recordCommunicationDlqFailure(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    channel: CommunicationChannel;
    targetAddress: string;
    payload: Prisma.InputJsonValue;
    idempotencyKey?: string | null;
    errorMessage: string;
    maxRetries?: number;
  }
) {
  const maxRetries = params.maxRetries ?? 3;
  const nextRetryAt = new Date(Date.now() + 60_000); // 1m initial exponential backoff
  return tx.communicationDlqItem.create({
    data: {
      companyId: params.companyId,
      channel: params.channel,
      targetAddress: params.targetAddress.slice(0, 255),
      payloadJson: params.payload,
      idempotencyKey: params.idempotencyKey ?? null,
      retryCount: 0,
      maxRetries,
      status: "PENDING",
      lastError: params.errorMessage.slice(0, 1000),
      nextRetryAt,
    },
    select: { id: true, status: true, retryCount: true, nextRetryAt: true },
  });
}

export async function listCommunicationDlqItems(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "integrations:manage");
  const selection = await resolveSelectedTenant(ctx, targetCompanyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError("TENANT_REQUIRED", "Select a tenant first.", 400);
  }
  const companyId = selection.selectedCompanyId;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return tx.communicationDlqItem.findMany({
      where: { companyId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  });
}

export async function retryCommunicationDlqItem(
  ctx: AuthContext,
  dlqItemId: string,
  targetCompanyId?: string
) {
  requirePermission(ctx, "integrations:manage");
  const selection = await resolveSelectedTenant(ctx, targetCompanyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError("TENANT_REQUIRED", "Select a tenant first.", 400);
  }
  const companyId = selection.selectedCompanyId;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const item = await tx.communicationDlqItem.findFirst({
      where: { id: dlqItemId, companyId },
    });
    if (!item) {
      throw new ServiceError("DLQ_ITEM_NOT_FOUND", "DLQ item not found.", 404);
    }
    if (item.retryCount >= item.maxRetries) {
      throw new ServiceError(
        "DLQ_MAX_RETRIES_REACHED",
        `Maximum retries (${item.maxRetries}) reached for this DLQ item.`,
        409
      );
    }

    const nextRetryCount = item.retryCount + 1;
    const backoffSeconds = Math.pow(2, nextRetryCount) * 60;
    const updated = await tx.communicationDlqItem.update({
      where: { id: item.id },
      data: {
        retryCount: nextRetryCount,
        status: "RETRIED",
        nextRetryAt: new Date(Date.now() + backoffSeconds * 1000),
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "communication_dlq.retried",
        resourceType: "communication_dlq_item",
        resourceId: item.id,
        metadata: { channel: item.channel, retryCount: nextRetryCount, simulatedOnly: true },
      },
      tx
    );

    return updated;
  });
}

export async function rotateTenantIntegrationSecrets(
  ctx: AuthContext,
  targetCompanyId?: string,
  ipAddress?: string | null
): Promise<{ rotatedCount: number }> {
  requirePermission(ctx, "integrations:manage");
  const selection = await resolveSelectedTenant(ctx, targetCompanyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError("TENANT_REQUIRED", "Select a tenant first.", 400);
  }
  const companyId = selection.selectedCompanyId;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const rows = await tx.integration.findMany({
      where: { companyId, credentialsEnc: { not: null } },
      select: { id: true, channel: true, credentialsEnc: true },
    });

    let rotatedCount = 0;
    for (const row of rows) {
      if (!row.credentialsEnc) continue;
      const reEncrypted = rotateEncryptedSecret(row.credentialsEnc);
      await tx.integration.update({
        where: { id: row.id },
        data: { credentialsEnc: reEncrypted },
      });
      rotatedCount += 1;
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "integration.secrets_rotated",
        resourceType: "integration",
        metadata: { rotatedCount },
        ipAddress: ipAddress ?? null,
      },
      tx
    );

    return { rotatedCount };
  });
}

export async function getProviderHealthAndCircuitSummary(
  ctx: AuthContext,
  targetCompanyId?: string
) {
  requirePermission(ctx, "integrations:manage");
  const selection = await resolveSelectedTenant(ctx, targetCompanyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError("TENANT_REQUIRED", "Select a tenant first.", 400);
  }
  const companyId = selection.selectedCompanyId;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [webhookFailures24h, commFailures24h, dlqPending, dlqRetried, usageToday] =
      await Promise.all([
        tx.webhookEvent.groupBy({
          by: ["channel"],
          where: { companyId, status: "FAILED", createdAt: { gte: since } },
          _count: { _all: true },
        }),
        tx.communicationLog.groupBy({
          by: ["channel"],
          where: { companyId, status: "FAILED", createdAt: { gte: since } },
          _count: { _all: true },
        }),
        tx.communicationDlqItem.count({ where: { companyId, status: "PENDING" } }),
        tx.communicationDlqItem.count({ where: { companyId, status: "RETRIED" } }),
        tx.usageMeterRecord.findMany({
          where: { companyId, usageDate: todayUtcDate() },
          select: { channel: true, count: true, costMinor: true, currency: true },
        }),
      ]);

    const channels: CommunicationChannel[] = ["WHATSAPP", "EMAIL", "VOICE"];
    const webhookFailMap = new Map(webhookFailures24h.map((r) => [r.channel, r._count._all]));
    const commFailMap = new Map(commFailures24h.map((r) => [r.channel, r._count._all]));
    const usageMap = new Map(usageToday.map((r) => [r.channel, r]));

    return {
      channels: channels.map((channel) => {
        const deliveryFailures24h = commFailMap.get(channel) ?? 0;
        const webhookFailures = webhookFailMap.get(channel) ?? 0;
        const circuitState = deliveryFailures24h >= 10 ? "OPEN" : "CLOSED";
        const usage = usageMap.get(channel);
        return {
          channel,
          circuitState,
          deliveryFailures24h,
          webhookFailures24h: webhookFailures,
          todayCount: usage?.count ?? 0,
          todayCostMinor: usage?.costMinor ?? 0,
          currency: usage?.currency ?? "INR",
          dailyQuota: DEFAULT_DAILY_CHANNEL_QUOTAS[channel],
        };
      }),
      dlq: {
        pending: dlqPending,
        retried: dlqRetried,
      },
    };
  });
}
