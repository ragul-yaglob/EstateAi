import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockQueryRaw,
  mockWorkflowFindFirst,
  mockWorkflowCreate,
  mockWorkflowUpdate,
  mockWorkflowVersionFindFirst,
  mockWorkflowVersionCreate,
  mockWorkflowRunCreate,
  mockWorkflowRunFindFirst,
  mockStepLogCreate,
  mockApprovalCreate,
  mockApprovalFindFirst,
  mockToolCallUpdate,
  mockToolCallFindFirst,
  mockToolCallUpdateMany,
  mockToolCallCount,
  mockAgentRunFindFirst,
  mockAgentRunUpdateMany,
  mockLeadFindFirst,
  mockLeadActivityCreate,
  mockFollowUpCreate,
  mockSyncLeadFollowUpSummary,
  mockAssertAssigneeInCompany,
  mockRecordLeadActivityAndAudit,
  mockCreateUserNotification,
  mockAuditWrite,
  mockRoleNotifications,
} = vi.hoisted(() => ({
  mockQueryRaw: vi.fn(),
  mockWorkflowFindFirst: vi.fn(),
  mockWorkflowCreate: vi.fn(),
  mockWorkflowUpdate: vi.fn(),
  mockWorkflowVersionFindFirst: vi.fn(),
  mockWorkflowVersionCreate: vi.fn(),
  mockWorkflowRunCreate: vi.fn(),
  mockWorkflowRunFindFirst: vi.fn(),
  mockStepLogCreate: vi.fn(),
  mockApprovalCreate: vi.fn(),
  mockApprovalFindFirst: vi.fn(),
  mockToolCallUpdate: vi.fn(),
  mockToolCallFindFirst: vi.fn(),
  mockToolCallUpdateMany: vi.fn(),
  mockToolCallCount: vi.fn(),
  mockAgentRunFindFirst: vi.fn(),
  mockAgentRunUpdateMany: vi.fn(),
  mockLeadFindFirst: vi.fn(),
  mockLeadActivityCreate: vi.fn(),
  mockFollowUpCreate: vi.fn(),
  mockSyncLeadFollowUpSummary: vi.fn(),
  mockAssertAssigneeInCompany: vi.fn(),
  mockRecordLeadActivityAndAudit: vi.fn(),
  mockCreateUserNotification: vi.fn(),
  mockAuditWrite: vi.fn(),
  mockRoleNotifications: vi.fn(),
}));

vi.mock("@/server/services/audit.service", () => ({ writeAuditLog: mockAuditWrite }));
vi.mock("@/server/services/notification.service", () => ({
  createUserNotification: mockCreateUserNotification,
  createRoleNotifications: mockRoleNotifications,
}));
vi.mock("@/server/services/crm-helpers", () => ({
  assertAssigneeInCompany: mockAssertAssigneeInCompany,
  recordLeadActivityAndAudit: mockRecordLeadActivityAndAudit,
  syncLeadFollowUpSummary: mockSyncLeadFollowUpSummary,
}));

import {
  createAiToolWorkflowApproval,
  executeApprovedAiToolCall,
  markAiToolApprovalRejected,
} from "@/server/ai-agents/approval";

const companyId = "11111111-1111-4111-8111-111111111111";
const leadId = "22222222-2222-4222-8222-222222222222";
const toolCallId = "33333333-3333-4333-8333-333333333333";
const agentRunId = "44444444-4444-4444-8444-444444444444";
const approvalId = "55555555-5555-4555-8555-555555555555";

