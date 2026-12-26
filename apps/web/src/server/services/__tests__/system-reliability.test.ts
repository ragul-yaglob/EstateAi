import { describe, expect, it, vi } from "vitest";
import { AuthorizationError } from "@/server/security/rbac";
import {
  getOperationalReliabilityOverview,
  runTenantReliabilityRecovery,
} from "@/server/services/system-reliability.service";

const {
  mockQueryRaw,
  mockApprovalUpdateMany,
  mockEventFindMany,
  mockEventUpdateMany,
  mockAiRunFindMany,
  mockAiRunUpdateMany,
  mockWriteAuditLog,
} = vi.hoisted(() => ({
  mockQueryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
  mockApprovalUpdateMany: vi.fn().mockResolvedValue({ count: 2 }),
  mockEventFindMany: vi.fn().mockResolvedValue([{ id: "evt-1" }]),
  mockEventUpdateMany: vi.fn().mockResolvedValue({ count: 1 }),
  mockAiRunFindMany: vi.fn().mockResolvedValue([{ id: "run-1" }]),
  mockAiRunUpdateMany: vi.fn().mockResolvedValue({ count: 1 }),
  mockWriteAuditLog: vi.fn(),
}));

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    $queryRaw: mockQueryRaw,
    aiAgentRun: { count: vi.fn().mockResolvedValue(0) },
    aiLeadPrediction: { count: vi.fn().mockResolvedValue(0) },
    communicationLog: { count: vi.fn().mockResolvedValue(0) },
  },
  runInTenantTransaction: vi.fn(
    async (_companyId: string, _isSuperAdmin: boolean, fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        aiAgentRun: {
          count: vi.fn().mockResolvedValue(0),
          findMany: mockAiRunFindMany,
          updateMany: mockAiRunUpdateMany,
        },
        aiLeadPrediction: { count: vi.fn().mockResolvedValue(3) },
        communicationLog: { count: vi.fn().mockResolvedValue(0) },
        workflowApproval: { updateMany: mockApprovalUpdateMany },
        automationEvent: {
          findMany: mockEventFindMany,
          updateMany: mockEventUpdateMany,
        },
      })
  ),
}));

vi.mock("@/server/clients/ai-service", () => ({
  checkAiServiceHealth: vi.fn().mockResolvedValue({ reachable: true, status: "ok" }),
}));

vi.mock("@/server/workflows/worker-health", () => ({
  readRedisKey: vi.fn().mockResolvedValue({
    connected: true,
    value: JSON.stringify({ workerId: "w-1", timestamp: new Date().toISOString() }),
  }),
  getWorkflowWorkerHealth: vi.fn().mockResolvedValue({
    redisConnected: true,
    workerStatus: "HEALTHY",
    heartbeat: { workerId: "wf-1", timestamp: new Date().toISOString() },
    queues: {
      pendingEvents: 0,
      abandonedEvents: 0,
      failedEvents: 0,
      waitingRuns: 0,
      overdueWaitingRuns: 0,
      pendingApprovals: 0,
      overdueApprovals: 0,
      needsReconciliationRuns: 0,
    },
  }),
}));

vi.mock("@/server/services/audit.service", () => ({
  writeAuditLog: mockWriteAuditLog,
}));

const managerCtx = {
  userId: "mgr-1",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha",
  companySlug: "alpha",
  email: "mgr@alpha.test",
  fullName: "Manager",
  role: "SALES_MANAGER" as const,
  sessionId: "sess-1",
};

const repCtx = {
  ...managerCtx,
  userId: "rep-1",
  role: "SALES_REP" as const,
};

describe("Performance & Reliability — Operational Observability & Recovery", () => {
  it("denies SALES_REP access to reliability overview and recovery controls", async () => {
    await expect(getOperationalReliabilityOverview(repCtx)).rejects.toBeInstanceOf(
      AuthorizationError
    );
    await expect(
      runTenantReliabilityRecovery(repCtx, { action: "RUN_ALL_SAFE_RECOVERY" })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("blocks cross-tenant recovery requests", async () => {
    await expect(
      runTenantReliabilityRecovery(managerCtx, {
        companyId: "00000000-0000-0000-0000-0000000000bb",
        action: "EXPIRE_OVERDUE_APPROVALS",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("computes healthy overview when DB, AI, Redis, and workers are healthy", async () => {
    const overview = await getOperationalReliabilityOverview(managerCtx);
    expect(overview.overallStatus).toBe("HEALTHY");
    expect(overview.scope).toBe("TENANT");
    expect(overview.dependencies.database.connected).toBe(true);
    expect(overview.workers.workflow.status).toBe("HEALTHY");
    expect(overview.runtimeMetrics.mlFallbackCount7d).toBe(3);
  });

  it("runs idempotent tenant recovery and writes audit log", async () => {
    const res = await runTenantReliabilityRecovery(
      managerCtx,
      { action: "RUN_ALL_SAFE_RECOVERY" },
      "127.0.0.1"
    );

    expect(res).toMatchObject({
      companyId: managerCtx.companyId,
      action: "RUN_ALL_SAFE_RECOVERY",
      expiredApprovals: 2,
      requeuedEvents: 1,
      recoveredAiRuns: 1,
    });
    expect(mockWriteAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "reliability.recovery_executed",
        resourceType: "company",
        resourceId: managerCtx.companyId,
      }),
      expect.anything()
    );
  });

  it("reports ML workers as IDLE when Redis & runtime are healthy with no recent ML task heartbeat", async () => {
    const workerHealth = await import("@/server/workflows/worker-health");
    vi.mocked(workerHealth.readRedisKey).mockResolvedValue({ connected: true, value: null });
    const overview = await getOperationalReliabilityOverview(managerCtx);
    expect(overview.workers.mlTrain.status).toBe("IDLE");
    expect(overview.workers.mlEmbed.status).toBe("IDLE");
    expect(overview.workers.mlPredict.status).toBe("IDLE");
  });

  it("reports ML workers as OFFLINE when Redis is disconnected or heartbeat reports failure, and STALE when expired", async () => {
    const workerHealth = await import("@/server/workflows/worker-health");
    vi.mocked(workerHealth.readRedisKey)
      .mockResolvedValueOnce({ connected: false, value: null })
      .mockResolvedValueOnce({
        connected: true,
        value: JSON.stringify({ status: "FAILED", timestamp: new Date().toISOString() }),
      })
      .mockResolvedValueOnce({
        connected: true,
        value: JSON.stringify({
          status: "HEALTHY",
          timestamp: new Date(Date.now() - 180_000).toISOString(),
        }),
      });

    const overview = await getOperationalReliabilityOverview(managerCtx);
    expect(overview.workers.mlTrain.status).toBe("OFFLINE");
    expect(overview.workers.mlEmbed.status).toBe("OFFLINE");
    expect(overview.workers.mlPredict.status).toBe("STALE");
  });
});
