import { Prisma } from "@prisma/client";
import { ServiceError } from "@/server/http/api-response";
import { writeAuditLog } from "@/server/services/audit.service";
import {
  createRoleNotifications,
  createUserNotification,
} from "@/server/services/notification.service";
import { redactPii, redactPiiObject } from "@/server/ai-agents/pii";
import { computeWorkflowGraphHash } from "@/server/validation/workflow";
import type { WorkflowEdgeInput, WorkflowNodeInput } from "@/server/validation/workflow";
import {
  assertAssigneeInCompany,
  recordLeadActivityAndAudit,
  syncLeadFollowUpSummary,
} from "@/server/services/crm-helpers";
import {
  createFollowUpSuggestionArgsSchema,
  escalateToHumanArgsSchema,
  linkPropertyInterestArgsSchema,
  persistLeadScoreArgsSchema,
  proposeSiteVisitArgsSchema,
  recordCrmActivityArgsSchema,
  sendChannelReplyDraftArgsSchema,
  updateLeadRequirementsArgsSchema,
} from "@/server/validation/ai-agents";

const SYSTEM_WORKFLOW_NAME = "EstateAI System: AI Tool Approvals";
const SYSTEM_NODE_ID = "ai-tool-approval";
const APPROVAL_TTL_HOURS = 48;

function isRecord(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertParsed<T>(
  parsed: { success: boolean; data?: T },
  operation: string
): T {
  if (!parsed.success || parsed.data === undefined) {
    throw new ServiceError(
      "AI_TOOL_APPROVAL_INVALID",
      `The approved ${operation} proposal is no longer valid.`,
      409
    );
  }
  return parsed.data;
}

export async function createAiToolWorkflowApproval(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    toolCallId: string;
    agentRunId: string;
    actorUserId: string | null;
    leadId: string | null;
    toolName: string;
    argumentsJson: Prisma.InputJsonValue;
  }
): Promise<{ id: string }> {
  await tx.$queryRaw`
    SELECT pg_advisory_xact_lock(hashtext(${input.companyId}), hashtext('estateai-ai-tool-approval'))
  `;

  const graphNodes: WorkflowNodeInput[] = [
    {
      id: SYSTEM_NODE_ID,
      type: "TRIGGER",
      label: "AI Tool Approval",
      position: { x: 0, y: 0 },
      config: { eventType: "manual.trigger" },
    },
  ];
  const graphEdges: WorkflowEdgeInput[] = [];
  const graphNodesJson: Prisma.InputJsonArray = graphNodes.map((node) => ({
    id: node.id,
    type: node.type,
    label: node.label,
    position: { x: node.position.x, y: node.position.y },
    config: { eventType: String(node.config.eventType ?? "manual.trigger") },
  }));

  let workflow = await tx.workflow.findFirst({
    where: { companyId: input.companyId, name: SYSTEM_WORKFLOW_NAME, isTemplate: true },
    select: { id: true, latestVersion: true },
  });
  if (!workflow) {
    workflow = await tx.workflow.create({
      data: {
        companyId: input.companyId,
        name: SYSTEM_WORKFLOW_NAME,
        description: "Internal Stage 7 approval context for standalone AI tool proposals.",
        status: "ARCHIVED",
        archivedAt: new Date(),
        isTemplate: true,
        draftTriggerType: "manual.trigger",
        draftTriggerConfigJson: { eventType: "manual.trigger" },
        draftNodesJson: graphNodesJson,
        draftEdgesJson: graphEdges,
        draftViewportJson: { x: 0, y: 0, zoom: 1 },
      },
      select: { id: true, latestVersion: true },
    });
  }

  let version = await tx.workflowVersion.findFirst({
    where: { companyId: input.companyId, workflowId: workflow.id, isPublished: true },
    orderBy: { version: "desc" },
    select: { id: true },
  });
  if (!version) {
    const graph = {
      triggerType: "manual.trigger",
      triggerConfig: { eventType: "manual.trigger" },
      nodes: graphNodes,
      edges: graphEdges,
    };
    version = await tx.workflowVersion.create({
      data: {
        companyId: input.companyId,
        workflowId: workflow.id,
        version: workflow.latestVersion + 1,
        isPublished: true,
        triggerType: graph.triggerType,
        triggerConfigJson: graph.triggerConfig,
        nodesJson: graphNodesJson,
        edgesJson: graph.edges,
        validationHash: computeWorkflowGraphHash(graph),
      },
      select: { id: true },
    });
    await tx.workflow.update({
      where: { id: workflow.id },
      data: { latestVersion: workflow.latestVersion + 1, activeVersionId: version.id },
    });
  }

  const expiresAt = new Date(Date.now() + APPROVAL_TTL_HOURS * 60 * 60 * 1000);
  const idempotencyKey = `ai-tool-approval:${input.toolCallId}`;
  const run = await tx.workflowRun.create({
    data: {
      companyId: input.companyId,
      workflowId: workflow.id,
      workflowVersionId: version.id,
      leadId: input.leadId,
      status: "WAITING_APPROVAL",
      isDryRun: false,
      currentNodeId: SYSTEM_NODE_ID,
      maxSteps: 1,
      maxRetries: 0,
      idempotencyKey,
      executionDeadlineAt: expiresAt,
      contextJson: {
        systemApprovalType: "AI_TOOL_ACTION",
        aiAgentRunId: input.agentRunId,
        aiAgentToolCallId: input.toolCallId,
      },
    },
    select: { id: true },
  });
  const step = await tx.workflowStepLog.create({
    data: {
      companyId: input.companyId,
      runId: run.id,
      nodeId: SYSTEM_NODE_ID,
      nodeType: "AI_TOOL_APPROVAL",
      nodeLabel: "AI Tool Approval",
      stepIdempotencyKey: idempotencyKey,
      status: "WAITING_APPROVAL",
      inputJson: {
        toolCallId: input.toolCallId,
        toolName: input.toolName,
      },
    },
    select: { id: true },
  });
  const approval = await tx.workflowApproval.create({
    data: {
      companyId: input.companyId,
      runId: run.id,
      stepLogId: step.id,
      workflowVersionId: version.id,
      nodeId: SYSTEM_NODE_ID,
      leadId: input.leadId,
      actionType: "AI_TOOL_ACTION",
      status: "PENDING",
      draftedPayloadJson: {
        isAiGenerated: true,
        toolCallId: input.toolCallId,
        toolName: input.toolName,
        arguments: redactPiiObject(input.argumentsJson),
        mode: "SIMULATED",
      },
      complianceSnapshotJson: {
        mode: "SIMULATED",
        externalDispatchExecuted: false,
      },
      expiresAt,
    },
    select: { id: true },
  });

  await tx.aiAgentToolCall.update({
    where: { id: input.toolCallId },
    data: { workflowApprovalId: approval.id },
  });
  await createRoleNotifications(tx, {
    companyId: input.companyId,
    roles: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER"],
    type: "WORKFLOW",
    title: "AI action approval required",
    body: `An AI proposal requires review: ${input.toolName}.`,
    href: "/console/ai-agents",
    dedupeKey: `workflow-approval:${approval.id}`,
  });
  await writeAuditLog(
    {
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      action: "ai_agent.tool_approval_requested",
      resourceType: "ai_agent_tool_call",
      resourceId: input.toolCallId,
      metadata: {
        approvalId: approval.id,
        runId: run.id,
        toolName: input.toolName,
      },
    },
    tx
  );

  return approval;
}