const tx = {
  $queryRaw: mockQueryRaw,
  workflow: { findFirst: mockWorkflowFindFirst, create: mockWorkflowCreate, update: mockWorkflowUpdate },
  workflowVersion: { findFirst: mockWorkflowVersionFindFirst, create: mockWorkflowVersionCreate },
  workflowRun: { create: mockWorkflowRunCreate, findFirst: mockWorkflowRunFindFirst },
  workflowStepLog: { create: mockStepLogCreate },
  workflowApproval: { create: mockApprovalCreate, findFirst: mockApprovalFindFirst },
  aiAgentToolCall: {
    update: mockToolCallUpdate,
    findFirst: mockToolCallFindFirst,
    updateMany: mockToolCallUpdateMany,
    count: mockToolCallCount,
  },
  aiAgentRun: { findFirst: mockAgentRunFindFirst, updateMany: mockAgentRunUpdateMany },
  lead: { findFirst: mockLeadFindFirst },
  leadActivity: { create: mockLeadActivityCreate },
  followUp: { create: mockFollowUpCreate },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockQueryRaw.mockResolvedValue([]);
  mockWorkflowFindFirst.mockResolvedValue(null);
  mockWorkflowCreate.mockResolvedValue({ id: "system-workflow-id", latestVersion: 0 });
  mockWorkflowUpdate.mockResolvedValue({});
  mockWorkflowVersionFindFirst.mockResolvedValue(null);
  mockWorkflowVersionCreate.mockResolvedValue({ id: "system-workflow-version-id" });
  mockWorkflowRunCreate.mockResolvedValue({ id: "approval-run-id" });
  mockWorkflowRunFindFirst.mockResolvedValue({ id: "approval-run-id" });
  mockStepLogCreate.mockResolvedValue({ id: "approval-step-id" });
  mockApprovalCreate.mockResolvedValue({ id: approvalId });
  mockApprovalFindFirst.mockResolvedValue({ runId: "approval-run-id", leadId });
  mockToolCallUpdate.mockResolvedValue({});
  mockToolCallFindFirst.mockResolvedValue(null);
  mockToolCallUpdateMany.mockResolvedValue({ count: 1 });
  mockToolCallCount.mockResolvedValue(0);
  mockAgentRunFindFirst.mockResolvedValue({ actorUserId: "66666666-6666-4666-8666-666666666666" });
  mockAgentRunUpdateMany.mockResolvedValue({ count: 1 });
  mockLeadFindFirst.mockResolvedValue({ id: leadId, assignedToUserId: null });
  mockLeadActivityCreate.mockResolvedValue({ id: "activity-id" });
  mockFollowUpCreate.mockResolvedValue({
    id: "follow-up-id",
    dueAt: new Date("2025-01-02T00:00:00.000Z"),
  });
  mockSyncLeadFollowUpSummary.mockResolvedValue(undefined);
  mockAssertAssigneeInCompany.mockResolvedValue({ id: "66666666-6666-4666-8666-666666666666", fullName: "Assignee" });
  mockRecordLeadActivityAndAudit.mockResolvedValue(undefined);
  mockCreateUserNotification.mockResolvedValue({});
  mockAuditWrite.mockResolvedValue({});
  mockRoleNotifications.mockResolvedValue(1);
});

