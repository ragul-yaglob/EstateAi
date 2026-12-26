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
  mockStepUpdateMany,
  mockApprovalFindFirst,
  mockApprovalFindMany,
  mockApprovalCount,
  mockApprovalCreate,
  mockApprovalUpdate,
  mockApprovalUpdateMany,
  mockCampaignFindFirst,
  mockCampaignUpdate,
  mockCampaignUpdateMany,
  mockCampaignApprovalFindFirst,
  mockCampaignApprovalCreate,
  mockCampaignApprovalUpdate,
  mockCampaignApprovalUpdateMany,
  mockCampaignExecutionHistoryFindFirst,
  mockCampaignExecutionHistoryCreate,
  mockCampaignBatchExecute,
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
  mockAiToolCallFindFirst,
  mockAiToolCallUpdateMany,
  mockAiToolCallCount,
  mockAiAgentRunFindFirst,
  mockAiAgentRunUpdateMany,
  mockAiLeadScoreCreate,
  mockLeadPropertyInterestUpsert,
  mockConversationUpdateMany,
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
  mockUserFindMany,
  mockNotificationCreateMany,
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
  mockStepUpdateMany: vi.fn(),
  mockApprovalFindFirst: vi.fn(),
  mockApprovalFindMany: vi.fn(),
  mockApprovalCount: vi.fn(),
  mockApprovalCreate: vi.fn(),
  mockApprovalUpdate: vi.fn(),
  mockApprovalUpdateMany: vi.fn(),
  mockCampaignFindFirst: vi.fn(),
  mockCampaignUpdate: vi.fn(),
  mockCampaignUpdateMany: vi.fn(),
  mockCampaignApprovalFindFirst: vi.fn(),
  mockCampaignApprovalCreate: vi.fn(),
  mockCampaignApprovalUpdate: vi.fn(),
  mockCampaignApprovalUpdateMany: vi.fn(),
  mockCampaignExecutionHistoryFindFirst: vi.fn(),
  mockCampaignExecutionHistoryCreate: vi.fn(),
  mockCampaignBatchExecute: vi.fn(),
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
  mockAiToolCallFindFirst: vi.fn(),
  mockAiToolCallUpdateMany: vi.fn(),
  mockAiToolCallCount: vi.fn(),
  mockAiAgentRunFindFirst: vi.fn(),
  mockAiAgentRunUpdateMany: vi.fn(),
  mockAiLeadScoreCreate: vi.fn(),
  mockLeadPropertyInterestUpsert: vi.fn(),
  mockConversationUpdateMany: vi.fn(),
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
  mockUserFindMany: vi.fn(),
  mockNotificationCreateMany: vi.fn(),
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
      updateMany: mockStepUpdateMany,
    },
    workflowApproval: {
      findFirst: mockApprovalFindFirst,
      findMany: mockApprovalFindMany,
      count: mockApprovalCount,
      create: mockApprovalCreate,
      update: mockApprovalUpdate,
      updateMany: mockApprovalUpdateMany,
    },
    campaign: {
      findFirst: mockCampaignFindFirst,
      update: mockCampaignUpdate,
      updateMany: mockCampaignUpdateMany,
    },
    campaignApproval: {
      findFirst: mockCampaignApprovalFindFirst,
      create: mockCampaignApprovalCreate,
      update: mockCampaignApprovalUpdate,
      updateMany: mockCampaignApprovalUpdateMany,
    },
    campaignExecutionHistory: {
      findFirst: mockCampaignExecutionHistoryFindFirst,
      create: mockCampaignExecutionHistoryCreate,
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
    aiAgentToolCall: {
      findFirst: mockAiToolCallFindFirst,
      updateMany: mockAiToolCallUpdateMany,
      count: mockAiToolCallCount,
    },
    aiAgentRun: {
      findFirst: mockAiAgentRunFindFirst,
      updateMany: mockAiAgentRunUpdateMany,
    },
    aiLeadScore: {
      create: mockAiLeadScoreCreate,
    },
    leadPropertyInterest: {
      upsert: mockLeadPropertyInterestUpsert,
    },
    followUp: {
      create: mockFollowUpCreate,
    },
    conversation: {
      findFirst: mockConvFindFirst,
      updateMany: mockConversationUpdateMany,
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
    user: {
      findMany: mockUserFindMany,
    },
    notification: {
      createMany: mockNotificationCreateMany,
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

vi.mock("@/server/services/campaign.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/campaign.service")>();
  return {
    ...actual,
    executeCampaignBatchFromWorkflow: mockCampaignBatchExecute,
  };
});

import { validateWorkflowGraph } from "@/server/validation/workflow";
import { evaluateConditionNodeConfig } from "@/server/workflows/evaluator";
import {
  executeSideEffectWithIntentLedger,
  executeLiveWorkflowStep,
  executeWorkflowDryRun,
  revalidateChannelCompliance,
} from "@/server/services/workflow-engine.service";
import {
  executeSimulatedCampaignBatch,
  transitionCampaignStatus,
} from "@/server/services/campaign.service";
import {
  cancelWorkflowRun,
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
  mockUserFindMany.mockResolvedValue([]);
  mockNotificationCreateMany.mockResolvedValue({ count: 0 });
  mockLeadActivityCreate.mockResolvedValue({});
  mockAiToolCallFindFirst.mockResolvedValue(null);
  mockAiToolCallUpdateMany.mockResolvedValue({ count: 1 });
  mockAiToolCallCount.mockResolvedValue(0);
  mockAiAgentRunFindFirst.mockResolvedValue({ actorUserId: null });
  mockAiAgentRunUpdateMany.mockResolvedValue({ count: 1 });
  mockAiLeadScoreCreate.mockResolvedValue({ id: "ai-score-1" });
  mockLeadPropertyInterestUpsert.mockResolvedValue({ id: "lead-property-interest-1" });
  mockConversationUpdateMany.mockResolvedValue({ count: 0 });
  mockCampaignFindFirst.mockResolvedValue(null);
  mockCampaignUpdate.mockResolvedValue({});
  mockCampaignUpdateMany.mockResolvedValue({ count: 0 });
  mockCampaignApprovalFindFirst.mockResolvedValue(null);
  mockCampaignApprovalCreate.mockResolvedValue({ id: "campaign-approval-1" });
  mockApprovalFindMany.mockResolvedValue([]);
  mockCampaignApprovalUpdate.mockResolvedValue({});
  mockCampaignApprovalUpdateMany.mockResolvedValue({ count: 1 });
  mockCampaignExecutionHistoryFindFirst.mockResolvedValue(null);
  mockCampaignExecutionHistoryCreate.mockResolvedValue({});
  mockStepUpdateMany.mockResolvedValue({ count: 1 });
  mockCampaignBatchExecute.mockResolvedValue({
    batchSummary: { processed: 1, simulatedSent: 1, newlySuppressed: 0, remainingEligible: 0 },
  });
});

