import { z } from "zod";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { checkAiServiceHealth } from "@/server/clients/ai-service";
import { writeAuditLog } from "@/server/services/audit.service";
import {
  getWorkflowWorkerHealth,
  readRedisKey,
  WorkerHeartbeatPayload,
} from "@/server/workflows/worker-health";

export const ML_HEARTBEAT_KEYS = {
  mlTrain: "estateai:ml_worker:heartbeat:ml_train",
  mlEmbed: "estateai:ml_worker:heartbeat:ml_embed",
  mlPredict: "estateai:ml_worker:heartbeat:ml_predict",
} as const;

export const reliabilityRecoverySchema = z.object({
  companyId: z.string().uuid().optional(),
  action: z.enum([
    "EXPIRE_OVERDUE_APPROVALS",
    "RECOVER_ABANDONED_EVENTS",
    "RECOVER_STALE_AI_RUNS",
    "RUN_ALL_SAFE_RECOVERY",
  ]),
});

export type ReliabilityRecoveryInput = z.infer<typeof reliabilityRecoverySchema>;

export type MlWorkerStatus = "HEALTHY" | "IDLE" | "STALE" | "OFFLINE";

function parseMlWorkerStatus(
  redisRead: { connected: boolean; value: string | null },
  runtimeAvailable: boolean
): {
  status: MlWorkerStatus;
  heartbeat: WorkerHeartbeatPayload | null;
} {
  if (!redisRead.connected) {
    return { status: "OFFLINE", heartbeat: null };
  }
  if (!redisRead.value) {
    return {
      status: runtimeAvailable ? "IDLE" : "OFFLINE",
      heartbeat: null,
    };
  }
  try {
    const parsed = JSON.parse(redisRead.value) as WorkerHeartbeatPayload & { status?: string };
    const reportedStatus = typeof parsed?.status === "string" ? parsed.status.toUpperCase() : null;
    if (reportedStatus && ["OFFLINE", "FAILED", "ERROR", "UNHEALTHY"].includes(reportedStatus)) {
      return { status: "OFFLINE", heartbeat: parsed };
    }
    if (!parsed?.timestamp) return { status: "OFFLINE", heartbeat: parsed };
    const ageMs = Date.now() - new Date(parsed.timestamp).getTime();
    return {
      status: ageMs <= 90_000 ? "HEALTHY" : "STALE",
      heartbeat: parsed,
    };
  } catch {
    return { status: "OFFLINE", heartbeat: null };
  }
}

export async function getOperationalReliabilityOverview(
  ctx: AuthContext,
  targetCompanyId?: string
) {
  if (ctx.role !== "SUPER_ADMIN") {
    requirePermission(ctx, "workflows:manage");
  }

  const companyId =
    ctx.role === "SUPER_ADMIN" && !targetCompanyId && !ctx.companyId
      ? null
      : assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  const dbStart = Date.now();
  let dbConnected = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbConnected = true;
  } catch {
    dbConnected = false;
  }
  const dbLatencyMs = Date.now() - dbStart;

  const aiStart = Date.now();
  const [aiHealth, workflowWorker, mlTrainRaw, mlEmbedRaw, mlPredictRaw] = await Promise.all([
    checkAiServiceHealth(),
    getWorkflowWorkerHealth(companyId, ctx.role === "SUPER_ADMIN"),
    readRedisKey(ML_HEARTBEAT_KEYS.mlTrain),
    readRedisKey(ML_HEARTBEAT_KEYS.mlEmbed),
    readRedisKey(ML_HEARTBEAT_KEYS.mlPredict),
  ]);
  const aiLatencyMs = Date.now() - aiStart;

  const mlRuntimeAvailable =
    workflowWorker.redisConnected &&
    aiHealth.reachable &&
    workflowWorker.workerStatus === "HEALTHY";

  const mlWorkers = {
    mlTrain: parseMlWorkerStatus(mlTrainRaw, mlRuntimeAvailable),
    mlEmbed: parseMlWorkerStatus(mlEmbedRaw, mlRuntimeAvailable),
    mlPredict: parseMlWorkerStatus(mlPredictRaw, mlRuntimeAvailable),
  };

  const now = new Date();
  const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const last7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const staleAiCutoff = new Date(now.getTime() - 15 * 60 * 1000);

  const runtimeMetrics = companyId
    ? await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
        const [
          failedAgentRuns24h,
          waitingApprovalAgentRuns,
          staleRunningAiRuns,
          mlFallbackCount7d,
          failedComms24h,
        ] = await Promise.all([
          tx.aiAgentRun.count({
            where: { companyId, status: "FAILED", createdAt: { gte: last24h } },
          }),
          tx.aiAgentRun.count({
            where: { companyId, status: "WAITING_APPROVAL" },
          }),
          tx.aiAgentRun.count({
            where: { companyId, status: "RUNNING", createdAt: { lt: staleAiCutoff } },
          }),
          tx.aiLeadPrediction.count({
            where: {
              companyId,
              scoringEngine: "DETERMINISTIC_V1",
              predictedAt: { gte: last7d },
            },
          }),
          tx.communicationLog.count({
            where: { companyId, status: "FAILED", createdAt: { gte: last24h } },
          }),
        ]);
        return {
          failedAgentRuns24h,
          waitingApprovalAgentRuns,
          staleRunningAiRuns,
          mlFallbackCount7d,
          failedComms24h,
        };
      })
    : {
        failedAgentRuns24h: await prisma.aiAgentRun.count({
          where: { status: "FAILED", createdAt: { gte: last24h } },
        }),
        waitingApprovalAgentRuns: await prisma.aiAgentRun.count({
          where: { status: "WAITING_APPROVAL" },
        }),
        staleRunningAiRuns: await prisma.aiAgentRun.count({
          where: { status: "RUNNING", createdAt: { lt: staleAiCutoff } },
        }),
        mlFallbackCount7d: await prisma.aiLeadPrediction.count({
          where: { scoringEngine: "DETERMINISTIC_V1", predictedAt: { gte: last7d } },
        }),
        failedComms24h: await prisma.communicationLog.count({
          where: { status: "FAILED", createdAt: { gte: last24h } },
        }),
      };

  const hasBacklogIssues =
    workflowWorker.queues.abandonedEvents > 0 ||
    workflowWorker.queues.needsReconciliationRuns > 0 ||
    workflowWorker.queues.overdueApprovals > 0 ||
    runtimeMetrics.staleRunningAiRuns > 0;

  const overallStatus: "HEALTHY" | "DEGRADED" | "CRITICAL" = !dbConnected
    ? "CRITICAL"
    : !aiHealth.reachable ||
        !workflowWorker.redisConnected ||
        workflowWorker.workerStatus !== "HEALTHY" ||
        hasBacklogIssues
      ? "DEGRADED"
      : "HEALTHY";

  return {
    companyId,
    scope: (companyId ? "TENANT" : "PLATFORM") as "TENANT" | "PLATFORM",
    overallStatus,
    checkedAt: now.toISOString(),
    dependencies: {
      database: {
        connected: dbConnected,
        latencyMs: dbLatencyMs,
      },
      aiService: {
        ...aiHealth,
        latencyMs: aiLatencyMs,
      },
      redis: {
        connected: workflowWorker.redisConnected,
      },
    },
    workers: {
      workflow: {
        status: workflowWorker.workerStatus,
        heartbeat: workflowWorker.heartbeat,
      },
      ...mlWorkers,
    },
    queues: workflowWorker.queues,
    runtimeMetrics,
  };
}

