import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError, type AuthContext, hasPermission } from "@/server/security/rbac";

const {
  mockLeadFindFirst,
  mockAgentRunFindUnique,
  mockAgentRunFindFirst,
  mockAgentRunCreate,
  mockAgentRunUpdate,
  mockAgentRunDeleteMany,
  mockCheckpointFindMany,
  mockCheckpointDeleteMany,
  mockMemoryDeleteMany,
  mockAuditCreate,
} = vi.hoisted(() => ({
  mockLeadFindFirst: vi.fn(),
  mockAgentRunFindUnique: vi.fn(),
  mockAgentRunFindFirst: vi.fn(),
  mockAgentRunCreate: vi.fn(),
  mockAgentRunUpdate: vi.fn(),
  mockAgentRunDeleteMany: vi.fn(),
  mockCheckpointFindMany: vi.fn(),
  mockCheckpointDeleteMany: vi.fn(),
  mockMemoryDeleteMany: vi.fn(),
  mockAuditCreate: vi.fn(),
}));

vi.mock("@/server/db/prisma", async () => {
  const actual = await vi.importActual<typeof import("@/server/db/prisma")>("@/server/db/prisma");
  const mockTx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    lead: { findFirst: mockLeadFindFirst },
    aiAgentRun: {
      findUnique: mockAgentRunFindUnique,
      findFirst: mockAgentRunFindFirst,
      create: mockAgentRunCreate,
      update: mockAgentRunUpdate,
      deleteMany: mockAgentRunDeleteMany,
    },
    aiConversationCheckpoint: {
      findMany: mockCheckpointFindMany,
      deleteMany: mockCheckpointDeleteMany,
    },
    aiLeadMemory: {
      deleteMany: mockMemoryDeleteMany,
    },
    auditLog: {
      create: mockAuditCreate,
    },
  };
  const fakeClient = {
    ...mockTx,
    $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
  } as unknown as PrismaClient;

  return {
    ...actual,
    prisma: fakeClient,
    runInTenantTransaction: (
      companyId: string | null,
      isSuperAdmin: boolean,
      fn: (tx: unknown) => Promise<unknown>
    ) => actual.runInTenantTransaction(companyId, isSuperAdmin, fn as never, fakeClient),
  };
});

import { ServiceError } from "@/server/http/api-response";
import {
  assertCanAssistLead,
  assertCanManageAiAgents,
  assertCanQueryManagerInsights,
} from "@/server/ai-agents/security";
import {
  buildSanitizedAiAuditMetadata,
  redactPii,
  redactPiiObject,
} from "@/server/ai-agents/pii";
import {
  acquireOrReplayAgentRun,
  buildChannelAgentIdempotencyKey,
  buildWorkflowAgentIdempotencyKey,
  finalizeAgentRunWithLease,
  renewAgentRunLease,
  resolveInteractiveAgentIdempotencyKey,
} from "@/server/ai-agents/idempotency";
import {
  buildRedisCheckpointKey,
  handleLeadOptOutMemoryLifecycle,
  purgeExpiredAiRecords,
} from "@/server/ai-agents/memory-lifecycle";
import { prisma } from "@/server/db/prisma";

const baseCtx: Omit<AuthContext, "userId" | "role"> = {
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha Realty",
  companySlug: "alpha-realty",
  email: "user@alpha.test",
  fullName: "Test User",
  sessionId: "sess-s8-1",
};

