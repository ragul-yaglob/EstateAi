import { runInTenantTransaction } from "@/server/db/prisma";
import { readRedisKeyTls } from "@/server/security/redis-client";

export const WORKFLOW_WORKER_HEARTBEAT_KEY = "estateai:workflow_worker:heartbeat";

export interface WorkerHeartbeatPayload {
  workerId: string;
  timestamp: string;
  status: string;
  pid?: number;
  lastDispatch?: Record<string, unknown> | null;
}

/**
 * Lightweight zero-dependency RESP2 GET over TCP/TLS (`redis://` & `rediss://`)
 * for checking Celery worker heartbeat in Redis.
 */
export async function readRedisKey(key: string, timeoutMs = 1500): Promise<{
  connected: boolean;
  value: string | null;
}> {
  return readRedisKeyTls(key, timeoutMs);
}

export async function getWorkflowWorkerHealth(companyId: string | null, isSuperAdmin: boolean) {
  const redisRes = await readRedisKey(WORKFLOW_WORKER_HEARTBEAT_KEY);

  let heartbeat: WorkerHeartbeatPayload | null = null;
  if (redisRes.value) {
    try {
      heartbeat = JSON.parse(redisRes.value) as WorkerHeartbeatPayload;
    } catch {
      heartbeat = null;
    }
  }

  let workerStatus: "HEALTHY" | "STALE" | "OFFLINE" = "OFFLINE";
  if (heartbeat?.timestamp) {
    const ageMs = Date.now() - new Date(heartbeat.timestamp).getTime();
    workerStatus = ageMs <= 90_000 ? "HEALTHY" : "STALE";
  }

  const now = new Date();
  const queues = await runInTenantTransaction(companyId, isSuperAdmin, async (tx) => {
    const scopeWhere = companyId ? { companyId } : {};
    const [
      pendingEvents,
      abandonedEvents,
      failedEvents,
      waitingRuns,
      overdueWaitingRuns,
      pendingApprovals,
      overdueApprovals,
      needsReconciliationRuns,
    ] = await Promise.all([
      tx.automationEvent.count({ where: { ...scopeWhere, status: "PENDING" } }),
      tx.automationEvent.count({
        where: { ...scopeWhere, status: "PROCESSING", leaseExpiresAt: { lt: now } },
      }),
      tx.automationEvent.count({ where: { ...scopeWhere, status: "FAILED" } }),
      tx.workflowRun.count({ where: { ...scopeWhere, status: "WAITING", isDryRun: false } }),
      tx.workflowRun.count({
        where: { ...scopeWhere, status: "WAITING", isDryRun: false, nextRunAt: { lte: now } },
      }),
      tx.workflowApproval.count({ where: { ...scopeWhere, status: "PENDING" } }),
      tx.workflowApproval.count({
        where: { ...scopeWhere, status: "PENDING", expiresAt: { lte: now } },
      }),
      tx.workflowRun.count({ where: { ...scopeWhere, status: "NEEDS_RECONCILIATION" } }),
    ]);
    return {
      pendingEvents,
      abandonedEvents,
      failedEvents,
      waitingRuns,
      overdueWaitingRuns,
      pendingApprovals,
      overdueApprovals,
      needsReconciliationRuns,
    };
  });

  return {
    redisConnected: redisRes.connected,
    workerStatus,
    heartbeat,
    queues,
  };
}
