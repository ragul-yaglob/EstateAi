import net from "node:net";
import { CommunicationChannel, Prisma } from "@prisma/client";
import { getServerEnv } from "@/lib/env";
import { runInTenantTransaction } from "@/server/db/prisma";
import { writeAuditLog } from "@/server/services/audit.service";
import { buildSanitizedAiAuditMetadata } from "@/server/ai-agents/pii";

export const AI_REDIS_CHECKPOINT_PREFIX = "estateai:ai_ckpt";
export const DEFAULT_CHECKPOINT_RETENTION_DAYS = 7;
export const DEFAULT_MEMORY_RETENTION_DAYS = 180;

export function buildRedisCheckpointKey(
  companyId: string,
  channel: CommunicationChannel,
  threadId: string
): string {
  return `${AI_REDIS_CHECKPOINT_PREFIX}:${companyId}:${channel}:${threadId}`;
}

export function buildCompanyRedisCheckpointPrefix(companyId: string): string {
  return `${AI_REDIS_CHECKPOINT_PREFIX}:${companyId}:*`;
}

function parseRedisUrl(rawUrl: string): { host: string; port: number; password?: string; db: number } {
  try {
    const parsed = new URL(rawUrl);
    const dbNum = Number(parsed.pathname.replace("/", "") || "0");
    return {
      host: parsed.hostname || "127.0.0.1",
      port: Number(parsed.port || 6380),
      password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
      db: Number.isFinite(dbNum) ? dbNum : 0,
    };
  } catch {
    return { host: "127.0.0.1", port: 6380, db: 0 };
  }
}

function encodeResp(args: string[]): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    out += `$${Buffer.byteLength(arg, "utf8")}\r\n${arg}\r\n`;
  }
  return out;
}

/**
 * Deletes explicit tenant-bound checkpoint keys from Redis over RESP2.
 * Refuses any key outside `estateai:ai_ckpt:{companyId}:*` as a defense-in-depth safeguard.
 */
export async function deleteTenantRedisKeys(
  companyId: string,
  keys: string[],
  timeoutMs = 1500
): Promise<{ deleted: number; attempted: number }> {
  const prefix = `${AI_REDIS_CHECKPOINT_PREFIX}:${companyId}:`;
  const scopedKeys = keys.filter((k) => k.startsWith(prefix));
  if (scopedKeys.length === 0) {
    return { deleted: 0, attempted: 0 };
  }

  const { host, port, password, db } = parseRedisUrl(getServerEnv().REDIS_URL);

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let buffer = "";
    let settled = false;

    const finish = (deleted: number) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ deleted, attempted: scopedKeys.length });
    };

    const timer = setTimeout(() => finish(0), timeoutMs);
    socket.on("error", () => {
      clearTimeout(timer);
      finish(0);
    });

    socket.on("connect", () => {
      let pipeline = "";
      if (password) pipeline += encodeResp(["AUTH", password]);
      if (db > 0) pipeline += encodeResp(["SELECT", String(db)]);
      pipeline += encodeResp(["DEL", ...scopedKeys]);
      socket.write(pipeline);
    });

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\r\n");
      const delReply = lines.find((l) => l.startsWith(":"));
      if (delReply) {
        clearTimeout(timer);
        finish(Number(delReply.slice(1)) || 0);
      }
    });
  });
}

/**
 * Coordinates Tier 1 checkpoint and Tier 2 long-term memory cleanup inside PostgreSQL
 * whenever a lead opts out (single-channel or full privacy/erasure) or is deleted/anonymized,
 * returning the exact tenant-scoped Redis keys to purge post-commit.
 */
export async function handleLeadOptOutMemoryLifecycle(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    leadId: string;
    actorUserId?: string | null;
    channel?: CommunicationChannel | null;
    fullOptOutOrErasure: boolean;
    ipAddress?: string | null;
  }
): Promise<{
  deletedCheckpoints: number;
  deletedMemories: number;
  deletedMlPredictions: number;
  deletedMlSnapshots: number;
  redisKeysToDelete: string[];
}> {
  const checkpoints = await tx.aiConversationCheckpoint.findMany({
    where: {
      companyId: params.companyId,
      leadId: params.leadId,
      ...(!params.fullOptOutOrErasure && params.channel ? { channel: params.channel } : {}),
    },
    select: { id: true, channel: true, threadId: true },
  });

  const redisKeysToDelete = checkpoints.map((cp) =>
    buildRedisCheckpointKey(params.companyId, cp.channel, cp.threadId)
  );

  let deletedCheckpoints = 0;
  if (checkpoints.length > 0) {
    const delCp = await tx.aiConversationCheckpoint.deleteMany({
      where: {
        companyId: params.companyId,
        id: { in: checkpoints.map((c) => c.id) },
      },
    });
    deletedCheckpoints = delCp.count;
  }

  let deletedMemories = 0;
  let deletedMlPredictions = 0;
  let deletedMlSnapshots = 0;
  if (params.fullOptOutOrErasure) {
    const delMem = await tx.aiLeadMemory.deleteMany({
      where: {
        companyId: params.companyId,
        leadId: params.leadId,
      },
    });
    deletedMemories = delMem.count;

    if (tx.aiLeadPrediction?.deleteMany) {
      const delPred = await tx.aiLeadPrediction.deleteMany({
        where: {
          companyId: params.companyId,
          leadId: params.leadId,
        },
      });
      deletedMlPredictions = delPred.count;
    }

    if (tx.aiLeadFeatureSnapshot?.deleteMany) {
      const delSnap = await tx.aiLeadFeatureSnapshot.deleteMany({
        where: {
          companyId: params.companyId,
          leadId: params.leadId,
        },
      });
      deletedMlSnapshots = delSnap.count;
    }
  }

  const totalPurged =
    deletedCheckpoints + deletedMemories + deletedMlPredictions + deletedMlSnapshots;

  if (totalPurged > 0) {
    await writeAuditLog(
      {
        companyId: params.companyId,
        actorUserId: params.actorUserId ?? null,
        action: params.fullOptOutOrErasure
          ? "ai_agent.lead_memory_erased"
          : "ai_agent.channel_checkpoint_cleared",
        resourceType: "lead",
        resourceId: params.leadId,
        metadata: buildSanitizedAiAuditMetadata({
          agentType: "CUSTOMER_CONVERSATION",
          leadId: params.leadId,
          outcome: params.fullOptOutOrErasure ? "FULL_OPT_OUT_PURGE" : "CHANNEL_OPT_OUT_PURGE",
          purgedCount: totalPurged,
        }),
        ipAddress: params.ipAddress,
      },
      tx
    );
  }

  return {
    deletedCheckpoints,
    deletedMemories,
    deletedMlPredictions,
    deletedMlSnapshots,
    redisKeysToDelete,
  };
}