const superCtx: AuthContext = { ...baseCtx, companyId: null, userId: "u-super", role: "SUPER_ADMIN" };
const ownerCtx: AuthContext = { ...baseCtx, userId: "u-owner", role: "COMPANY_OWNER" };
const adminCtx: AuthContext = { ...baseCtx, userId: "u-admin", role: "COMPANY_ADMIN" };
const managerCtx: AuthContext = { ...baseCtx, userId: "u-mgr", role: "SALES_MANAGER" };
const repCtx: AuthContext = { ...baseCtx, userId: "u-rep-1", role: "SALES_REP" };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Stage 8 Phase 1 — RBAC Permission Matrix & SALES_REP Scope", () => {
  it("enforces exact 5-role permission matrix for manage, insights, and assist", () => {
    expect(hasPermission("SUPER_ADMIN", "ai_agents:manage")).toBe(true);
    expect(hasPermission("SUPER_ADMIN", "ai_agents:insights")).toBe(true);
    expect(hasPermission("SUPER_ADMIN", "ai_agents:assist")).toBe(true);

    expect(hasPermission("COMPANY_OWNER", "ai_agents:manage")).toBe(true);
    expect(hasPermission("COMPANY_OWNER", "ai_agents:insights")).toBe(true);
    expect(hasPermission("COMPANY_OWNER", "ai_agents:assist")).toBe(true);

    expect(hasPermission("COMPANY_ADMIN", "ai_agents:manage")).toBe(true);
    expect(hasPermission("COMPANY_ADMIN", "ai_agents:insights")).toBe(true);
    expect(hasPermission("COMPANY_ADMIN", "ai_agents:assist")).toBe(true);

    expect(hasPermission("SALES_MANAGER", "ai_agents:manage")).toBe(false);
    expect(hasPermission("SALES_MANAGER", "ai_agents:insights")).toBe(true);
    expect(hasPermission("SALES_MANAGER", "ai_agents:assist")).toBe(true);

    expect(hasPermission("SALES_REP", "ai_agents:manage")).toBe(false);
    expect(hasPermission("SALES_REP", "ai_agents:insights")).toBe(false);
    expect(hasPermission("SALES_REP", "ai_agents:assist")).toBe(true);

    expect(() => assertCanManageAiAgents(managerCtx)).toThrowError(AuthorizationError);
    expect(() => assertCanManageAiAgents(repCtx)).toThrowError(AuthorizationError);
    expect(() => assertCanQueryManagerInsights(repCtx)).toThrowError(AuthorizationError);

    expect(assertCanManageAiAgents(adminCtx)).toBe(baseCtx.companyId);
    expect(assertCanManageAiAgents(superCtx, baseCtx.companyId)).toBe(baseCtx.companyId);
    expect(assertCanQueryManagerInsights(managerCtx)).toBe(baseCtx.companyId);
    expect(() => assertCanQueryManagerInsights(superCtx)).toThrowError(AuthorizationError);
    expect(assertCanQueryManagerInsights(superCtx, baseCtx.companyId)).toBe(baseCtx.companyId);
    expect(assertCanManageAiAgents(ownerCtx)).toBe(baseCtx.companyId);
  });

  it("enforces SALES_REP assigned-lead scoping server-side in assertCanAssistLead", async () => {
    mockLeadFindFirst.mockResolvedValueOnce(null);
    await expect(
      assertCanAssistLead(prisma, repCtx, undefined, "lead-unassigned")
    ).rejects.toThrowError(ServiceError);

    expect(mockLeadFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: baseCtx.companyId,
          id: "lead-unassigned",
          assignedToUserId: repCtx.userId,
        }),
      })
    );
  });
});