export async function executeApprovedAiToolCall(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    workflowApprovalId: string;
    leadId: string | null;
    approvedByUserId: string;
  }
): Promise<{ toolCallId: string; toolName: string }> {
  const approval = await tx.workflowApproval.findFirst({
    where: {
      id: input.workflowApprovalId,
      companyId: input.companyId,
      actionType: "AI_TOOL_ACTION",
      status: "APPROVED",
    },
    select: { runId: true, leadId: true },
  });
  if (!approval || approval.leadId !== input.leadId) {
    throw new ServiceError(
      "AI_TOOL_APPROVAL_NOT_GRANTED",
      "A matching Stage 7 approval is required before executing this AI proposal.",
      409
    );
  }
  const approvalRun = await tx.workflowRun.findFirst({
    where: { id: approval.runId, companyId: input.companyId, status: "RUNNING" },
    select: { id: true },
  });
  if (!approvalRun) {
    throw new ServiceError(
      "AI_TOOL_APPROVAL_RUN_NOT_ACTIVE",
      "The Stage 7 approval run is not active for execution.",
      409
    );
  }

  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id::text AS id
    FROM ai_agent_tool_calls
    WHERE workflow_approval_id = ${input.workflowApprovalId}::uuid
      AND company_id = ${input.companyId}::uuid
      AND outcome = 'QUEUED_APPROVAL'::"AiAgentToolOutcome"
    FOR UPDATE
  `;
  if (locked.length !== 1) {
    throw new ServiceError(
      "AI_TOOL_APPROVAL_NOT_PENDING",
      "The AI proposal is no longer pending approval.",
      409
    );
  }
  const toolCall = await tx.aiAgentToolCall.findFirst({
    where: {
      id: locked[0].id,
      companyId: input.companyId,
      workflowApprovalId: input.workflowApprovalId,
      outcome: "QUEUED_APPROVAL",
    },
    select: { id: true, agentRunId: true, toolName: true, argumentsJson: true },
  });
  if (!toolCall || !isRecord(toolCall.argumentsJson)) {
    throw new ServiceError("AI_TOOL_APPROVAL_NOT_FOUND", "Approved AI proposal is unavailable.", 404);
  }

  const args = toolCall.argumentsJson;
  const ensureLead = async (leadId: string) => {
    if (input.leadId !== leadId) {
      throw new ServiceError("AI_TOOL_APPROVAL_SCOPE_MISMATCH", "AI proposal lead scope changed.", 409);
    }
    const lead = await tx.lead.findFirst({
      where: { id: leadId, companyId: input.companyId, archivedAt: null },
      select: { id: true, assignedToUserId: true, customerId: true },
    });
    if (!lead) {
      throw new ServiceError("AI_TOOL_APPROVAL_LEAD_UNAVAILABLE", "The lead is no longer available.", 409);
    }
    return lead;
  };
  const run = await tx.aiAgentRun.findFirst({
    where: { id: toolCall.agentRunId, companyId: input.companyId },
    select: { actorUserId: true },
  });
  const result: Record<string, unknown> = {
    approved: true,
    externalDispatchExecuted: false,
  };

  if (toolCall.toolName === "update_lead_requirements") {
    const data = assertParsed(updateLeadRequirementsArgsSchema.safeParse(args), toolCall.toolName);
    await ensureLead(data.lead_id);
    const fields = Object.keys(data.updates);
    if (fields.length > 0) {
      await tx.lead.update({
        where: { id: data.lead_id },
        data: {
          ...(data.updates.budgetMin !== undefined ? { budgetMin: data.updates.budgetMin } : {}),
          ...(data.updates.budgetMax !== undefined ? { budgetMax: data.updates.budgetMax } : {}),
          ...(data.updates.preferredLocation !== undefined
            ? { preferredLocation: redactPii(data.updates.preferredLocation, 160) }
            : {}),
          ...(data.updates.preferredPropertyType !== undefined
            ? { preferredPropertyType: data.updates.preferredPropertyType }
            : {}),
          ...(data.updates.preferredBhk !== undefined ? { preferredBhk: data.updates.preferredBhk } : {}),
          ...(data.updates.intent !== undefined ? { intent: data.updates.intent } : {}),
          ...(data.updates.purchaseTimeline !== undefined
            ? { purchaseTimeline: redactPii(data.updates.purchaseTimeline, 80) }
            : {}),
          ...(data.updates.status !== undefined ? { status: data.updates.status } : {}),
        },
      });
      await tx.leadActivity.create({
        data: {
          companyId: input.companyId,
          leadId: data.lead_id,
          actorUserId: input.approvedByUserId,
          activityType: "AI_QUALIFIED",
          summary: `Approved AI update to lead qualification: ${fields.join(", ")}`.slice(0, 300),
          metadataJson: { updatedFields: fields },
        },
      });
    }
    result.updatedFields = fields;
  } else if (toolCall.toolName === "link_property_interest") {
    const data = assertParsed(linkPropertyInterestArgsSchema.safeParse(args), toolCall.toolName);
    await ensureLead(data.lead_id);
    const property = await tx.property.findFirst({
      where: { id: data.property_id, companyId: input.companyId, status: "AVAILABLE" },
      select: { id: true, title: true },
    });
    if (!property) {
      throw new ServiceError("AI_TOOL_APPROVAL_PROPERTY_UNAVAILABLE", "Property is no longer available.", 409);
    }
    await tx.leadPropertyInterest.upsert({
      where: { leadId_propertyId: { leadId: data.lead_id, propertyId: property.id } },
      create: {
        companyId: input.companyId,
        leadId: data.lead_id,
        propertyId: property.id,
        notes: data.notes ? redactPii(data.notes, 280) : "Approved AI property match.",
      },
      update: {},
    });
    await tx.leadActivity.create({
      data: {
        companyId: input.companyId,
        leadId: data.lead_id,
        actorUserId: input.approvedByUserId,
        activityType: "PROPERTY_INTEREST_LINKED",
        summary: `Approved AI property match: ${property.title}`.slice(0, 300),
        metadataJson: { propertyId: property.id },
      },
    });
    result.linkedPropertyId = property.id;
  } else if (toolCall.toolName === "create_follow_up_suggestion") {
    const data = assertParsed(createFollowUpSuggestionArgsSchema.safeParse(args), toolCall.toolName);
    const lead = await ensureLead(data.lead_id);
    const dueAt = new Date(Date.now() + data.delay_hours * 3_600_000);
    const assignedToUserId =
      lead.assignedToUserId ?? run?.actorUserId ?? input.approvedByUserId;
    await assertAssigneeInCompany(tx, input.companyId, assignedToUserId);
    const followUpType =
      data.channel === "WHATSAPP" || data.channel === "EMAIL" || data.channel === "CALL"
        ? data.channel
        : "OTHER";
    const title = redactPii(data.title ?? `AI Follow-up (${data.channel})`, 190);
    const followUp = await tx.followUp.create({
      data: {
        companyId: input.companyId,
        leadId: data.lead_id,
        customerId: lead.customerId,
        assignedToUserId,
        title,
        followUpType,
        priority: data.priority,
        dueAt,
        notes: redactPii(data.reason, 300),
        status: "PENDING",
      },
      select: { id: true, dueAt: true },
    });
    await syncLeadFollowUpSummary(tx, data.lead_id, input.companyId);
    await recordLeadActivityAndAudit(tx, {
      companyId: input.companyId,
      leadId: data.lead_id,
      customerId: lead.customerId,
      actorUserId: input.approvedByUserId,
      activityType: "FOLLOW_UP_CREATED",
      summary: `Scheduled ${followUpType} follow-up: ${title}`.slice(0, 300),
      auditAction: "crm.follow_up_created",
      automationEventType: "follow_up.created",
      automationIdempotencyKey: `fu:created:${followUp.id}`,
      metadata: {
        followUpId: followUp.id,
        dueAt: followUp.dueAt.toISOString(),
        type: followUpType,
      },
    });
    if (assignedToUserId !== input.approvedByUserId) {
      await createUserNotification(tx, {
        companyId: input.companyId,
        userId: assignedToUserId,
        type: "FOLLOW_UP",
        title: "Follow-up reminder",
        body: `"${title}" is due ${followUp.dueAt.toISOString()}.`,
        href: "/console/crm/follow-ups",
        dedupeKey: `follow-up:${followUp.id}:due`,
        availableAt: followUp.dueAt,
      });
    }
    result.followUpId = followUp.id;
    result.dueAt = followUp.dueAt.toISOString();
  } else if (toolCall.toolName === "escalate_to_human") {
    const data = assertParsed(escalateToHumanArgsSchema.safeParse(args), toolCall.toolName);
    await ensureLead(data.lead_id);
    const reason = redactPii(data.reason ?? "Human sales advisor handover requested.", 260);
    await tx.leadActivity.create({
      data: {
        companyId: input.companyId,
        leadId: data.lead_id,
        actorUserId: input.approvedByUserId,
        activityType: "HUMAN_HANDOVER",
        summary: `Approved AI escalation: ${reason}`.slice(0, 300),
        metadataJson: { handoverReason: reason },
      },
    });
    await tx.conversation.updateMany({
      where: { companyId: input.companyId, leadId: data.lead_id, status: { in: ["OPEN", "AI_HANDLING"] } },
      data: { status: "HUMAN_HANDOVER", handoverReason: reason },
    });
    result.escalated = true;
  } else if (toolCall.toolName === "persist_lead_score") {
    const data = assertParsed(persistLeadScoreArgsSchema.safeParse(args), toolCall.toolName);
    await ensureLead(data.lead_id);
    const score = await tx.aiLeadScore.create({
      data: {
        companyId: input.companyId,
        leadId: data.lead_id,
        scoringEngine: data.scoring_engine,
        totalScore: data.total_score,
        fitScore: data.fit_score,
        engagementScore: data.engagement_score,
        intentScore: data.intent_score,
        temperature: data.temperature,
        factorsJson: redactPiiObject(data.factors) as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    result.scoreId = score.id;
  } else if (toolCall.toolName === "record_crm_activity") {
    const data = assertParsed(recordCrmActivityArgsSchema.safeParse(args), toolCall.toolName);
    await ensureLead(data.lead_id);
    const activity = await tx.leadActivity.create({
      data: {
        companyId: input.companyId,
        leadId: data.lead_id,
        actorUserId: input.approvedByUserId,
        activityType: data.activity_type,
        summary: redactPii(data.summary, 300),
        metadataJson: redactPiiObject(data.metadata ?? {}) as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    result.activityId = activity.id;
  } else if (toolCall.toolName === "send_channel_reply_draft") {
    assertParsed(sendChannelReplyDraftArgsSchema.safeParse(args), toolCall.toolName);
    result.approvedDraftOnly = true;
  } else if (toolCall.toolName === "propose_site_visit") {
    const data = assertParsed(proposeSiteVisitArgsSchema.safeParse(args), toolCall.toolName);
    await ensureLead(data.lead_id);
    if (data.property_id) {
      const property = await tx.property.findFirst({
        where: { id: data.property_id, companyId: input.companyId, status: "AVAILABLE" },
        select: { id: true },
      });
      if (!property) {
        throw new ServiceError(
          "AI_TOOL_APPROVAL_PROPERTY_UNAVAILABLE",
          "The proposed site visit property is no longer available.",
          409
        );
      }
    }
    result.approvedSuggestionOnly = true;
  } else {
    throw new ServiceError("AI_TOOL_APPROVAL_UNSUPPORTED", "This AI proposal cannot be approved.", 409);
  }

  const updated = await tx.aiAgentToolCall.updateMany({
    where: {
      id: toolCall.id,
      companyId: input.companyId,
      workflowApprovalId: input.workflowApprovalId,
      outcome: "QUEUED_APPROVAL",
    },
    data: {
      outcome: "EXECUTED",
      resultJson: redactPiiObject(result) as Prisma.InputJsonValue,
    },
  });
  if (updated.count !== 1) {
    throw new ServiceError("AI_TOOL_APPROVAL_NOT_PENDING", "The AI proposal was already handled.", 409);
  }
  const pendingToolCalls = await tx.aiAgentToolCall.count({
    where: { companyId: input.companyId, agentRunId: toolCall.agentRunId, outcome: "QUEUED_APPROVAL" },
  });
  if (pendingToolCalls === 0) {
    await tx.aiAgentRun.updateMany({
      where: { id: toolCall.agentRunId, companyId: input.companyId, status: "WAITING_APPROVAL" },
      data: { status: "COMPLETED" },
    });
  }

  await writeAuditLog(
    {
      companyId: input.companyId,
      actorUserId: input.approvedByUserId,
      action: "ai_agent.tool_approval_executed",
      resourceType: "ai_agent_tool_call",
      resourceId: toolCall.id,
      metadata: { workflowApprovalId: input.workflowApprovalId, toolName: toolCall.toolName },
    },
    tx
  );
  return { toolCallId: toolCall.id, toolName: toolCall.toolName };
}

export async function markAiToolApprovalRejected(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    workflowApprovalId: string;
    actorUserId: string | null;
    notes: string | null;
    status: "REJECTED" | "EXPIRED";
  }
): Promise<void> {
  const queuedToolCall = await tx.aiAgentToolCall.findFirst({
    where: {
      companyId: input.companyId,
      workflowApprovalId: input.workflowApprovalId,
      outcome: "QUEUED_APPROVAL",
    },
    select: { id: true, agentRunId: true },
  });
  const result = await tx.aiAgentToolCall.updateMany({
    where: {
      companyId: input.companyId,
      workflowApprovalId: input.workflowApprovalId,
      outcome: "QUEUED_APPROVAL",
    },
    data: {
      outcome: "REJECTED",
      resultJson: {
        approvalStatus: input.status,
        executionPerformed: false,
        notes: input.notes,
      },
    },
  });
  if (result.count > 0 && queuedToolCall) {
    const pendingToolCalls = await tx.aiAgentToolCall.count({
      where: {
        companyId: input.companyId,
        agentRunId: queuedToolCall.agentRunId,
        outcome: "QUEUED_APPROVAL",
      },
    });
    if (pendingToolCalls === 0) {
      await tx.aiAgentRun.updateMany({
        where: {
          id: queuedToolCall.agentRunId,
          companyId: input.companyId,
          status: "WAITING_APPROVAL",
        },
        data: { status: "COMPLETED" },
      });
    }
  }
  if (result.count > 0) {
    await writeAuditLog(
      {
        companyId: input.companyId,
        actorUserId: input.actorUserId,
        action: input.status === "EXPIRED" ? "ai_agent.tool_approval_expired" : "ai_agent.tool_approval_rejected",
        resourceType: "workflow_approval",
        resourceId: input.workflowApprovalId,
        metadata: { status: input.status, notes: input.notes },
      },
      tx
    );
  }
}
