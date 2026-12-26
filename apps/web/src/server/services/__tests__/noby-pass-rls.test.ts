import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthorizationError } from "@/server/security/rbac";
import { hashPassword } from "@/server/security/crypto";

const {
  mockExecuteRaw,
  mockUserFindUnique,
  mockUserUpdate,
  mockCompanyFindUnique,
  mockSessionCreate,
  mockSessionFindUnique,
  mockSessionUpdateMany,
  mockPlatformVoiceFindUnique,
  mockPlatformVoiceUpsert,
  mockGlobalVoiceDndFindMany,
  mockEventCount,
  mockRunCount,
  mockApprovalCount,
  mockAiRunCount,
  mockPredictionCount,
  mockCommCount,
} = vi.hoisted(() => ({
  mockExecuteRaw: vi.fn().mockResolvedValue(1),
  mockUserFindUnique: vi.fn(),
  mockUserUpdate: vi.fn().mockResolvedValue({}),
  mockCompanyFindUnique: vi.fn(),
  mockSessionCreate: vi.fn().mockResolvedValue({
    id: "sess-1",
    expiresAt: new Date(Date.now() + 3600_000),
  }),
  mockSessionFindUnique: vi.fn(),
  mockSessionUpdateMany: vi.fn().mockResolvedValue({ count: 1 }),
  mockPlatformVoiceFindUnique: vi.fn().mockResolvedValue({
    id: "default",
    outboundCallingDisabled: false,
    allVoiceCallingDisabled: false,
    reason: null,
    updatedAt: new Date("2026-12-26T10:00:00Z"),
  }),
  mockPlatformVoiceUpsert: vi.fn().mockResolvedValue({
    id: "default",
    outboundCallingDisabled: true,
    allVoiceCallingDisabled: false,
    reason: "Emergency maintenance",
    updatedAt: new Date("2026-12-26T10:05:00Z"),
  }),
  mockGlobalVoiceDndFindMany: vi.fn().mockResolvedValue([]),
  mockEventCount: vi.fn().mockResolvedValue(0),
  mockRunCount: vi.fn().mockResolvedValue(0),
  mockApprovalCount: vi.fn().mockResolvedValue(0),
  mockAiRunCount: vi.fn().mockResolvedValue(0),
  mockPredictionCount: vi.fn().mockResolvedValue(0),
  mockCommCount: vi.fn().mockResolvedValue(0),
}));