describe("Stage 8 Phase 1 — PII Redaction & Audit Hygiene", () => {
  it("redacts emails, phones, Aadhaar, PAN, cards, bank details, passwords, and tokens without corrupting INR prices", () => {
    const sample =
      "Email meera@client.in, phone +91 98400 12345 or 9840012345, Aadhaar 2345 6789 0123, PAN ABCDE1234F, card 4532 0151 1283 0366, IFSC SBIN0001234, budget 8500000, password=MySecret#9, Bearer eyJhbGciOiJIUzI1NiJ9.payload12345.sig67890";
    const scrubbed = redactPii(sample);

    expect(scrubbed).not.toContain("meera@client.in");
    expect(scrubbed).not.toContain("98400 12345");
    expect(scrubbed).not.toContain("9840012345");
    expect(scrubbed).not.toContain("2345 6789 0123");
    expect(scrubbed).not.toContain("ABCDE1234F");
    expect(scrubbed).not.toContain("4532 0151 1283 0366");
    expect(scrubbed).not.toContain("SBIN0001234");
    expect(scrubbed).not.toContain("MySecret#9");
    expect(scrubbed).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    // Property budget numeric value remains intact
    expect(scrubbed).toContain("budget 8500000");
    expect(scrubbed).toContain("[REDACTED_AADHAAR]");
    expect(scrubbed).toContain("[REDACTED_PAN]");
    expect(scrubbed).toContain("[REDACTED_CARD:****0366]");
  });

  it("deeply redacts sensitive object keys and enforces sanitized audit metadata", () => {
    const redacted = redactPiiObject({
      raw_prompt: "sensitive customer prompt",
      password: "Password!123",
      nested: { contact: "+919840099887", budget: 12000000 },
    }) as Record<string, unknown>;

    expect(redacted.raw_prompt).toBe("[REDACTED]");
    expect(redacted.password).toBe("[REDACTED]");
    expect((redacted.nested as Record<string, unknown>).contact).toBe("[REDACTED_PHONE]");
    expect((redacted.nested as Record<string, unknown>).budget).toBe(12000000);

    const auditMeta = buildSanitizedAiAuditMetadata({
      agentType: "CUSTOMER_CONVERSATION",
      agentRunId: "run-1",
      leadId: "lead-1",
      idempotencyKey: "ch:WHATSAPP:msg-1",
      outcome: "COMPLETED",
      toolCallCount: 2,
    });
    expect(Object.keys(auditMeta)).toEqual([
      "agentType",
      "agentRunId",
      "leadId",
      "idempotencyKey",
      "outcome",
      "toolCallCount",
    ]);
  });
});

describe("Stage 8 Phase 1 — Agent-Run Idempotency & Live Approval Revalidation", () => {
  it("builds deterministic keys across workflow, channel, and interactive callers", () => {
    expect(buildWorkflowAgentIdempotencyKey("wf-run-1", "step-1")).toBe("wf:wf-run-1:step-1");
    expect(buildChannelAgentIdempotencyKey("WHATSAPP", "wamid-999")).toBe("ch:WHATSAPP:wamid-999");
    expect(resolveInteractiveAgentIdempotencyKey("client-req-1234")).toBe("client-req-1234");
    expect(resolveInteractiveAgentIdempotencyKey("bad spaces!").startsWith("int:")).toBe(true);
  });

  it("replays WAITING_APPROVAL with LIVE approval status so expired/rejected approvals are never stale", async () => {
    // 1. Linked approval has expired past expiresAt even though DB status was still PENDING
    mockAgentRunFindUnique.mockResolvedValueOnce({
      id: "ar-1",
      companyId: baseCtx.companyId,
      idempotencyKey: "wf:run-1:step-1",
      agentType: "CUSTOMER_CONVERSATION",
      status: "WAITING_APPROVAL",
      outputJson: { draft: "Hello" },
      updatedAt: new Date(),
      toolCalls: [
        {
          toolName: "queue_email_reply",
          workflowApproval: {
            id: "wa-1",
            status: "PENDING",
            expiresAt: new Date(Date.now() - 60_000),
            decidedAt: null,
            decisionNotes: null,
          },
        },
      ],
    });

    const expiredReplay = await acquireOrReplayAgentRun(prisma, {
      companyId: baseCtx.companyId!,
      idempotencyKey: "wf:run-1:step-1",
      agentType: "CUSTOMER_CONVERSATION",
      inputSnapshot: { text: "hi" },
    });

    expect(expiredReplay.action).toBe("REPLAY");
    if (expiredReplay.action === "REPLAY") {
      expect(expiredReplay.run.effectiveStatus).toBe("EXPIRED");
      expect(expiredReplay.run.liveApprovals[0].status).toBe("EXPIRED");
    }

    // 2. Concurrent active RUNNING request returns 409 AGENT_RUN_IN_PROGRESS
    mockAgentRunFindUnique.mockResolvedValueOnce({
      id: "ar-2",
      companyId: baseCtx.companyId,
      idempotencyKey: "int:concurrent",
      agentType: "LEAD_SCORING",
      status: "RUNNING",
      updatedAt: new Date(),
      toolCalls: [],
    });
    await expect(
      acquireOrReplayAgentRun(prisma, {
        companyId: baseCtx.companyId!,
        idempotencyKey: "int:concurrent",
        agentType: "LEAD_SCORING",
        inputSnapshot: {},
      })
    ).rejects.toThrowError(/currently in progress/i);

    // 3. Lease renewal and ownership verification protect >30s runs against hijacking
    mockAgentRunFindFirst.mockResolvedValueOnce({
      id: "ar-3",
      status: "RUNNING",
      inputSnapshotJson: { _lease: { token: "lease-tok-1", expiresAtMs: Date.now() + 5000 } },
    });
    mockAgentRunUpdate.mockResolvedValueOnce({ id: "ar-3" });
    const renewed = await renewAgentRunLease(prisma, {
      companyId: baseCtx.companyId!,
      runId: "ar-3",
      leaseToken: "lease-tok-1",
      extendMs: 45_000,
    });
    expect(new Date(renewed.leaseExpiresAt).getTime()).toBeGreaterThan(Date.now() + 30_000);

    // Wrong lease token cannot finalize the run
    mockAgentRunFindFirst.mockResolvedValueOnce({
      id: "ar-3",
      status: "RUNNING",
      inputSnapshotJson: { _lease: { token: "lease-tok-1", expiresAtMs: Date.now() + 40_000 } },
    });
    await expect(
      finalizeAgentRunWithLease(prisma, {
        companyId: baseCtx.companyId!,
        runId: "ar-3",
        leaseToken: "wrong-lease-tok",
        status: "COMPLETED",
        executionMode: "DETERMINISTIC_FALLBACK",
        outputJson: {},
      })
    ).rejects.toThrowError(/lease ownership mismatch/i);
  });
});