/**
 * Retention purge foundation for expired Tier 1 checkpoints, Tier 2 lead memories, and Stage 8 run/tool logs.
 */
export async function purgeExpiredAiRecords(
  batchSize = 200,
  redisCleaner: (companyId: string, keys: string[]) => Promise<unknown> = deleteTenantRedisKeys
): Promise<{
  expiredCheckpoints: number;
  expiredMemories: number;
  expiredRuns: number;
}> {
  const now = new Date();
  const expiredKeysByCompany = new Map<string, string[]>();

  const counts = await runInTenantTransaction(null, true, async (tx) => {
    const dueCheckpoints = await tx.aiConversationCheckpoint.findMany({
      where: { expiresAt: { lte: now } },
      take: batchSize,
      select: { id: true, companyId: true, channel: true, threadId: true },
    });

    for (const cp of dueCheckpoints) {
      const list = expiredKeysByCompany.get(cp.companyId) ?? [];
      list.push(buildRedisCheckpointKey(cp.companyId, cp.channel, cp.threadId));
      expiredKeysByCompany.set(cp.companyId, list);
    }

    const delCheckpoints =
      dueCheckpoints.length > 0
        ? await tx.aiConversationCheckpoint.deleteMany({
            where: { id: { in: dueCheckpoints.map((c) => c.id) } },
          })
        : { count: 0 };

    const delMemories = await tx.aiLeadMemory.deleteMany({
      where: { expiresAt: { lte: now } },
    });

    const delRuns = await tx.aiAgentRun.deleteMany({
      where: { expiresAt: { lte: now } },
    });

    return {
      expiredCheckpoints: delCheckpoints.count,
      expiredMemories: delMemories.count,
      expiredRuns: delRuns.count,
    };
  });

  for (const [companyId, keys] of expiredKeysByCompany.entries()) {
    await redisCleaner(companyId, keys);
  }

  return counts;
}

/**
 * Batch-limited retention purge for Stage 9 ML snapshots (180d), predictions (180d), and sales forecasts (90d).
 * Uses bounded ID selection (`take: batchSize`) so retention sweeps remain predictable under RLS.
 */
export async function purgeExpiredMlRecords(
  batchSize = 200,
  companyId: string | null = null
): Promise<{
  expiredPredictions: number;
  expiredFeatureSnapshots: number;
  expiredSalesForecasts: number;
}> {
  const safeBatch = Math.max(1, Math.min(1000, Math.trunc(batchSize)));
  const now = new Date();
  const scopeFilter = companyId ? { companyId } : {};

  return runInTenantTransaction(companyId, companyId === null, async (tx) => {
    const duePredIds = await tx.aiLeadPrediction.findMany({
      where: { ...scopeFilter, expiresAt: { lte: now } },
      take: safeBatch,
      orderBy: { expiresAt: "asc" },
      select: { id: true },
    });

    const delPred =
      duePredIds.length > 0
        ? await tx.aiLeadPrediction.deleteMany({
            where: { ...scopeFilter, id: { in: duePredIds.map((r) => r.id) } },
          })
        : { count: 0 };

    const dueSnapIds = await tx.aiLeadFeatureSnapshot.findMany({
      where: { ...scopeFilter, expiresAt: { lte: now } },
      take: safeBatch,
      orderBy: { expiresAt: "asc" },
      select: { id: true },
    });

    const delSnap =
      dueSnapIds.length > 0
        ? await tx.aiLeadFeatureSnapshot.deleteMany({
            where: { ...scopeFilter, id: { in: dueSnapIds.map((r) => r.id) } },
          })
        : { count: 0 };

    const dueForecastIds = await tx.aiSalesForecast.findMany({
      where: { ...scopeFilter, expiresAt: { lte: now } },
      take: safeBatch,
      orderBy: { expiresAt: "asc" },
      select: { id: true },
    });

    const delForecast =
      dueForecastIds.length > 0
        ? await tx.aiSalesForecast.deleteMany({
            where: { ...scopeFilter, id: { in: dueForecastIds.map((r) => r.id) } },
          })
        : { count: 0 };

    return {
      expiredPredictions: delPred.count,
      expiredFeatureSnapshots: delSnap.count,
      expiredSalesForecasts: delForecast.count,
    };
  });
}