vi.mock("@/server/db/prisma", () => {
  const tx = {
    $executeRaw: mockExecuteRaw,
    user: {
      findUnique: mockUserFindUnique,
      update: mockUserUpdate,
    },
    company: {
      findUnique: mockCompanyFindUnique,
    },
    session: {
      create: mockSessionCreate,
      findUnique: mockSessionFindUnique,
      updateMany: mockSessionUpdateMany,
    },
    platformVoiceControl: {
      findUnique: mockPlatformVoiceFindUnique,
      upsert: mockPlatformVoiceUpsert,
    },
    globalVoiceDnd: {
      findMany: mockGlobalVoiceDndFindMany,
    },
    automationEvent: { count: mockEventCount },
    workflowRun: { count: mockRunCount },
    workflowApproval: { count: mockApprovalCount },
    aiAgentRun: { count: mockAiRunCount },
    aiLeadPrediction: { count: mockPredictionCount },
    communicationLog: { count: mockCommCount },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
  return {
    prisma: {
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
      $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    },
    applyTenantContext: vi.fn(async (t: typeof tx, companyId: string | null, isSuperAdmin: boolean) => {
      await t.$executeRaw`SELECT set_config('app.is_super_admin', ${isSuperAdmin ? "true" : "false"}, true)`;
      await t.$executeRaw`SELECT set_config('app.current_company_id', ${companyId ?? ""}, true)`;
    }),
    runInTenantTransaction: vi.fn(
      async (companyId: string | null, isSuperAdmin: boolean, fn: (t: typeof tx) => Promise<unknown>) => {
        await tx.$executeRaw`SELECT set_config('app.is_super_admin', ${isSuperAdmin ? "true" : "false"}, true)`;
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId ?? ""}, true)`;
        return fn(tx);
      }
    ),
  };
});

vi.mock("@/server/clients/ai-service", () => ({
  checkAiServiceHealth: vi.fn().mockResolvedValue({ reachable: true, status: "ok" }),
}));

vi.mock("@/server/services/audit.service", () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/server/workflows/worker-health", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/workflows/worker-health")>();
  return {
    ...actual,
    readRedisKey: vi.fn().mockResolvedValue({
      connected: true,
      value: JSON.stringify({ workerId: "w-1", timestamp: new Date().toISOString() }),
    }),
  };
});

import { loginWithPassword } from "@/server/services/auth.service";
import { resolveAuthContextFromToken } from "@/server/security/session";
import { getWorkflowWorkerHealth } from "@/server/workflows/worker-health";
import {
  getOperationalReliabilityOverview,
  runTenantReliabilityRecovery,
} from "@/server/services/system-reliability.service";
import {
  getPlatformVoiceControl,
  listGlobalVoiceDnds,
  updatePlatformVoiceControl,
} from "@/server/services/voice.service";
import { applyTenantContext, runInTenantTransaction } from "@/server/db/prisma";

describe("Phase 7 NOBYPASSRLS Compatibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("binds transaction-local GUCs for login and session validation", async () => {
    const passwordHash = await hashPassword("ValidPass!123");
    mockUserFindUnique.mockResolvedValue({
      id: "user-1",
      companyId: "00000000-0000-0000-0000-0000000000aa",
      email: "admin@alpha.test",
      fullName: "Alpha Admin",
      passwordHash,
      role: "COMPANY_ADMIN",
      status: "ACTIVE",
    });
    mockCompanyFindUnique.mockResolvedValue({
      id: "00000000-0000-0000-0000-0000000000aa",
      name: "Alpha",
      slug: "alpha",
      status: "ACTIVE",
    });

    const loginRes = await loginWithPassword({
      email: "admin@alpha.test",
      password: "ValidPass!123",
    });
    expect(loginRes.user.companyId).toBe("00000000-0000-0000-0000-0000000000aa");
    expect(applyTenantContext).toHaveBeenCalledWith(
      expect.anything(),
      "00000000-0000-0000-0000-0000000000aa",
      false
    );

    mockSessionFindUnique.mockResolvedValue({
      id: "sess-1",
      userId: "user-1",
      companyId: "00000000-0000-0000-0000-0000000000aa",
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: null,
    });
    mockUserFindUnique.mockResolvedValue({
      id: "user-1",
      companyId: "00000000-0000-0000-0000-0000000000aa",
      email: "admin@alpha.test",
      fullName: "Alpha Admin",
      role: "COMPANY_ADMIN",
      status: "ACTIVE",
      company: {
        id: "00000000-0000-0000-0000-0000000000aa",
        name: "Alpha",
        slug: "alpha",
        status: "ACTIVE",
      },
    });

    const ctx = await resolveAuthContextFromToken("raw-token-123");
    expect(ctx?.userId).toBe("user-1");
    expect(ctx?.role).toBe("COMPANY_ADMIN");
  });

  it("uses runInTenantTransaction with isSuperAdmin=true for SUPER_ADMIN platform-wide queries and blocks cross-tenant access", async () => {
    const superAdminCtx = {
      userId: "sa-1",
      companyId: null,
      companyName: null,
      companySlug: null,
      email: "sa@estateai.test",
      fullName: "Super Admin",
      role: "SUPER_ADMIN" as const,
      sessionId: "sess-sa",
    };

    const wfHealth = await getWorkflowWorkerHealth(null, true);
    expect(["HEALTHY", "STALE", "OFFLINE"]).toContain(wfHealth.workerStatus);
    expect(runInTenantTransaction).toHaveBeenCalledWith(null, true, expect.any(Function));

    const overview = await getOperationalReliabilityOverview(superAdminCtx);
    expect(overview.scope).toBe("PLATFORM");

    const tenantAdminCtx = {
      ...superAdminCtx,
      companyId: "00000000-0000-0000-0000-0000000000aa",
      role: "COMPANY_ADMIN" as const,
    };
    await expect(
      runTenantReliabilityRecovery(tenantAdminCtx, {
        companyId: "00000000-0000-0000-0000-0000000000bb",
        action: "RUN_ALL_SAFE_RECOVERY",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("scopes global voice DND and emergency kill-switch reads/writes for NOBYPASSRLS", async () => {
    const control = await getPlatformVoiceControl();
    expect(control.outboundCallingDisabled).toBe(false);
    expect(mockExecuteRaw).toHaveBeenCalled();

    const superAdminCtx = {
      userId: "sa-1",
      companyId: null,
      companyName: null,
      companySlug: null,
      email: "sa@estateai.test",
      fullName: "Super Admin",
      role: "SUPER_ADMIN" as const,
      sessionId: "sess-sa",
    };
    const updated = await updatePlatformVoiceControl(superAdminCtx, {
      outboundCallingDisabled: true,
      allVoiceCallingDisabled: false,
      reason: "Emergency maintenance",
    });
    expect(updated.outboundCallingDisabled).toBe(true);
    expect(runInTenantTransaction).toHaveBeenCalledWith(null, true, expect.any(Function));

    const tenantAdminCtx = {
      ...superAdminCtx,
      companyId: "00000000-0000-0000-0000-0000000000aa",
      role: "COMPANY_ADMIN" as const,
    };
    await expect(listGlobalVoiceDnds(tenantAdminCtx)).rejects.toBeInstanceOf(AuthorizationError);
  });
});