export async function runTenantReliabilityRecovery(
  ctx: AuthContext,
  rawInput: ReliabilityRecoveryInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const input = reliabilityRecoverySchema.parse(rawInput);
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  const now = new Date();
  const staleAiCutoff = new Date(now.getTime() - 15 * 60 * 1000);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    let expiredApprovals = 0;
    let requeuedEvents = 0;
    let recoveredAiRuns = 0;

    if (
      input.action === "EXPIRE_OVERDUE_APPROVALS" ||
      input.action === "RUN_ALL_SAFE_RECOVERY"
    ) {
      const res = await tx.workflowApproval.updateMany({
        where: {
          companyId,
          status: "PENDING",
          expiresAt: { lte: now },
        },
        data: {
          status: "EXPIRED",
          decidedAt: now,
          decisionNotes: "Expired automatically via operational reliability recovery.",
        },
      });
      expiredApprovals = res.count;
    }

    if (
      input.action === "RECOVER_ABANDONED_EVENTS" ||
      input.action === "RUN_ALL_SAFE_RECOVERY"
    ) {
      const abandoned = await tx.automationEvent.findMany({
        where: {
          companyId,
          status: "PROCESSING",
          leaseExpiresAt: { lt: now },
        },
        take: 100,
        select: { id: true },
      });
      if (abandoned.length > 0) {
        const res = await tx.automationEvent.updateMany({
          where: {
            companyId,
            id: { in: abandoned.map((a) => a.id) },
            status: "PROCESSING",
          },
          data: {
            status: "PENDING",
            claimedBy: null,
            claimedAt: null,
            leaseExpiresAt: null,
          },
        });
        requeuedEvents = res.count;
      }
    }

    if (
      input.action === "RECOVER_STALE_AI_RUNS" ||
      input.action === "RUN_ALL_SAFE_RECOVERY"
    ) {
      const staleRuns = await tx.aiAgentRun.findMany({
        where: {
          companyId,
          status: "RUNNING",
          createdAt: { lt: staleAiCutoff },
        },
        take: 50,
        select: { id: true },
      });
      if (staleRuns.length > 0) {
        const res = await tx.aiAgentRun.updateMany({
          where: {
            companyId,
            id: { in: staleRuns.map((r) => r.id) },
            status: "RUNNING",
          },
          data: {
            status: "FAILED",
            errorMessage:
              "[LEASE_EXPIRED_RECOVERED] Recovered stale RUNNING agent run via operational reliability console.",
          },
        });
        recoveredAiRuns = res.count;
      }
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "reliability.recovery_executed",
        resourceType: "company",
        resourceId: companyId,
        ipAddress: ipAddress ?? null,
        metadata: {
          recoveryAction: input.action,
          expiredApprovals,
          requeuedEvents,
          recoveredAiRuns,
        },
      },
      tx
    );

    return {
      companyId,
      action: input.action,
      expiredApprovals,
      requeuedEvents,
      recoveredAiRuns,
      executedAt: now.toISOString(),
    };
  });
}