describe("Stage 8 Phase 1 — Memory Lifecycle & Tenant Redis Cleanup", () => {
  it("purges Tier 1/Tier 2 on full opt-out and scopes Redis cleanup strictly per tenant", async () => {
    mockCheckpointFindMany.mockResolvedValueOnce([
      { id: "cp-1", channel: "WHATSAPP", threadId: "conv-1" },
      { id: "cp-2", channel: "EMAIL", threadId: "thread-2" },
    ]);
    mockCheckpointDeleteMany.mockResolvedValueOnce({ count: 2 });
    mockMemoryDeleteMany.mockResolvedValueOnce({ count: 4 });
    mockAuditCreate.mockResolvedValueOnce({ id: "aud-1" });

    const res = await handleLeadOptOutMemoryLifecycle(prisma, {
      companyId: baseCtx.companyId!,
      leadId: "lead-optout-1",
      actorUserId: ownerCtx.userId,
      fullOptOutOrErasure: true,
    });

    expect(res.deletedCheckpoints).toBe(2);
    expect(res.deletedMemories).toBe(4);
    expect(res.redisKeysToDelete).toEqual([
      buildRedisCheckpointKey(baseCtx.companyId!, "WHATSAPP", "conv-1"),
      buildRedisCheckpointKey(baseCtx.companyId!, "EMAIL", "thread-2"),
    ]);

    // Retention sweep calls redisCleaner grouped strictly by companyId
    mockCheckpointFindMany.mockResolvedValueOnce([
      { id: "cp-exp-1", companyId: "comp-1", channel: "WHATSAPP", threadId: "t-1" },
      { id: "cp-exp-2", companyId: "comp-2", channel: "EMAIL", threadId: "t-2" },
    ]);
    mockCheckpointDeleteMany.mockResolvedValueOnce({ count: 2 });
    mockMemoryDeleteMany.mockResolvedValueOnce({ count: 3 });
    mockAgentRunDeleteMany.mockResolvedValueOnce({ count: 5 });

    const cleaned: Array<{ companyId: string; keys: string[] }> = [];
    const purgeRes = await purgeExpiredAiRecords(100, async (companyId, keys) => {
      cleaned.push({ companyId, keys });
    });
    expect(purgeRes).toEqual({ expiredCheckpoints: 2, expiredMemories: 3, expiredRuns: 5 });
    expect(cleaned).toEqual([
      { companyId: "comp-1", keys: ["estateai:ai_ckpt:comp-1:WHATSAPP:t-1"] },
      { companyId: "comp-2", keys: ["estateai:ai_ckpt:comp-2:EMAIL:t-2"] },
    ]);
  });
});
