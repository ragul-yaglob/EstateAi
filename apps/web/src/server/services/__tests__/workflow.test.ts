import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { WORKFLOW_PRESET_BLUEPRINTS } from "@/lib/workflow-constants";
import { AuthorizationError, type AuthContext } from "@/server/security/rbac";

const {
  mockWorkflowFindFirst,
  mockWorkflowFindMany,
  mockWorkflowCount,
  mockWorkflowCreate,
  mockWorkflowUpdate,
  mockVersionFindUnique,
  mockVersionCreate,
  mockRunFindFirst,
  mockRunFindUnique,
  mockRunCount,
  mockRunCreate,
  mockRunUpdate,
  mockRunUpdateMany,
  mockStepFindUnique,
  mockStepCreate,
  mockStepUpdate,
  mockApprovalFindFirst,
  mockApprovalCount,
  mockApprovalCreate,
  mockApprovalUpdate,
  mockDispatchFindFirst,
  mockDispatchFindUnique,
  mockDispatchFindMany,
  mockDispatchCount,
  mockDispatchCreate,
  mockDispatchUpdate,
  mockEventFindMany,
  mockEventCount,
  mockLeadFindFirst,
  mockLeadActivityCreate,
  mockFollowUpCreate,
  mockConvFindFirst,
  mockCommLogCreate,
  mockEmailSuppressionFindUnique,
  mockVoiceCallFindFirst,
  mockVoiceCallCount,
  mockVoiceCallCreate,
  mockVoiceOptOutFindFirst,
  mockGlobalVoiceDndFindFirst,
  mockPlatformVoiceFindUnique,
  mockCompanyFindUnique,
  mockVoiceAgentCfgFindUnique,
  mockIntegFindUnique,
  mockPropertyFindMany,
  mockWaTplFindFirst,
  mockEmailTplFindFirst,
  mockAuditCreate,
  mockTxQueryRaw,
} = vi.hoisted(() => ({
  mockWorkflowFindFirst: vi.fn(),
  mockWorkflowFindMany: vi.fn(),
  mockWorkflowCount: vi.fn(),
  mockWorkflowCreate: vi.fn(),
  mockWorkflowUpdate: vi.fn(),
  mockVersionFindUnique: vi.fn(),
  mockVersionCreate: vi.fn(),
  mockRunFindFirst: vi.fn(),
  mockRunFindUnique: vi.fn(),
  mockRunCount: vi.fn(),
  mockRunCreate: vi.fn(),
  mockRunUpdate: vi.fn(),
  mockRunUpdateMany: vi.fn(),
  mockStepFindUnique: vi.fn(),
  mockStepCreate: vi.fn(),
  mockStepUpdate: vi.fn(),
  mockApprovalFindFirst: vi.fn(),
  mockApprovalCount: vi.fn(),
  mockApprovalCreate: vi.fn(),
  mockApprovalUpdate: vi.fn(),
  mockDispatchFindFirst: vi.fn(),
  mockDispatchFindUnique: vi.fn(),
  mockDispatchFindMany: vi.fn(),
  mockDispatchCount: vi.fn(),
  mockDispatchCreate: vi.fn(),
  mockDispatchUpdate: vi.fn(),
  mockEventFindMany: vi.fn(),
  mockEventCount: vi.fn(),
  mockLeadFindFirst: vi.fn(),
  mockLeadActivityCreate: vi.fn(),
  mockFollowUpCreate: vi.fn(),
  mockConvFindFirst: vi.fn(),
  mockCommLogCreate: vi.fn(),
  mockEmailSuppressionFindUnique: vi.fn(),
  mockVoiceCallFindFirst: vi.fn(),
  mockVoiceCallCount: vi.fn(),
  mockVoiceCallCreate: vi.fn(),
  mockVoiceOptOutFindFirst: vi.fn(),
  mockGlobalVoiceDndFindFirst: vi.fn(),
  mockPlatformVoiceFindUnique: vi.fn(),
  mockCompanyFindUnique: vi.fn(),
  mockVoiceAgentCfgFindUnique: vi.fn(),
  mockIntegFindUnique: vi.fn(),
  mockPropertyFindMany: vi.fn(),
  mockWaTplFindFirst: vi.fn(),
  mockEmailTplFindFirst: vi.fn(),
  mockAuditCreate: vi.fn(),
  mockTxQueryRaw: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const mockTx = {
    $executeRaw: vi.fn(),
    $queryRaw: mockTxQueryRaw,
    workflow: {
      findFirst: mockWorkflowFindFirst,
      findMany: mockWorkflowFindMany,
      count: mockWorkflowCount,
      create: mockWorkflowCreate,
      update: mockWorkflowUpdate,
    },
    workflowVersion: {
      findUnique: mockVersionFindUnique,
      create: mockVersionCreate,
    },
    workflowRun: {
      findFirst: mockRunFindFirst,
      findUnique: mockRunFindUnique,
      count: mockRunCount,
      create: mockRunCreate,
      update: mockRunUpdate,
      updateMany: mockRunUpdateMany,
    },
    workflowStepLog: {
      findUnique: mockStepFindUnique,
      create: mockStepCreate,
      update: mockStepUpdate,
    },
    workflowApproval: {
      findFirst: mockApprovalFindFirst,
      count: mockApprovalCount,
      create: mockApprovalCreate,
      update: mockApprovalUpdate,
    },
    workflowActionDispatch: {
      findFirst: mockDispatchFindFirst,
      findUnique: mockDispatchFindUnique,
      findMany: mockDispatchFindMany,
      count: mockDispatchCount,
      create: mockDispatchCreate,
      update: mockDispatchUpdate,
    },
    automationEvent: {
      findMany: mockEventFindMany,
      count: mockEventCount,
    },
    lead: {
      findFirst: mockLeadFindFirst,
      update: vi.fn(),
    },
    leadActivity: {
      create: mockLeadActivityCreate,
    },
    followUp: {
      create: mockFollowUpCreate,
    },
    conversation: {
      findFirst: mockConvFindFirst,
    },
    communicationLog: {
      create: mockCommLogCreate,
    },
    whatsAppTemplate: {
      findFirst: mockWaTplFindFirst,
    },
    emailTemplate: {
      findFirst: mockEmailTplFindFirst,
    },
    emailSuppression: {
      findUnique: mockEmailSuppressionFindUnique,
    },
    voiceCallLog: {
      findFirst: mockVoiceCallFindFirst,
      count: mockVoiceCallCount,
      create: mockVoiceCallCreate,
    },
    voiceOptOut: {
      findFirst: mockVoiceOptOutFindFirst,
    },
    globalVoiceDnd: {
      findFirst: mockGlobalVoiceDndFindFirst,
    },
    platformVoiceControl: {
      findUnique: mockPlatformVoiceFindUnique,
    },
    company: {
      findUnique: mockCompanyFindUnique,
    },
    voiceAgentConfig: {
      findUnique: mockVoiceAgentCfgFindUnique,
    },
    integration: {
      findUnique: mockIntegFindUnique,
    },
    property: {
      findMany: mockPropertyFindMany,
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

import { validateWorkflowGraph } from "@/server/validation/workflow";
import { evaluateConditionNodeConfig } from "@/server/workflows/evaluator";
import {
  executeSideEffectWithIntentLedger,
  executeWorkflowDryRun,
  revalidateChannelCompliance,
} from "@/server/services/workflow-engine.service";
import {
  decideWorkflowApproval,
  expireOverdueWorkflowApprovals,
  getWorkflowOverviewMetrics,
  listWorkflowEventsAndDispatches,
  retryWorkflowRun,
  updateWorkflowDraft,
  updateWorkflowStatus,
} from "@/server/services/workflow.service";
import { prisma } from "@/server/db/prisma";

const managerCtx: AuthContext = {
  userId: "00000000-0000-0000-0000-000000000010",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha Estates",
  companySlug: "alpha",
  email: "manager@alpha.test",
  fullName: "Sales Manager",
  role: "SALES_MANAGER",
  sessionId: "sess-wf-1",
};

const salesRepCtx: AuthContext = {
  ...managerCtx,
  userId: "00000000-0000-0000-0000-000000000020",
  email: "rep@alpha.test",
  fullName: "Sales Rep",
  role: "SALES_REP",
};

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.VOICE_GLOBAL_EMERGENCY_DISABLE;
  mockPlatformVoiceFindUnique.mockResolvedValue({
    id: "default",
    outboundCallingDisabled: false,
    allVoiceCallingDisabled: false,
    reason: null,
    updatedAt: new Date(),
  });
  mockCompanyFindUnique.mockResolvedValue({
    id: managerCtx.companyId,
    name: "Alpha Estates",
    timezone: "Asia/Kolkata",
  });
  mockIntegFindUnique.mockResolvedValue(null);
  mockVoiceAgentCfgFindUnique.mockResolvedValue({
    dailyCallLimit: 50,
    outboundCooldownMinutes: 180,
    workingHoursJson: { enabled: false, startHour: 0, endHour: 24, weekdays: [0, 1, 2, 3, 4, 5, 6] },
    callingScheduleJson: { enabled: false, startHour: 0, endHour: 24, weekdays: [0, 1, 2, 3, 4, 5, 6] },
  });
  mockVoiceOptOutFindFirst.mockResolvedValue(null);
  mockGlobalVoiceDndFindFirst.mockResolvedValue(null);
  mockVoiceCallFindFirst.mockResolvedValue(null);
  mockVoiceCallCount.mockResolvedValue(0);
  mockEmailSuppressionFindUnique.mockResolvedValue(null);
  mockConvFindFirst.mockResolvedValue(null);
  mockPropertyFindMany.mockResolvedValue([]);
  mockWaTplFindFirst.mockResolvedValue(null);
  mockEmailTplFindFirst.mockResolvedValue(null);
  mockLeadFindFirst.mockResolvedValue(null);
  mockAuditCreate.mockResolvedValue({});
  mockLeadActivityCreate.mockResolvedValue({});
});

describe("Stage 7 Phase 2 — Validator & Evaluator", () => {
  it("validates preset blueprints cleanly and rejects cycles, orphan nodes, and invalid branch handles", () => {
    for (const preset of WORKFLOW_PRESET_BLUEPRINTS) {
      const res = validateWorkflowGraph(preset.nodes, preset.edges);
      expect(res.valid).toBe(true);
      expect(res.errors).toEqual([]);
    }

    const cycleRes = validateWorkflowGraph(
      [
        { id: "t1", type: "TRIGGER", label: "Trigger", position: { x: 0, y: 0 }, config: {} },
        { id: "a1", type: "CRM_ADD_NOTE", label: "Note 1", position: { x: 100, y: 0 }, config: {} },
        { id: "a2", type: "CRM_ADD_NOTE", label: "Note 2", position: { x: 200, y: 0 }, config: {} },
      ],
      [
        { id: "e1", source: "t1", target: "a1", sourceHandle: "default" },
        { id: "e2", source: "a1", target: "a2", sourceHandle: "default" },
        { id: "e3", source: "a2", target: "a1", sourceHandle: "default" },
      ]
    );
    expect(cycleRes.valid).toBe(false);
    expect(cycleRes.errors.join(" ")).toContain("cycle");

    const orphanRes = validateWorkflowGraph(
      [
        { id: "t1", type: "TRIGGER", label: "Trigger", position: { x: 0, y: 0 }, config: {} },
        { id: "c1", type: "CONDITION", label: "Check", position: { x: 100, y: 0 }, config: { rules: [{ field: "consent.voiceOptIn", operator: "is_true" }] } },
        { id: "o1", type: "CRM_ADD_NOTE", label: "Orphan", position: { x: 300, y: 0 }, config: {} },
      ],
      [{ id: "e1", source: "t1", target: "c1", sourceHandle: "default" }]
    );
    expect(orphanRes.valid).toBe(false);
    expect(orphanRes.errors.join(" ")).toContain("Orphan");
  });

  it("evaluates ALL/ANY rules deterministically across CRM, consent, and DB property count", () => {
    const res = evaluateConditionNodeConfig(
      {
        lead: {
          id: "l1",
          companyId: managerCtx.companyId!,
          fullName: "Priya",
          email: "priya@test.com",
          phone: "+919840011223",
          source: "WEBSITE",
          status: "NEW",
          priority: "HIGH",
          intent: "BUY",
          budgetMin: 8000000,
          budgetMax: 15000000,
          preferredLocation: "OMR, Chennai",
          preferredPropertyType: "VILLA",
          preferredBhk: 3,
          assignedToUserId: null,
          whatsappOptIn: true,
          emailOptIn: true,
          voiceOptIn: false,
        },
        engagement: { customerResponded: false, voiceAnswered: false, voiceQualified: false },
        matchingAvailableCount: 2,
      },
      {
        combinator: "ALL",
        rules: [
          { field: "lead.preferredLocation", operator: "contains", value: "omr" },
          { field: "property.matchingAvailableCount", operator: "gte", value: 1 },
          { field: "consent.voiceOptIn", operator: "is_false" },
        ],
      }
    );
    expect(res.passed).toBe(true);
    expect(res.details).toHaveLength(3);
  });
});

describe("Stage 7 Phase 2 — Two-Phase Intent Ledger & UNKNOWN_RECONCILE Safety", () => {
  it("persists DISPATCHING intent before provider execution and locks UNKNOWN_RECONCILE against blind resend", async () => {
    const events: string[] = [];
    mockDispatchFindUnique.mockResolvedValueOnce(null);
    mockDispatchCreate.mockImplementationOnce(async () => {
      events.push("db:dispatch_intent_persisted");
      return { id: "disp-1" };
    });
    mockDispatchUpdate.mockImplementationOnce(async () => {
      events.push("db:dispatch_unknown_marked");
      return { id: "disp-1", dispatchStatus: "UNKNOWN_RECONCILE" };
    });

    const first = await executeSideEffectWithIntentLedger({
      companyId: managerCtx.companyId!,
      runId: "run-1",
      stepLogId: "step-1",
      nodeId: "email_node",
      channel: "EMAIL",
      actionType: "EMAIL_DRAFT_OR_SEND",
      providerMode: "SIMULATED",
      providerIdempotencyKey: "key-1",
      requestPayload: { toEmail: "a@b.test" },
      invokeProvider: async () => {
        events.push("provider:invoked");
        throw new Error("Socket timeout after send");
      },
    });

    expect(events).toEqual([
      "db:dispatch_intent_persisted",
      "provider:invoked",
      "db:dispatch_unknown_marked",
    ]);
    expect(first.status).toBe("UNKNOWN_RECONCILE");

    // Subsequent retry MUST NOT invoke provider while UNKNOWN_RECONCILE exists
    let providerCalledAgain = false;
    mockDispatchFindUnique.mockResolvedValueOnce({
      id: "disp-1",
      dispatchStatus: "UNKNOWN_RECONCILE",
    });
    const second = await executeSideEffectWithIntentLedger({
      companyId: managerCtx.companyId!,
      runId: "run-1",
      stepLogId: "step-1",
      nodeId: "email_node",
      channel: "EMAIL",
      actionType: "EMAIL_DRAFT_OR_SEND",
      providerMode: "SIMULATED",
      providerIdempotencyKey: "key-1",
      requestPayload: { toEmail: "a@b.test" },
      invokeProvider: async () => {
        providerCalledAgain = true;
        return { ok: true };
      },
    });

    expect(providerCalledAgain).toBe(false);
    expect(second.status).toBe("UNKNOWN_RECONCILE");
    expect(second.replayed).toBe(true);
  });

  it("blocks retryWorkflowRun when dispatch requires reconciliation", async () => {
    mockRunFindFirst.mockResolvedValueOnce({
      id: "00000000-0000-0000-0000-000000000777",
      companyId: managerCtx.companyId,
      status: "NEEDS_RECONCILIATION",
      dispatches: [{ id: "disp-1" }],
    });

    await expect(
      retryWorkflowRun(managerCtx, "00000000-0000-0000-0000-000000000777")
    ).rejects.toMatchObject({
      code: "RECONCILIATION_REQUIRED",
      statusCode: 409,
    });
  });
});

describe("Stage 7 Phase 2 — Execution-Time Compliance & Independent Approval Expiration", () => {
  it("blocks post-approval email/voice execution when opt-out or suppression occurs before execution", async () => {
    mockLeadFindFirst.mockResolvedValueOnce({
      id: "lead-email-1",
      companyId: managerCtx.companyId,
      email: "optedout@buyer.test",
      emailOptIn: true,
      archivedAt: null,
    });
    mockEmailSuppressionFindUnique.mockResolvedValueOnce({
      id: "supp-1",
      reason: "UNSUBSCRIBED",
    });

    const emailComp = await revalidateChannelCompliance(prisma as never, {
      companyId: managerCtx.companyId!,
      leadId: "lead-email-1",
      channel: "EMAIL",
      nodeType: "EMAIL_DRAFT_OR_SEND",
      config: {},
    });
    expect(emailComp.allowed).toBe(false);
    expect(emailComp.code).toBe("EMAIL_SUPPRESSED");

    mockLeadFindFirst.mockResolvedValueOnce({
      id: "lead-voice-1",
      companyId: managerCtx.companyId,
      phone: "+919840011223",
      voiceOptIn: false,
      voiceConsentEvidence: null,
      archivedAt: null,
    });

    const voiceComp = await revalidateChannelCompliance(prisma as never, {
      companyId: managerCtx.companyId!,
      leadId: "lead-voice-1",
      channel: "VOICE",
      nodeType: "VOICE_START_OUTBOUND_CALL",
      config: {},
    });
    expect(voiceComp.allowed).toBe(false);
    expect(voiceComp.code).toBe("VOICE_CONSENT_REQUIRED");
  });

  it("rejects expired approvals (410 APPROVAL_EXPIRED) and expires overdue approvals independently without sending", async () => {
    mockApprovalFindFirst.mockResolvedValueOnce({
      id: "00000000-0000-0000-0000-000000000888",
      companyId: managerCtx.companyId,
      runId: "run-exp-1",
      status: "PENDING",
      expiresAt: new Date(Date.now() - 60_000),
    });
    mockTxQueryRaw.mockResolvedValueOnce([]); // overdue sweep mock

    await expect(
      decideWorkflowApproval(
        managerCtx,
        "00000000-0000-0000-0000-000000000888",
        "APPROVE",
        { notes: "Late attempt" }
      )
    ).rejects.toMatchObject({
      code: "APPROVAL_EXPIRED",
      statusCode: 410,
    });
    expect(mockCommLogCreate).not.toHaveBeenCalled();
    expect(mockVoiceCallCreate).not.toHaveBeenCalled();

    // Independent expiration sweep marks overdue row EXPIRED cleanly without invoking any providers
    mockTxQueryRaw.mockResolvedValueOnce([
      {
        id: "app-exp-1",
        company_id: managerCtx.companyId!,
        run_id: "run-exp-1",
        step_log_id: "step-exp-1",
        lead_id: "lead-1",
        action_type: "EMAIL_DRAFT_OR_SEND",
        expires_at: new Date(Date.now() - 120_000),
      },
    ]);
    mockStepUpdate.mockResolvedValueOnce({});
    mockRunUpdateMany.mockResolvedValueOnce({ count: 1 });

    const swept = await expireOverdueWorkflowApprovals("test_independent_sweep");
    expect(swept.expiredCount).toBe(1);
    expect(mockCommLogCreate).not.toHaveBeenCalled();
    expect(mockVoiceCallCreate).not.toHaveBeenCalled();
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "workflow.approval_expired" }),
      })
    );
  });
});

