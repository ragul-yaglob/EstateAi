import net from "node:net";
import { getServerEnv } from "@/lib/env";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";

export const WORKFLOW_WORKER_HEARTBEAT_KEY = "estateai:workflow_worker:heartbeat";

export interface WorkerHeartbeatPayload {
  workerId: string;
  timestamp: string;
  status: string;
  pid?: number;
  lastDispatch?: Record<string, unknown> | null;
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

function encodeRespCommand(args: string[]): string {
  let cmd = `*${args.length}\r\n`;
  for (const arg of args) {
    const byteLen = Buffer.byteLength(arg, "utf8");
    cmd += `$${byteLen}\r\n${arg}\r\n`;
  }
  return cmd;
}

/**
 * Lightweight zero-dependency RESP2 GET over TCP for checking Celery worker heartbeat in Redis.
 */
export async function readRedisKey(key: string, timeoutMs = 1500): Promise<{
  connected: boolean;
  value: string | null;
}> {
  const { host, port, password, db } = parseRedisUrl(getServerEnv().REDIS_URL);

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let buffer = "";
    let settled = false;

    const finish = (connected: boolean, value: string | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ connected, value });
    };

    const timer = setTimeout(() => finish(false, null), timeoutMs);

    socket.on("error", () => {
      clearTimeout(timer);
      finish(false, null);
    });

    socket.on("connect", () => {
      const cmds: string[] = [];
      if (password) cmds.push(encodeRespCommand(["AUTH", password]));
      if (db > 0) cmds.push(encodeRespCommand(["SELECT", String(db)]));
      cmds.push(encodeRespCommand(["GET", key]));
      cmds.push(encodeRespCommand(["QUIT"]));
      socket.write(cmds.join(""));
    });

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (!buffer.includes("+OK\r\n") && buffer.length > 0 && !password && db === 0) {
        // Check first reply directly
      }
      // Look for the GET response right before +OK\r\n from QUIT (or extract bulk string / nil)
      const lines = buffer.split("\r\n");
      const okPrefixCount = (password ? 1 : 0) + (db > 0 ? 1 : 0);
      let idx = 0;
      let skipped = 0;
      while (idx < lines.length && skipped < okPrefixCount) {
        if (lines[idx].startsWith("+")) skipped++;
        idx++;
      }
      if (idx < lines.length) {
        const marker = lines[idx];
        if (marker === "$-1") {
          clearTimeout(timer);
          finish(true, null);
        } else if (marker?.startsWith("$") && idx + 1 < lines.length) {
          const expectedLen = Number(marker.slice(1));
          const val = lines[idx + 1] ?? "";
          if (Buffer.byteLength(val, "utf8") >= expectedLen) {
            clearTimeout(timer);
            finish(true, val);
          }
        }
      }
    });
  });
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
  const queues = companyId
    ? await runInTenantTransaction(companyId, isSuperAdmin, async (tx) => {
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
          tx.automationEvent.count({ where: { companyId, status: "PENDING" } }),
          tx.automationEvent.count({
            where: { companyId, status: "PROCESSING", leaseExpiresAt: { lt: now } },
          }),
          tx.automationEvent.count({ where: { companyId, status: "FAILED" } }),
          tx.workflowRun.count({ where: { companyId, status: "WAITING", isDryRun: false } }),
          tx.workflowRun.count({
            where: { companyId, status: "WAITING", isDryRun: false, nextRunAt: { lte: now } },
          }),
          tx.workflowApproval.count({ where: { companyId, status: "PENDING" } }),
          tx.workflowApproval.count({
            where: { companyId, status: "PENDING", expiresAt: { lte: now } },
          }),
          tx.workflowRun.count({ where: { companyId, status: "NEEDS_RECONCILIATION" } }),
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
      })
    : {
        pendingEvents: await prisma.automationEvent.count({ where: { status: "PENDING" } }),
        abandonedEvents: await prisma.automationEvent.count({
          where: { status: "PROCESSING", leaseExpiresAt: { lt: now } },
        }),
        failedEvents: await prisma.automationEvent.count({ where: { status: "FAILED" } }),
        waitingRuns: await prisma.workflowRun.count({ where: { status: "WAITING", isDryRun: false } }),
        overdueWaitingRuns: await prisma.workflowRun.count({
          where: { status: "WAITING", isDryRun: false, nextRunAt: { lte: now } },
        }),
        pendingApprovals: await prisma.workflowApproval.count({ where: { status: "PENDING" } }),
        overdueApprovals: await prisma.workflowApproval.count({
          where: { status: "PENDING", expiresAt: { lte: now } },
        }),
        needsReconciliationRuns: await prisma.workflowRun.count({
          where: { status: "NEEDS_RECONCILIATION" },
        }),
      };

  return {
    redisConnected: redisRes.connected,
    workerStatus,
    heartbeat,
    queues,
  };
}