describe("Stage 7 Phase 2 — Validator & Evaluator", () => {
  it("rejects a workflow status node that bypasses customer conversion", () => {
    const result = validateWorkflowGraph(
      [
        { id: "trigger", type: "TRIGGER", label: "New lead", position: { x: 0, y: 0 }, config: {} },
        {
          id: "convert",
          type: "CRM_UPDATE_STATUS",
          label: "Convert lead",
          position: { x: 100, y: 0 },
          config: { status: "CONVERTED" },
        },
      ],
      [{ id: "edge", source: "trigger", target: "convert", sourceHandle: "default" }]
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("customer conversion flow");
  });

  it("blocks stored legacy workflow steps from converting a lead at execution time", async () => {
    mockStepFindUnique.mockResolvedValueOnce(null);
    mockRunFindUnique.mockResolvedValueOnce({
      id: "run-convert",
      companyId: managerCtx.companyId,
      leadId: "lead-1",
      lead: {
        id: "lead-1",
        companyId: managerCtx.companyId,
        fullName: "Buyer One",
        email: null,
        phone: null,
        source: "WEBSITE",
        status: "QUALIFIED",
        priority: "MEDIUM",
        intent: "BUY",
        budgetMin: null,
        budgetMax: null,
        preferredLocation: null,
        preferredPropertyType: null,
        preferredBhk: null,
        assignedToUserId: null,
        whatsappOptIn: false,
        emailOptIn: false,
        voiceOptIn: false,
      },
      triggerEvent: null,
    });

    await expect(
      executeLiveWorkflowStep({
        companyId: managerCtx.companyId!,
        runId: "run-convert",
        workflowVersionId: "version-1",
        node: {
          id: "convert",
          type: "CRM_UPDATE_STATUS",
          label: "Convert lead",
          position: { x: 0, y: 0 },
          config: { status: "CONVERTED" },
        },
        cycleIndex: 0,
      })
    ).rejects.toMatchObject({ code: "WORKFLOW_CONVERSION_REQUIRED", statusCode: 409 });
    expect(mockLeadActivityCreate).not.toHaveBeenCalled();
    expect(mockAuditCreate).not.toHaveBeenCalled();
  });

  it("rejects follow-up builder values outside the executable range", () => {
    const result = validateWorkflowGraph(
      [
        { id: "trigger", type: "TRIGGER", label: "New lead", position: { x: 0, y: 0 }, config: {} },
        {
          id: "followup",
          type: "CRM_CREATE_FOLLOW_UP",
          label: "Create follow-up",
          position: { x: 100, y: 0 },
          config: { dueHoursFromNow: 721, followUpType: "INVALID" },
        },
      ],
      [{ id: "edge", source: "trigger", target: "followup", sourceHandle: "default" }]
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toContain("due hours must be between 1 and 720");
    expect(result.errors.join(" ")).toContain("unsupported follow-up type");
  });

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

  it("rejects a workflow retry when another request claimed the run first", async () => {
    mockRunFindFirst.mockResolvedValueOnce({
      id: "run-race",
      companyId: managerCtx.companyId,
      status: "FAILED",
      currentNodeId: "node-1",
      dispatches: [],
    });
    mockRunUpdateMany.mockResolvedValueOnce({ count: 0 });

    await expect(retryWorkflowRun(managerCtx, "run-race")).rejects.toMatchObject({
      code: "WORKFLOW_RUN_RETRY_CONFLICT",
      statusCode: 409,
    });
    expect(mockAuditCreate).not.toHaveBeenCalled();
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

describe("Stage 7 / Stage 10 campaign workflow integration", () => {
  const campaignEventRun = {
    id: "run-campaign-1",
    companyId: managerCtx.companyId,
    workflowVersionId: "workflow-version-1",
    leadId: null,
    lead: null,
    triggerEvent: {
      aggregateType: "campaign",
      aggregateId: "campaign-1",
      eventType: "campaign.approval_requested",
      payloadJson: { requestedByUserId: managerCtx.userId },
    },
  };

  it("creates Stage 7 WorkflowApproval and preserves its campaign_approvals link", async () => {
    mockRunFindUnique.mockResolvedValue(campaignEventRun);
    mockStepFindUnique.mockResolvedValue(null);
    mockStepCreate.mockResolvedValue({ id: "campaign-step-1" });
    mockCampaignFindFirst.mockResolvedValue({ id: "campaign-1", status: "PENDING_APPROVAL" });
    mockCampaignApprovalFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    mockApprovalCreate.mockResolvedValue({ id: "workflow-approval-1" });

    const result = await executeLiveWorkflowStep({
      companyId: managerCtx.companyId!,
      runId: campaignEventRun.id,
      workflowVersionId: campaignEventRun.workflowVersionId,
      node: {
        id: "campaign-approval",
        type: "CAMPAIGN_APPROVAL",
        label: "Approve campaign",
        position: { x: 0, y: 0 },
        config: {},
      },
      cycleIndex: 0,
    });

    expect(result.outcome).toBe("WAIT_APPROVAL");
    expect(mockApprovalCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actionType: "CAMPAIGN_APPROVAL",
          runId: campaignEventRun.id,
          stepLogId: "campaign-step-1",
        }),
      })
    );
    expect(mockCampaignApprovalCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          campaignId: "campaign-1",
          workflowApprovalId: "workflow-approval-1",
          status: "PENDING",
        }),
      })
    );
  });

  it("advances the campaign only from an approved Stage 7 WorkflowApproval", async () => {
    mockRunFindUnique.mockResolvedValue(campaignEventRun);
    mockStepFindUnique.mockResolvedValue({
      id: "campaign-step-1",
      status: "WAITING_APPROVAL",
      outputJson: {},
    });
    mockApprovalFindFirst.mockResolvedValue({
      id: "workflow-approval-1",
      decidedByUserId: managerCtx.userId,
      decisionNotes: "Approved",
    });
    mockCampaignFindFirst.mockResolvedValue({
      id: "campaign-1",
      status: "PENDING_APPROVAL",
    });

    const result = await executeLiveWorkflowStep({
      companyId: managerCtx.companyId!,
      runId: campaignEventRun.id,
      workflowVersionId: campaignEventRun.workflowVersionId,
      node: {
        id: "campaign-approval",
        type: "CAMPAIGN_APPROVAL",
        label: "Approve campaign",
        position: { x: 0, y: 0 },
        config: {},
      },
      cycleIndex: 0,
      bypassApprovalGateOnce: true,
    });

    expect(result.outcome).toBe("ADVANCE");
    expect(mockCampaignApprovalUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workflowApprovalId: "workflow-approval-1" }),
        data: expect.objectContaining({ status: "APPROVED" }),
      })
    );
    expect(mockCampaignUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "APPROVED" }),
      })
    );
  });

  it("mirrors a Stage 7 rejection and returns the campaign to draft", async () => {
    mockApprovalFindFirst.mockResolvedValue({
      id: "workflow-approval-1",
      companyId: managerCtx.companyId,
      runId: campaignEventRun.id,
      stepLogId: null,
      status: "PENDING",
      expiresAt: new Date(Date.now() + 60_000),
    });
    mockCampaignApprovalFindFirst.mockResolvedValue({
      id: "campaign-approval-1",
      campaignId: "campaign-1",
    });
    mockCampaignUpdateMany.mockResolvedValue({ count: 1 });

    const result = await decideWorkflowApproval(
      managerCtx,
      "workflow-approval-1",
      "REJECT",
      { notes: "Needs revision" }
    );

    expect(result).toMatchObject({ status: "REJECTED", runStatus: "CANCELLED" });
    expect(mockCampaignApprovalUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "campaign-approval-1" },
        data: expect.objectContaining({ status: "REJECTED" }),
      })
    );
    expect(mockCampaignUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "PENDING_APPROVAL" }),
        data: expect.objectContaining({ status: "DRAFT" }),
      })
    );
  });

  it("uses the Stage 7 due-run timestamp to schedule campaign execution", async () => {
    const scheduledAt = new Date(Date.now() + 60_000);
    mockRunFindUnique.mockResolvedValue(campaignEventRun);
    mockStepFindUnique.mockResolvedValue(null);
    mockStepCreate.mockResolvedValue({ id: "schedule-step-1" });
    mockCampaignFindFirst.mockResolvedValue({ status: "APPROVED", scheduledAt });

    const result = await executeLiveWorkflowStep({
      companyId: managerCtx.companyId!,
      runId: campaignEventRun.id,
      workflowVersionId: campaignEventRun.workflowVersionId,
      node: {
        id: "campaign-schedule",
        type: "CAMPAIGN_SCHEDULE",
        label: "Schedule campaign",
        position: { x: 0, y: 0 },
        config: {},
      },
      cycleIndex: 0,
    });

    expect(result).toMatchObject({
      outcome: "WAIT",
      nextRunAt: scheduledAt,
      repeatCurrentNode: true,
    });
    expect(mockCampaignUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "SCHEDULED", scheduledAt }),
      })
    );
  });

  it("keeps a paused campaign workflow on its Stage 7 schedule node until resumed", async () => {
    mockRunFindUnique.mockResolvedValue(campaignEventRun);
    mockStepFindUnique.mockResolvedValue(null);
    mockStepCreate.mockResolvedValue({ id: "paused-schedule-step" });
    mockCampaignFindFirst.mockResolvedValue({ status: "PAUSED", scheduledAt: new Date() });

    const result = await executeLiveWorkflowStep({
      companyId: managerCtx.companyId!,
      runId: campaignEventRun.id,
      workflowVersionId: campaignEventRun.workflowVersionId,
      node: {
        id: "campaign-schedule",
        type: "CAMPAIGN_SCHEDULE",
        label: "Schedule campaign",
        position: { x: 0, y: 0 },
        config: {},
      },
      cycleIndex: 0,
    });

    expect(result).toMatchObject({ outcome: "WAIT", repeatCurrentNode: true });
    expect(result.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
    expect(mockCampaignUpdate).not.toHaveBeenCalled();
  });

  it("rejects approval when the linked workflow run is cancelled", async () => {
    mockApprovalFindFirst.mockResolvedValue({
      id: "workflow-approval-cancelled",
      companyId: managerCtx.companyId,
      runId: "run-cancelled",
      status: "PENDING",
      expiresAt: new Date(Date.now() + 60_000),
      stepLogId: null,
    });
    mockTxQueryRaw.mockResolvedValueOnce([{ id: "run-cancelled", status: "CANCELLED" }]);

    await expect(
      decideWorkflowApproval(
        managerCtx,
        "workflow-approval-cancelled",
        "APPROVE",
        { notes: "Too late" }
      )
    ).rejects.toMatchObject({
      code: "WORKFLOW_RUN_NOT_APPROVAL_ELIGIBLE",
      statusCode: 409,
    });
  });

  it("executes a standalone AI tool proposal only after its Stage 7 approval", async () => {
    const approvalId = "00000000-0000-0000-0000-000000000910";
    const runId = "00000000-0000-0000-0000-000000000911";
    const toolCallId = "00000000-0000-0000-0000-000000000912";
    const leadId = "00000000-0000-0000-0000-000000000913";
    mockApprovalFindFirst.mockResolvedValueOnce({
      id: approvalId,
      companyId: managerCtx.companyId,
      runId,
      stepLogId: "00000000-0000-0000-0000-000000000914",
      leadId,
      actionType: "AI_TOOL_ACTION",
      status: "PENDING",
      expiresAt: new Date(Date.now() + 60_000),
    }).mockResolvedValueOnce({ runId, leadId });
    mockRunFindFirst.mockResolvedValueOnce({ id: runId });
    mockTxQueryRaw
      .mockResolvedValueOnce([{ id: runId, status: "WAITING_APPROVAL" }])
      .mockResolvedValueOnce([{ id: approvalId }])
      .mockResolvedValueOnce([{ id: toolCallId }]);
    mockAiToolCallFindFirst.mockResolvedValueOnce({
      id: toolCallId,
      agentRunId: "00000000-0000-0000-0000-000000000915",
      toolName: "record_crm_activity",
      argumentsJson: {
        lead_id: leadId,
        activity_type: "AI_QUALIFIED",
        summary: "Approved AI qualification",
      },
    });
    mockAiAgentRunFindFirst.mockResolvedValueOnce({ actorUserId: salesRepCtx.userId });
    mockLeadFindFirst.mockResolvedValueOnce({ id: leadId, assignedToUserId: salesRepCtx.userId });
    mockLeadActivityCreate.mockResolvedValueOnce({ id: "approved-ai-activity" });

    const result = await decideWorkflowApproval(managerCtx, approvalId, "APPROVE", {
      notes: "Reviewed",
    });

    expect(result).toEqual({ status: "APPROVED", runStatus: "COMPLETED" });
    expect(mockLeadActivityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: managerCtx.companyId,
          leadId,
          summary: "Approved AI qualification",
        }),
      })
    );
    expect(mockAiToolCallUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: toolCallId, outcome: "QUEUED_APPROVAL" }),
        data: expect.objectContaining({ outcome: "EXECUTED" }),
      })
    );
    expect(mockRunUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: runId },
        data: expect.objectContaining({ status: "COMPLETED" }),
      })
    );
    expect(mockCommLogCreate).not.toHaveBeenCalled();
    expect(mockVoiceCallCreate).not.toHaveBeenCalled();
  });

  it("prevents a concurrent duplicate approval from executing an AI proposal twice", async () => {
    const approvalId = "00000000-0000-0000-0000-000000000916";
    const runId = "00000000-0000-0000-0000-000000000917";
    mockApprovalFindFirst
      .mockResolvedValueOnce({
        id: approvalId,
        companyId: managerCtx.companyId,
        runId,
        actionType: "AI_TOOL_ACTION",
        status: "PENDING",
        expiresAt: new Date(Date.now() + 60_000),
      })
      .mockResolvedValueOnce({
        status: "APPROVED",
        expiresAt: new Date(Date.now() + 60_000),
      });
    mockTxQueryRaw
      .mockResolvedValueOnce([{ id: runId, status: "WAITING_APPROVAL" }])
      .mockResolvedValueOnce([]);

    await expect(
      decideWorkflowApproval(managerCtx, approvalId, "APPROVE", { notes: "Duplicate request" })
    ).rejects.toMatchObject({
      code: "APPROVAL_ALREADY_DECIDED",
      statusCode: 409,
    });

    expect(mockLeadActivityCreate).not.toHaveBeenCalled();
    expect(mockAiLeadScoreCreate).not.toHaveBeenCalled();
    expect(mockAiToolCallUpdateMany).not.toHaveBeenCalled();
    expect(mockRunUpdate).not.toHaveBeenCalled();
  });

  it("rejects a standalone AI proposal without executing its CRM write", async () => {
    const approvalId = "00000000-0000-0000-0000-000000000920";
    const runId = "00000000-0000-0000-0000-000000000921";
    mockApprovalFindFirst.mockResolvedValue({
      id: approvalId,
      companyId: managerCtx.companyId,
      runId,
      stepLogId: null,
      actionType: "AI_TOOL_ACTION",
      status: "PENDING",
      expiresAt: new Date(Date.now() + 60_000),
    });
    mockAiToolCallFindFirst.mockResolvedValueOnce({
      id: "00000000-0000-0000-0000-000000000922",
      agentRunId: "00000000-0000-0000-0000-000000000923",
    });
    mockTxQueryRaw
      .mockResolvedValueOnce([{ id: runId, status: "WAITING_APPROVAL" }])
      .mockResolvedValueOnce([{ id: approvalId }]);

    const result = await decideWorkflowApproval(managerCtx, approvalId, "REJECT", {
      notes: "Not approved",
    });

    expect(result).toMatchObject({ status: "REJECTED", runStatus: "CANCELLED" });
    expect(mockAiToolCallUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workflowApprovalId: approvalId }),
        data: expect.objectContaining({
          outcome: "REJECTED",
          resultJson: expect.objectContaining({ approvalStatus: "REJECTED" }),
        }),
      })
    );
    expect(mockLeadActivityCreate).not.toHaveBeenCalled();
    expect(mockAiLeadScoreCreate).not.toHaveBeenCalled();
    expect(mockAiAgentRunUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "00000000-0000-0000-0000-000000000923",
          status: "WAITING_APPROVAL",
        }),
        data: { status: "COMPLETED" },
      })
    );
  });

  it("expires standalone AI approvals and marks their queued writes non-executable", async () => {
    const approvalId = "00000000-0000-0000-0000-000000000930";
    const runId = "00000000-0000-0000-0000-000000000931";
    const toolCallId = "00000000-0000-0000-0000-000000000932";
    mockTxQueryRaw.mockResolvedValueOnce([
      {
        id: approvalId,
        company_id: managerCtx.companyId,
        run_id: runId,
        step_log_id: "00000000-0000-0000-0000-000000000933",
        lead_id: "00000000-0000-0000-0000-000000000934",
        action_type: "AI_TOOL_ACTION",
        expires_at: new Date(Date.now() - 60_000),
      },
    ]);
    mockAiToolCallFindFirst.mockResolvedValueOnce({
      id: toolCallId,
      agentRunId: "00000000-0000-0000-0000-000000000935",
    });

    const result = await expireOverdueWorkflowApprovals("test_ai_tool_expiration");

    expect(result).toMatchObject({ expiredCount: 1, approvalIds: [approvalId] });
    expect(mockAiToolCallUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workflowApprovalId: approvalId }),
        data: expect.objectContaining({
          outcome: "REJECTED",
          resultJson: expect.objectContaining({ approvalStatus: "EXPIRED" }),
        }),
      })
    );
    expect(mockAiAgentRunUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "WAITING_APPROVAL" }),
        data: { status: "COMPLETED" },
      })
    );
    expect(mockAiLeadScoreCreate).not.toHaveBeenCalled();
    expect(mockCommLogCreate).not.toHaveBeenCalled();
  });

  it("cancels a workflow run and rejects every linked pending approval", async () => {
    mockRunFindFirst.mockResolvedValue({
      id: "run-cancel",
      status: "PENDING",
      triggerEventId: "event-1",
    });
    mockApprovalFindMany.mockResolvedValue([
      { id: "approval-1", stepLogId: "step-1" },
      { id: "approval-2", stepLogId: null },
    ]);
    mockRunUpdate.mockResolvedValue({ id: "run-cancel", status: "CANCELLED" });
    mockApprovalUpdateMany.mockResolvedValue({ count: 2 });
    mockCampaignApprovalUpdateMany.mockResolvedValue({ count: 1 });

    const result = await cancelWorkflowRun(managerCtx, "run-cancel");

    expect(result.status).toBe("CANCELLED");
    expect(mockApprovalUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ runId: "run-cancel", status: "PENDING" }),
        data: expect.objectContaining({ status: "REJECTED" }),
      })
    );
    expect(mockCampaignApprovalUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workflowApprovalId: { in: ["approval-1", "approval-2"] },
          status: "PENDING",
        }),
      })
    );
  });

  it("blocks cancellation and retry of terminal workflow runs", async () => {
    mockRunFindFirst.mockResolvedValueOnce({
      id: "run-cancelled",
      status: "CANCELLED",
      triggerEventId: "event-1",
    });

    await expect(cancelWorkflowRun(managerCtx, "run-cancelled")).rejects.toMatchObject({
      code: "WORKFLOW_RUN_ALREADY_TERMINAL",
      statusCode: 409,
    });
    expect(mockRunUpdate).not.toHaveBeenCalled();

    mockRunFindFirst.mockResolvedValueOnce({
      id: "run-cancelled",
      status: "CANCELLED",
      dispatches: [],
    });

    await expect(retryWorkflowRun(managerCtx, "run-cancelled")).rejects.toMatchObject({
      code: "RUN_NOT_RETRYABLE",
      statusCode: 409,
    });
  });

  it("cancels linked Stage 7 runs and pending approvals when the campaign is cancelled", async () => {
    mockCampaignFindFirst.mockResolvedValue({
      id: "campaign-1",
      status: "SCHEDULED",
      approvals: [{ status: "APPROVED" }],
    });
    mockCampaignUpdate.mockResolvedValue({ id: "campaign-1", status: "CANCELLED" });

    await transitionCampaignStatus(managerCtx, "campaign-1", "CANCELLED");

    expect(mockRunUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: managerCtx.companyId }) })
    );
    expect(mockApprovalUpdate).not.toHaveBeenCalled();
    expect(mockCampaignApprovalUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ campaignId: "campaign-1", status: "PENDING" }),
        data: expect.objectContaining({ status: "REJECTED" }),
      })
    );
  });

  it("blocks direct campaign approval and scheduling outside Stage 7", async () => {
    mockCampaignFindFirst
      .mockResolvedValueOnce({ id: "campaign-1", status: "PENDING_APPROVAL", approvals: [] })
      .mockResolvedValueOnce({ id: "campaign-1", status: "APPROVED", approvals: [] });

    await expect(
      transitionCampaignStatus(managerCtx, "campaign-1", "APPROVED")
    ).rejects.toMatchObject({ code: "STAGE7_WORKFLOW_REQUIRED", statusCode: 409 });
    await expect(
      transitionCampaignStatus(managerCtx, "campaign-1", "SCHEDULED")
    ).rejects.toMatchObject({ code: "STAGE7_WORKFLOW_REQUIRED", statusCode: 409 });
    expect(mockCampaignUpdate).not.toHaveBeenCalled();
  });

  it("retries a failed Stage 7 execution node and skips successful replays", async () => {
    mockRunFindUnique.mockResolvedValue(campaignEventRun);
    mockStepFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "execute-step-1", status: "FAILED" })
      .mockResolvedValueOnce({
        id: "execute-step-1",
        status: "SUCCEEDED",
        outputJson: { nextHandle: "default" },
      });
    mockStepCreate.mockResolvedValue({ id: "execute-step-1" });
    mockCampaignBatchExecute.mockRejectedValueOnce(new Error("temporary database failure"));

    const step = {
      id: "execute-campaign",
      type: "CAMPAIGN_EXECUTE_SIMULATED" as const,
      label: "Execute campaign",
      position: { x: 0, y: 0 },
      config: { batchSize: 10 },
    };
    const params = {
      companyId: managerCtx.companyId!,
      runId: campaignEventRun.id,
      workflowVersionId: campaignEventRun.workflowVersionId,
      node: step,
      cycleIndex: 0,
    };

    await expect(executeLiveWorkflowStep(params)).rejects.toThrow(
      "temporary database failure"
    );
    expect((await executeLiveWorkflowStep(params)).outcome).toBe("ADVANCE");
    expect((await executeLiveWorkflowStep(params)).outcome).toBe("ADVANCE");
    expect(mockCampaignBatchExecute).toHaveBeenCalledTimes(2);
    expect(mockCampaignBatchExecute).toHaveBeenCalledWith({
      companyId: managerCtx.companyId,
      campaignId: "campaign-1",
      workflowRunId: campaignEventRun.id,
      batchSize: 10,
    });
  });

  it("rejects manual campaign execution outside Stage 7", async () => {
    await expect(
      executeSimulatedCampaignBatch(managerCtx, "campaign-1", { batchSize: 10 })
    ).rejects.toMatchObject({ code: "STAGE7_WORKFLOW_REQUIRED", statusCode: 409 });
  });
});