describe("Stage 7 Phase 2 — Dry-Run Isolation, Immutable Version Pinning & RBAC", () => {
  it("runs dry-run workflow end-to-end with zero live provider or CRM mutations", async () => {
    const preset = WORKFLOW_PRESET_BLUEPRINTS[0];
    mockLeadFindFirst.mockResolvedValueOnce({
      id: "lead-dry-1",
      companyId: managerCtx.companyId,
      fullName: "Ananya DryRun",
      email: "ananya@test.com",
      phone: "+919840099887",
      source: "WEBSITE",
      status: "NEW",
      priority: "HIGH",
      intent: "BUY",
      budgetMin: null,
      budgetMax: 15000000,
      preferredLocation: "Adyar",
      preferredPropertyType: "APARTMENT",
      preferredBhk: 2,
      assignedToUserId: null,
      whatsappOptIn: true,
      emailOptIn: true,
      voiceOptIn: false,
      archivedAt: null,
    });
    // Subsequent compliance calls inside dry run read lead:
    mockLeadFindFirst.mockResolvedValue({
      id: "lead-dry-1",
      companyId: managerCtx.companyId,
      email: "ananya@test.com",
      phone: "+919840099887",
      whatsappOptIn: true,
      emailOptIn: true,
      voiceOptIn: false,
      voiceConsentEvidence: null,
      archivedAt: null,
    });
    mockPropertyFindMany.mockResolvedValueOnce([
      {
        id: "prop-avail-1",
        title: "Adyar Bay View",
        location: "Adyar, Chennai",
        propertyType: "APARTMENT",
        bhk: 2,
        price: 12000000,
        status: "AVAILABLE",
      },
    ]);

    const dry = await executeWorkflowDryRun({
      companyId: managerCtx.companyId!,
      actorUserId: managerCtx.userId,
      workflowId: "wf-1",
      workflowVersionId: "ver-1",
      triggerType: preset.triggerType,
      nodes: preset.nodes,
      edges: preset.edges,
      leadId: "lead-dry-1",
      simulatedSignals: { customerResponded: false },
      persistPreviewRun: false,
    });

    expect(dry.finalStatus).toBe("COMPLETED");
    // Wait node simulates timeout -> routes to Voice -> blocked cleanly because voiceOptIn=false -> routes to Email approval gate!
    expect(dry.traces.some((t) => t.nodeId === "voice_followup" && t.status === "SKIPPED_COMPLIANCE")).toBe(true);
    expect(dry.traces.some((t) => t.nodeId === "email_props" && t.status === "WOULD_REQUIRE_APPROVAL")).toBe(true);
    expect(mockCommLogCreate).not.toHaveBeenCalled();
    expect(mockVoiceCallCreate).not.toHaveBeenCalled();
    expect(mockFollowUpCreate).not.toHaveBeenCalled();
    expect(mockDispatchCreate).not.toHaveBeenCalled();
  });

  it("keeps published versions immutable on draft updates and enforces workflows:manage RBAC", async () => {
    mockWorkflowFindFirst.mockResolvedValueOnce({
      id: "wf-1",
      companyId: managerCtx.companyId,
      status: "ACTIVE",
      latestVersion: 1,
      activeVersionId: "ver-1",
    });
    mockWorkflowUpdate.mockResolvedValueOnce({
      id: "wf-1",
      name: "Updated Draft Name",
      latestVersion: 1,
      status: "ACTIVE",
    });

    await updateWorkflowDraft(managerCtx, "wf-1", { name: "Updated Draft Name" });
    expect(mockVersionCreate).not.toHaveBeenCalled();

    await expect(
      updateWorkflowStatus(salesRepCtx, "wf-1", "ACTIVE")
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("promotes mid-flight DISPATCHING crash to UNKNOWN_RECONCILE and replays SENT idempotently", async () => {
    // 1) Crashed mid-flight during DISPATCHING -> promoted to UNKNOWN_RECONCILE without invoking provider
    mockDispatchFindUnique.mockResolvedValueOnce({
      id: "disp-crash-1",
      dispatchStatus: "DISPATCHING",
    });
    mockDispatchUpdate.mockResolvedValueOnce({ id: "disp-crash-1", dispatchStatus: "UNKNOWN_RECONCILE" });
    let invoked = false;
    const crashRecovery = await executeSideEffectWithIntentLedger({
      companyId: managerCtx.companyId!,
      runId: "run-c1",
      stepLogId: "step-c1",
      nodeId: "wa_1",
      channel: "WHATSAPP",
      actionType: "WHATSAPP_SEND_TEMPLATE",
      providerMode: "SIMULATED",
      providerIdempotencyKey: "key-crash-1",
      requestPayload: {},
      invokeProvider: async () => {
        invoked = true;
        return { ok: true, providerId: undefined as string | undefined };
      },
    });
    expect(invoked).toBe(false);
    expect(crashRecovery.status).toBe("UNKNOWN_RECONCILE");

    // 2) Already SENT dispatch replays stored providerId without double-sending
    mockDispatchFindUnique.mockResolvedValueOnce({
      id: "disp-sent-1",
      dispatchStatus: "SENT",
      providerExternalId: "msgid.sim_12345",
      responsePayloadJson: { ok: true },
    });
    const sentReplay = await executeSideEffectWithIntentLedger({
      companyId: managerCtx.companyId!,
      runId: "run-c1",
      stepLogId: "step-c1",
      nodeId: "email_1",
      channel: "EMAIL",
      actionType: "EMAIL_SEND_TEMPLATE",
      providerMode: "SIMULATED",
      providerIdempotencyKey: "key-sent-1",
      requestPayload: {},
      invokeProvider: async () => {
        invoked = true;
        return { ok: true, providerId: undefined as string | undefined };
      },
    });
    expect(invoked).toBe(false);
    expect(sentReplay.status).toBe("SENT");
    expect(sentReplay.replayed).toBe(true);
    expect(sentReplay.result.providerId).toBe("msgid.sim_12345");
  });
});

describe("Stage 7 Phase 4 — Overview Metrics & Events/Dispatches Ledger", () => {
  it("aggregates tenant overview metrics and enforces workflows:manage RBAC", async () => {
    await expect(getWorkflowOverviewMetrics(salesRepCtx)).rejects.toThrowError(AuthorizationError);
    await expect(listWorkflowEventsAndDispatches(salesRepCtx, {})).rejects.toThrowError(
      AuthorizationError
    );

    mockWorkflowCount
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    mockRunCount
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(2);
    mockApprovalCount.mockResolvedValueOnce(2);
    mockDispatchCount.mockResolvedValueOnce(1);
    mockEventCount.mockResolvedValueOnce(1).mockResolvedValueOnce(4);

    const metrics = await getWorkflowOverviewMetrics(managerCtx);
    expect(metrics).toEqual({
      totalWorkflows: 5,
      activeWorkflows: 2,
      draftWorkflows: 2,
      pausedWorkflows: 1,
      runsRunning: 1,
      runsWaiting: 3,
      runsCompleted: 10,
      runsFailed: 2,
      pendingApprovals: 2,
      unknownReconcileCount: 1,
      deadLetterEvents: 1,
      pendingOutboxEvents: 4,
    });

    mockEventFindMany.mockResolvedValueOnce([{ id: "evt-1", eventType: "lead.created", status: "COMPLETED" }]);
    mockEventCount.mockResolvedValueOnce(1);
    mockDispatchFindMany.mockResolvedValueOnce([
      { id: "disp-u1", dispatchStatus: "UNKNOWN_RECONCILE" },
    ]);
    mockDispatchCount.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    mockEventCount.mockResolvedValueOnce(0);

    const ledger = await listWorkflowEventsAndDispatches(managerCtx, {});
    expect(ledger.events).toHaveLength(1);
    expect(ledger.dispatches).toHaveLength(1);
    expect(ledger.unknownReconcileCount).toBe(1);
  });
});