describe("standalone AI tool Stage 7 approvals", () => {
  it("creates a tenant-scoped Stage 7 approval envelope and links the queued tool call", async () => {
    const approval = await createAiToolWorkflowApproval(tx as never, {
      companyId,
      toolCallId,
      agentRunId,
      actorUserId: null,
      leadId,
      toolName: "record_crm_activity",
      argumentsJson: {
        lead_id: leadId,
        activity_type: "AI_QUALIFIED",
        summary: "Qualification proposal",
      },
    });

    expect(approval.id).toBe(approvalId);
    expect(mockWorkflowFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId, name: "EstateAI System: AI Tool Approvals", isTemplate: true } })
    );
    expect(mockWorkflowRunCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          status: "WAITING_APPROVAL",
          idempotencyKey: `ai-tool-approval:${toolCallId}`,
        }),
      })
    );
    expect(mockApprovalCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          runId: "approval-run-id",
          stepLogId: "approval-step-id",
          actionType: "AI_TOOL_ACTION",
          leadId,
          draftedPayloadJson: expect.objectContaining({ isAiGenerated: true, toolCallId }),
        }),
      })
    );
    expect(mockToolCallUpdate).toHaveBeenCalledWith({
      where: { id: toolCallId },
      data: { workflowApprovalId: approvalId },
    });
    expect(mockRoleNotifications).toHaveBeenCalledTimes(1);
  });

  it("executes a queued CRM activity only through an approved Stage 7 action", async () => {
    mockQueryRaw.mockResolvedValueOnce([{ id: toolCallId }]);
    mockToolCallFindFirst.mockResolvedValueOnce({
      id: toolCallId,
      agentRunId,
      toolName: "record_crm_activity",
      argumentsJson: {
        lead_id: leadId,
        activity_type: "AI_QUALIFIED",
        summary: "Approved qualification update",
      },
    });

    const result = await executeApprovedAiToolCall(tx as never, {
      companyId,
      workflowApprovalId: approvalId,
      leadId,
      approvedByUserId: "77777777-7777-4777-8777-777777777777",
    });

    expect(result).toEqual({ toolCallId, toolName: "record_crm_activity" });
    expect(mockLeadActivityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          leadId,
          summary: "Approved qualification update",
        }),
      })
    );
    expect(mockToolCallUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: toolCallId, outcome: "QUEUED_APPROVAL" }),
        data: expect.objectContaining({ outcome: "EXECUTED" }),
      })
    );
    expect(mockAgentRunUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: agentRunId, status: "WAITING_APPROVAL" }),
        data: { status: "COMPLETED" },
      })
    );
  });

  it("creates approved AI follow-ups through the full CRM lifecycle", async () => {
    const assignedToUserId = "66666666-6666-4666-8666-666666666666";
    const approvedByUserId = "77777777-7777-4777-8777-777777777777";
    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    mockQueryRaw.mockResolvedValueOnce([{ id: toolCallId }]);
    mockToolCallFindFirst.mockResolvedValueOnce({
      id: toolCallId,
      agentRunId,
      toolName: "create_follow_up_suggestion",
      argumentsJson: {
        lead_id: leadId,
        channel: "EMAIL",
        delay_hours: 24,
        priority: "HIGH",
        reason: "Confirm the requested property details",
        title: "Property details follow-up",
      },
    });
    mockLeadFindFirst.mockResolvedValueOnce({
      id: leadId,
      assignedToUserId,
      customerId: "88888888-8888-4888-8888-888888888888",
    });
    mockAgentRunFindFirst.mockResolvedValueOnce({ actorUserId: null });
    mockFollowUpCreate.mockResolvedValueOnce({ id: "follow-up-id", dueAt });

    await executeApprovedAiToolCall(tx as never, {
      companyId,
      workflowApprovalId: approvalId,
      leadId,
      approvedByUserId,
    });

    expect(mockAssertAssigneeInCompany).toHaveBeenCalledWith(tx, companyId, assignedToUserId);
    expect(mockFollowUpCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          leadId,
          customerId: "88888888-8888-4888-8888-888888888888",
          assignedToUserId,
          followUpType: "EMAIL",
          priority: "HIGH",
          status: "PENDING",
        }),
      })
    );
    expect(mockSyncLeadFollowUpSummary).toHaveBeenCalledWith(tx, leadId, companyId);
    expect(mockRecordLeadActivityAndAudit).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        companyId,
        leadId,
        customerId: "88888888-8888-4888-8888-888888888888",
        auditAction: "crm.follow_up_created",
        automationEventType: "follow_up.created",
      })
    );
    expect(mockCreateUserNotification).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        companyId,
        userId: assignedToUserId,
        type: "FOLLOW_UP",
        availableAt: dueAt,
      })
    );
    expect(mockToolCallUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ outcome: "EXECUTED" }),
      })
    );
  });

  it("refuses to execute when no matching approved Stage 7 record exists", async () => {
    mockApprovalFindFirst.mockResolvedValueOnce(null);

    await expect(
      executeApprovedAiToolCall(tx as never, {
        companyId,
        workflowApprovalId: approvalId,
        leadId,
        approvedByUserId: "77777777-7777-4777-8777-777777777777",
      })
    ).rejects.toMatchObject({ code: "AI_TOOL_APPROVAL_NOT_GRANTED", statusCode: 409 });
    expect(mockQueryRaw).not.toHaveBeenCalled();
    expect(mockLeadActivityCreate).not.toHaveBeenCalled();
  });

  it("rejects approval execution if the lead is no longer tenant-scoped and active", async () => {
    mockQueryRaw.mockResolvedValueOnce([{ id: toolCallId }]);
    mockToolCallFindFirst.mockResolvedValueOnce({
      id: toolCallId,
      agentRunId,
      toolName: "record_crm_activity",
      argumentsJson: {
        lead_id: leadId,
        activity_type: "AI_QUALIFIED",
        summary: "Should not be recorded",
      },
    });
    mockLeadFindFirst.mockResolvedValueOnce(null);

    await expect(
      executeApprovedAiToolCall(tx as never, {
        companyId,
        workflowApprovalId: approvalId,
        leadId,
        approvedByUserId: "77777777-7777-4777-8777-777777777777",
      })
    ).rejects.toMatchObject({ code: "AI_TOOL_APPROVAL_LEAD_UNAVAILABLE", statusCode: 409 });
    expect(mockLeadActivityCreate).not.toHaveBeenCalled();
    expect(mockToolCallUpdateMany).not.toHaveBeenCalled();
  });

  it("marks rejected or expired proposals as non-executable with audit history", async () => {
    await markAiToolApprovalRejected(tx as never, {
      companyId,
      workflowApprovalId: approvalId,
      actorUserId: null,
      notes: "Approval expired",
      status: "EXPIRED",
    });

    expect(mockToolCallUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId, workflowApprovalId: approvalId }),
        data: expect.objectContaining({
          outcome: "REJECTED",
          resultJson: expect.objectContaining({
            approvalStatus: "EXPIRED",
            executionPerformed: false,
          }),
        }),
      })
    );
    expect(mockAuditWrite).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai_agent.tool_approval_expired" }),
      tx
    );
  });
});
