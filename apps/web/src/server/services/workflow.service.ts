import crypto from "node:crypto";
import { DispatchIntentStatus, EventStatus, Prisma, WorkflowStatus } from "@prisma/client";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import {
  AuthContext,
  assertSameTenant,
  requirePermission,
} from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { WORKFLOW_PRESET_BLUEPRINTS } from "@/lib/workflow-constants";
import {
  CreateWorkflowInput,
  UpdateWorkflowInput,
  WorkflowApprovalDecisionInput,
  WorkflowDryRunInput,
  WorkflowEdgeInput,
  WorkflowListQuery,
  WorkflowNodeInput,
  WorkflowReconcileInput,
  WorkflowRunsQuery,
  computeWorkflowGraphHash,
  validateWorkflowGraph,
} from "@/server/validation/workflow";
import {
  ProviderOverrides,
  advanceLockedWorkflowRun,
  claimAndProcessAutomationEvents,
  executeWorkflowDryRun,
  recoverAndAdvanceDueRuns,
  scanDueAndOverdueFollowUps,
} from "@/server/services/workflow-engine.service";
import { createWhatsAppProvider } from "@/server/whatsapp/provider";
import { createEmailProvider } from "@/server/email/provider";
import { createVoiceProvider } from "@/server/voice/provider";
import {
  executeApprovedAiToolCall,
  markAiToolApprovalRejected,
} from "@/server/ai-agents/approval";

export async function listWorkflows(ctx: AuthContext, query: WorkflowListQuery) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, query.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const where: Prisma.WorkflowWhereInput = {
      companyId,
      ...(query.status ? { status: query.status } : { archivedAt: null }),
      ...(query.triggerType ? { draftTriggerType: query.triggerType } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: "insensitive" } },
              { description: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      tx.workflow.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          createdByUser: { select: { id: true, fullName: true } },
          updatedByUser: { select: { id: true, fullName: true } },
          versions: {
            orderBy: { version: "desc" },
            take: 1,
            select: { id: true, version: true, publishedAt: true, validationHash: true },
          },
        },
      }),
      tx.workflow.count({ where }),
    ]);

    return { items, total, page: query.page, pageSize: query.pageSize };
  });
}

export async function getWorkflowDetail(
  ctx: AuthContext,
  workflowId: string,
  targetCompanyId?: string
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const workflow = await tx.workflow.findFirst({
      where: { id: workflowId, companyId },
      include: {
        versions: { orderBy: { version: "desc" }, take: 10 },
        runs: {
          orderBy: { createdAt: "desc" },
          take: 15,
          include: { lead: { select: { id: true, fullName: true, status: true } } },
        },
      },
    });
    if (!workflow) {
      throw new ServiceError("WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
    }
    return workflow;
  });
}

export async function createWorkflow(
  ctx: AuthContext,
  input: CreateWorkflowInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  const preset = input.presetKey
    ? WORKFLOW_PRESET_BLUEPRINTS.find((p) => p.key === input.presetKey)
    : undefined;

  if (input.presetKey && !preset) {
    throw new ServiceError("PRESET_NOT_FOUND", "Workflow preset not found.", 404);
  }

  const graph = input.graph ??
    (preset
      ? {
          triggerType: preset.triggerType,
          triggerConfig: {},
          nodes: preset.nodes,
          edges: preset.edges,
          viewport: { x: 0, y: 0, zoom: 1 },
        }
      : {
          triggerType: "lead.created" as const,
          triggerConfig: {},
          nodes: [
            {
              id: "trig_1",
              type: "TRIGGER" as const,
              label: "New Lead Created",
              position: { x: 80, y: 160 },
              config: { eventType: "lead.created" },
            },
          ],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
        });

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const created = await tx.workflow.create({
      data: {
        companyId,
        name: input.name,
        description: input.description ?? preset?.description ?? null,
        status: "DRAFT",
        draftTriggerType: graph.triggerType,
        draftTriggerConfigJson: graph.triggerConfig as Prisma.InputJsonValue,
        draftNodesJson: graph.nodes as Prisma.InputJsonValue,
        draftEdgesJson: graph.edges as Prisma.InputJsonValue,
        draftViewportJson: graph.viewport as Prisma.InputJsonValue,
        createdByUserId: ctx.userId,
        updatedByUserId: ctx.userId,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "workflow.created",
        resourceType: "workflow",
        resourceId: created.id,
        metadata: { name: created.name, triggerType: created.draftTriggerType },
        ipAddress,
      },
      tx
    );

    return created;
  });
}

/**
 * Updates mutable DRAFT fields ONLY. Published WorkflowVersion rows remain strictly untouched.
 */
export async function updateWorkflowDraft(
  ctx: AuthContext,
  workflowId: string,
  input: UpdateWorkflowInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.workflow.findFirst({
      where: { id: workflowId, companyId },
    });
    if (!existing) {
      throw new ServiceError("WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
    }

    const updated = await tx.workflow.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.graph
          ? {
              draftTriggerType: input.graph.triggerType,
              draftTriggerConfigJson: input.graph.triggerConfig as Prisma.InputJsonValue,
              draftNodesJson: input.graph.nodes as Prisma.InputJsonValue,
              draftEdgesJson: input.graph.edges as Prisma.InputJsonValue,
              draftViewportJson: input.graph.viewport as Prisma.InputJsonValue,
            }
          : {}),
        updatedByUserId: ctx.userId,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "workflow.draft_updated",
        resourceType: "workflow",
        resourceId: updated.id,
        metadata: { latestVersion: updated.latestVersion, status: updated.status },
        ipAddress,
      },
      tx
    );

    return updated;
  });
}

/**
 * Activates, pauses, or archives a workflow.
 * Activating publishes a NEW strictly immutable WorkflowVersion snapshot cleanly separated from draft state.
 */
export async function updateWorkflowStatus(
  ctx: AuthContext,
  workflowId: string,
  status: "ACTIVE" | "PAUSED" | "ARCHIVED",
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const wf = await tx.workflow.findFirst({
      where: { id: workflowId, companyId },
    });
    if (!wf) {
      throw new ServiceError("WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
    }

    if (status === "ACTIVE") {
      const nodes = (wf.draftNodesJson ?? []) as unknown as WorkflowNodeInput[];
      const edges = (wf.draftEdgesJson ?? []) as unknown as WorkflowEdgeInput[];
      const validation = validateWorkflowGraph(nodes, edges);
      if (!validation.valid) {
        throw new ServiceError(
          "INVALID_WORKFLOW_GRAPH",
          `Cannot activate workflow: ${validation.errors.join(" ")}`,
          400
        );
      }

      const trigCfg = (wf.draftTriggerConfigJson ?? {}) as Record<string, unknown>;
      const hash = computeWorkflowGraphHash({
        triggerType: wf.draftTriggerType,
        triggerConfig: trigCfg,
        nodes,
        edges,
      });

      const currentActive = wf.activeVersionId
        ? await tx.workflowVersion.findUnique({ where: { id: wf.activeVersionId } })
        : null;

      let publishedVer = currentActive;
      if (!currentActive || currentActive.validationHash !== hash) {
        const nextVersion = wf.latestVersion + 1;
        publishedVer = await tx.workflowVersion.create({
          data: {
            companyId,
            workflowId: wf.id,
            version: nextVersion,
            isPublished: true,
            triggerType: wf.draftTriggerType,
            triggerConfigJson: trigCfg as Prisma.InputJsonValue,
            nodesJson: nodes as unknown as Prisma.InputJsonValue,
            edgesJson: edges as unknown as Prisma.InputJsonValue,
            validationHash: hash,
            publishedByUserId: ctx.userId,
          },
        });
      }

      const activated = await tx.workflow.update({
        where: { id: wf.id },
        data: {
          status: "ACTIVE",
          archivedAt: null,
          latestVersion: publishedVer!.version,
          activeVersionId: publishedVer!.id,
          updatedByUserId: ctx.userId,
        },
        include: { versions: { orderBy: { version: "desc" }, take: 5 } },
      });

      await writeAuditLog(
        {
          companyId,
          actorUserId: ctx.userId,
          action: "workflow.published_activated",
          resourceType: "workflow",
          resourceId: wf.id,
          metadata: { versionId: publishedVer!.id, version: publishedVer!.version, hash },
          ipAddress,
        },
        tx
      );

      return activated;
    }

    const updated = await tx.workflow.update({
      where: { id: wf.id },
      data: {
        status: status as WorkflowStatus,
        ...(status === "ARCHIVED" ? { archivedAt: new Date() } : {}),
        updatedByUserId: ctx.userId,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: status === "ARCHIVED" ? "workflow.archived" : "workflow.paused",
        resourceType: "workflow",
        resourceId: wf.id,
        metadata: { status },
        ipAddress,
      },
      tx
    );

    return updated;
  });
}

export async function runWorkflowDryRunTest(
  ctx: AuthContext,
  workflowId: string,
  input: WorkflowDryRunInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  const wf = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) =>
    tx.workflow.findFirst({ where: { id: workflowId, companyId } })
  );
  if (!wf) {
    throw new ServiceError("WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
  }

  const nodes = (wf.draftNodesJson ?? []) as unknown as WorkflowNodeInput[];
  const edges = (wf.draftEdgesJson ?? []) as unknown as WorkflowEdgeInput[];
  const validation = validateWorkflowGraph(nodes, edges);
  if (!validation.valid) {
    throw new ServiceError(
      "INVALID_WORKFLOW_GRAPH",
      `Dry-run blocked by graph validation errors: ${validation.errors.join(" ")}`,
      400
    );
  }

  return executeWorkflowDryRun({
    companyId,
    actorUserId: ctx.userId,
    workflowId: wf.id,
    workflowVersionId: wf.activeVersionId ?? wf.id,
    triggerType: wf.draftTriggerType,
    nodes,
    edges,
    leadId: input.leadId ?? null,
    simulatedSignals: input.simulatedSignals,
    persistPreviewRun: Boolean(input.persistPreviewRun && wf.activeVersionId),
    ipAddress,
  });
}

export async function listWorkflowRuns(ctx: AuthContext, query: WorkflowRunsQuery) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, query.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const where: Prisma.WorkflowRunWhereInput = {
      companyId,
      ...(query.workflowId ? { workflowId: query.workflowId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.includeDryRuns ? {} : { isDryRun: false }),
    };

    const [items, total] = await Promise.all([
      tx.workflowRun.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          workflow: { select: { id: true, name: true } },
          workflowVersion: { select: { id: true, version: true } },
          lead: { select: { id: true, fullName: true, phone: true, email: true, status: true } },
        },
      }),
      tx.workflowRun.count({ where }),
    ]);

    return { items, total, page: query.page, pageSize: query.pageSize };
  });
}

export async function getWorkflowRunDetail(
  ctx: AuthContext,
  runId: string,
  targetCompanyId?: string
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const run = await tx.workflowRun.findFirst({
      where: { id: runId, companyId },
      include: {
        workflow: { select: { id: true, name: true, status: true } },
        workflowVersion: true,
        lead: { select: { id: true, fullName: true, phone: true, email: true, status: true } },
        stepLogs: { orderBy: { executedAt: "asc" } },
        approvals: {
          orderBy: { createdAt: "desc" },
          include: { decidedByUser: { select: { id: true, fullName: true, role: true } } },
        },
        dispatches: {
          orderBy: { createdAt: "asc" },
          include: { reconciledByUser: { select: { id: true, fullName: true } } },
        },
      },
    });
    if (!run) {
      throw new ServiceError("WORKFLOW_RUN_NOT_FOUND", "Workflow run not found.", 404);
    }
    return run;
  });
}

export async function listWorkflowApprovals(
  ctx: AuthContext,
  params: { companyId?: string; status?: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" }
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, params.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) =>
    tx.workflowApproval.findMany({
      where: {
        companyId,
        ...(params.status ? { status: params.status } : {}),
      },
      orderBy: [{ status: "asc" }, { expiresAt: "asc" }],
      take: 50,
      include: {
        lead: { select: { id: true, fullName: true, email: true, phone: true } },
        run: {
          select: {
            id: true,
            status: true,
            workflow: { select: { id: true, name: true } },
          },
        },
      },
    })
  );
}

/**
 * INDEPENDENT Approval Expiration Sweep.
 * Strictly separated from normal workflow execution: never resumes or executes any communication action.
 */
export async function expireOverdueWorkflowApprovals(
  handledBy = `expiry_sweep_${process.pid}`,
  batchSize = 50
): Promise<{ expiredCount: number; approvalIds: string[] }> {
  const lockToken = crypto.randomUUID();

  const expiredRows = await prisma.$queryRaw<
    Array<{
      id: string;
      company_id: string;
      run_id: string;
      step_log_id: string | null;
      lead_id: string | null;
      action_type: string;
      expires_at: Date;
    }>
  >`
    WITH overdue AS (
      SELECT id
      FROM workflow_approvals
      WHERE status = 'PENDING'::"WorkflowApprovalStatus"
        AND expires_at <= clock_timestamp()
      ORDER BY expires_at ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE workflow_approvals wa
    SET status = 'EXPIRED'::"WorkflowApprovalStatus",
        expired_at = clock_timestamp(),
        expiration_handled_by = ${handledBy},
        expiration_lock_token = ${lockToken}::uuid,
        updated_at = clock_timestamp()
    FROM overdue
    WHERE wa.id = overdue.id
    RETURNING wa.id::text AS id,
              wa.company_id::text AS company_id,
              wa.run_id::text AS run_id,
              wa.step_log_id::text AS step_log_id,
              wa.lead_id::text AS lead_id,
              wa.action_type,
              wa.expires_at
  `;

  for (const row of expiredRows) {
    if (row.step_log_id) {
      await prisma.workflowStepLog.update({
        where: { id: row.step_log_id },
        data: {
          status: "EXPIRED",
          complianceReason: `Approval expired independently at ${row.expires_at.toISOString()} (${handledBy}).`,
        },
      });
    }

    await prisma.workflowRun.updateMany({
      where: { id: row.run_id, status: "WAITING_APPROVAL" },
      data: {
        status: "EXPIRED",
        errorMessage: "Human approval expired; run terminated without executing action.",
        nextRunAt: null,
        lockToken: null,
        lockedBy: null,
        leaseExpiresAt: null,
        completedAt: new Date(),
      },
    });

    if (row.action_type === "AI_TOOL_ACTION") {
      await runInTenantTransaction(row.company_id, false, async (tx) =>
        markAiToolApprovalRejected(tx, {
          companyId: row.company_id,
          workflowApprovalId: row.id,
          actorUserId: null,
          notes: "Approval expired before a decision.",
          status: "EXPIRED",
        })
      );
    }

    const campaignApproval = await prisma.campaignApproval.findFirst({
      where: { companyId: row.company_id, workflowApprovalId: row.id },
      select: { id: true, campaignId: true },
    });
    if (campaignApproval) {
      await prisma.campaignApproval.update({
        where: { id: campaignApproval.id },
        data: { status: "EXPIRED" },
      });
      await prisma.campaign.updateMany({
        where: {
          id: campaignApproval.campaignId,
          companyId: row.company_id,
          status: "PENDING_APPROVAL",
        },
        data: { status: "DRAFT" },
      });
    }

    if (row.lead_id) {
      await prisma.leadActivity.create({
        data: {
          companyId: row.company_id,
          leadId: row.lead_id,
          activityType: "WORKFLOW_APPROVAL_EXPIRED",
          summary: `Pending workflow approval expired (${row.action_type}); action was never executed.`,
        },
      });
    }

    await writeAuditLog({
      companyId: row.company_id,
      actorUserId: null,
      action: "workflow.approval_expired",
      resourceType: "workflow_approval",
      resourceId: row.id,
      metadata: {
        runId: row.run_id,
        actionType: row.action_type,
        expiresAt: row.expires_at.toISOString(),
        handledBy,
      },
    });
  }

  return {
    expiredCount: expiredRows.length,
    approvalIds: expiredRows.map((r) => r.id),
  };
}

/**
 * Human Approval Decision (APPROVE or REJECT).
 * Expired or overdue approvals are immediately marked EXPIRED and NEVER executed.
 * Approved actions immediately undergo execution-time compliance revalidation inside advanceLockedWorkflowRun.
 */
export async function decideWorkflowApproval(
  ctx: AuthContext,
  approvalId: string,
  decision: "APPROVE" | "REJECT",
  input: WorkflowApprovalDecisionInput,
  ipAddress?: string | null,
  overrides?: ProviderOverrides
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  const pre = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) =>
    tx.workflowApproval.findFirst({ where: { id: approvalId, companyId } })
  );
  if (!pre) {
    throw new ServiceError("APPROVAL_NOT_FOUND", "Workflow approval request not found.", 404);
  }

  if (pre.status === "EXPIRED" || pre.expiresAt.getTime() <= Date.now()) {
    await expireOverdueWorkflowApprovals(`late_decision_guard:${ctx.userId}`, 10);
    throw new ServiceError(
      "APPROVAL_EXPIRED",
      "Approval request has expired and can never execute or resume.",
      410
    );
  }
  if (pre.status !== "PENDING") {
    throw new ServiceError(
      "APPROVAL_ALREADY_DECIDED",
      `Approval was already ${pre.status.toLowerCase()}.`,
      409
    );
  }

  if (decision === "REJECT" && pre.actionType === "AI_TOOL_ACTION") {
    await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
      const runLocks = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT id::text AS id, status::text AS status
        FROM workflow_runs
        WHERE id = ${pre.runId}::uuid
          AND company_id = ${companyId}::uuid
        FOR UPDATE
      `;
      const runLock = runLocks[0];
      if (!runLock || runLock.status !== "WAITING_APPROVAL") {
        throw new ServiceError(
          "WORKFLOW_RUN_NOT_APPROVAL_ELIGIBLE",
          "The linked workflow run is cancelled or no longer awaiting approval.",
          409
        );
      }

      const rejected = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE workflow_approvals
        SET status = 'REJECTED'::"WorkflowApprovalStatus",
            decided_by_user_id = ${ctx.userId}::uuid,
            decided_at = clock_timestamp(),
            decision_notes = ${input.notes ?? null},
            updated_at = clock_timestamp()
        WHERE id = ${pre.id}::uuid
          AND company_id = ${companyId}::uuid
          AND status = 'PENDING'::"WorkflowApprovalStatus"
          AND expires_at > clock_timestamp()
        RETURNING id::text AS id
      `;
      if (rejected.length === 0) {
        const current = await tx.workflowApproval.findFirst({
          where: { id: pre.id, companyId },
          select: { status: true, expiresAt: true },
        });
        if (
          current &&
          (current.status === "EXPIRED" || current.expiresAt.getTime() <= Date.now())
        ) {
          throw new ServiceError("APPROVAL_EXPIRED", "Approval expired before rejection.", 410);
        }
        throw new ServiceError(
          "APPROVAL_ALREADY_DECIDED",
          "Approval was already decided by another request.",
          409
        );
      }

      if (pre.stepLogId) {
        await tx.workflowStepLog.update({
          where: { id: pre.stepLogId },
          data: {
            status: "REJECTED",
            complianceReason: input.notes ?? "Rejected by operator.",
          },
        });
      }
      await markAiToolApprovalRejected(tx, {
        companyId,
        workflowApprovalId: pre.id,
        actorUserId: ctx.userId,
        notes: input.notes ?? null,
        status: "REJECTED",
      });
      await tx.workflowRun.update({
        where: { id: pre.runId },
        data: {
          status: "CANCELLED",
          errorMessage: `Rejected by operator: ${input.notes ?? "No notes"}`,
          nextRunAt: null,
          completedAt: new Date(),
        },
      });
      await writeAuditLog(
        {
          companyId,
          actorUserId: ctx.userId,
          action: "workflow.approval_rejected",
          resourceType: "workflow_approval",
          resourceId: pre.id,
          metadata: { runId: pre.runId, notes: input.notes ?? null },
          ipAddress,
        },
        tx
      );
    });

    return { status: "REJECTED" as const, runStatus: "CANCELLED" as const };
  }

  if (decision === "REJECT") {
    await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
      await tx.workflowApproval.update({
        where: { id: pre.id },
        data: {
          status: "REJECTED",
          decidedByUserId: ctx.userId,
          decidedAt: new Date(),
          decisionNotes: input.notes ?? null,
        },
      });
      if (pre.stepLogId) {
        await tx.workflowStepLog.update({
          where: { id: pre.stepLogId },
          data: {
            status: "REJECTED",
            complianceReason: input.notes ?? "Rejected by operator.",
          },
        });
      }
      if (pre.actionType === "AI_TOOL_ACTION") {
        await markAiToolApprovalRejected(tx, {
          companyId,
          workflowApprovalId: pre.id,
          actorUserId: ctx.userId,
          notes: input.notes ?? null,
          status: "REJECTED",
        });
      }
      const campaignApproval = await tx.campaignApproval.findFirst({
        where: { companyId, workflowApprovalId: pre.id },
        select: { id: true, campaignId: true },
      });
      if (campaignApproval) {
        await tx.campaignApproval.update({
          where: { id: campaignApproval.id },
          data: {
            status: "REJECTED",
            decidedByUserId: ctx.userId,
            decidedAt: new Date(),
            decisionNotes: input.notes ?? null,
          },
        });
        const campaignUpdate = await tx.campaign.updateMany({
          where: { id: campaignApproval.campaignId, companyId, status: "PENDING_APPROVAL" },
          data: { status: "DRAFT", updatedByUserId: ctx.userId },
        });
        if (campaignUpdate.count > 0) {
          await tx.campaignExecutionHistory.create({
            data: {
              companyId,
              campaignId: campaignApproval.campaignId,
              actorUserId: ctx.userId,
              fromStatus: "PENDING_APPROVAL",
              toStatus: "DRAFT",
              eventType: "WORKFLOW_REJECTED",
              workflowRunId: pre.runId,
              notes: input.notes ?? null,
            },
          });
        }
      }
      await tx.workflowRun.update({
        where: { id: pre.runId },
        data: {
          status: "CANCELLED",
          errorMessage: `Rejected by operator: ${input.notes ?? "No notes"}`,
          nextRunAt: null,
          completedAt: new Date(),
        },
      });
      await writeAuditLog(
        {
          companyId,
          actorUserId: ctx.userId,
          action: "workflow.approval_rejected",
          resourceType: "workflow_approval",
          resourceId: pre.id,
          metadata: { runId: pre.runId, notes: input.notes ?? null },
          ipAddress,
        },
        tx
      );
    });

    return { status: "REJECTED" as const, runStatus: "CANCELLED" as const };
  }

  // Atomic check at DB wall clock (trigger trg_workflow_approvals_enforce_expiry also backs this)
  const lockToken = crypto.randomUUID();
  let aiToolApprovalCompleted = false;
  try {
    await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
      const runLocks = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT id::text AS id, status::text AS status
        FROM workflow_runs
        WHERE id = ${pre.runId}::uuid
          AND company_id = ${companyId}::uuid
        FOR UPDATE
      `;
      const runLock = runLocks[0];
      if (!runLock || runLock.status !== "WAITING_APPROVAL") {
        throw new ServiceError(
          "WORKFLOW_RUN_NOT_APPROVAL_ELIGIBLE",
          "The linked workflow run is cancelled or no longer awaiting approval.",
          409
        );
      }

      const updated = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE workflow_approvals
        SET status = 'APPROVED'::"WorkflowApprovalStatus",
            decided_by_user_id = ${ctx.userId}::uuid,
            decided_at = clock_timestamp(),
            decision_notes = ${input.notes ?? null},
            updated_at = clock_timestamp()
        WHERE id = ${pre.id}::uuid
          AND company_id = ${companyId}::uuid
          AND status = 'PENDING'::"WorkflowApprovalStatus"
          AND expires_at > clock_timestamp()
        RETURNING id::text AS id
      `;
      if (updated.length === 0) {
        const current = await tx.workflowApproval.findFirst({
          where: { id: pre.id, companyId },
          select: { status: true, expiresAt: true },
        });
        if (
          current &&
          (current.status === "EXPIRED" || current.expiresAt.getTime() <= Date.now())
        ) {
          throw new ServiceError("APPROVAL_EXPIRED", "Approval expired before commitment.", 410);
        }
        if (current && current.status !== "PENDING") {
          throw new ServiceError(
            "APPROVAL_ALREADY_DECIDED",
            `Approval was already ${current.status.toLowerCase()}.`,
            409
          );
        }
        throw new ServiceError("APPROVAL_EXPIRED", "Approval expired before commitment.", 410);
      }

      await tx.workflowRun.update({
        where: { id: pre.runId },
        data: {
          status: "RUNNING",
          lockToken,
          lockedBy: `approval:${ctx.userId}`,
          lockedAt: new Date(),
          leaseExpiresAt: new Date(Date.now() + 90_000),
          nextRunAt: null,
        },
      });

      if (pre.actionType === "AI_TOOL_ACTION") {
        if (!pre.stepLogId) {
          throw new ServiceError(
            "AI_TOOL_APPROVAL_STEP_MISSING",
            "AI tool approval is missing its workflow step record.",
            409
          );
        }
        const toolResult = await executeApprovedAiToolCall(tx, {
          companyId,
          workflowApprovalId: pre.id,
          leadId: pre.leadId,
          approvedByUserId: ctx.userId,
        });
        await tx.workflowStepLog.update({
          where: { id: pre.stepLogId },
          data: {
            status: "SUCCEEDED",
            outputJson: {
              outcome: "AI_TOOL_APPROVED",
              toolCallId: toolResult.toolCallId,
              toolName: toolResult.toolName,
            },
          },
        });
        await tx.workflowRun.update({
          where: { id: pre.runId },
          data: {
            status: "COMPLETED",
            currentNodeId: null,
            nextRunAt: null,
            lockToken: null,
            lockedBy: null,
            leaseExpiresAt: null,
            completedAt: new Date(),
            stepsExecuted: { increment: 1 },
          },
        });
        aiToolApprovalCompleted = true;
      }

      await writeAuditLog(
        {
          companyId,
          actorUserId: ctx.userId,
          action: "workflow.approval_granted",
          resourceType: "workflow_approval",
          resourceId: pre.id,
          metadata: { runId: pre.runId, notes: input.notes ?? null },
          ipAddress,
        },
        tx
      );
    });
  } catch (err) {
    if (err instanceof ServiceError) throw err;
    await expireOverdueWorkflowApprovals(`trigger_expired_guard:${ctx.userId}`, 10);
    throw new ServiceError(
      "APPROVAL_EXPIRED",
      "Approval expired at database validation and cannot execute.",
      410
    );
  }

  if (aiToolApprovalCompleted) {
    return { status: "APPROVED" as const, runStatus: "COMPLETED" as const };
  }

  const runStatus = await advanceLockedWorkflowRun({
    runId: pre.runId,
    lockToken,
    actorUserId: ctx.userId,
    bypassApprovalOnCurrentNode: true,
    overrides,
  });

  return { status: "APPROVED" as const, runStatus };
}

/**
 * Reconciles an UNKNOWN_RECONCILE external side-effect dispatch before allowing retry or continuation.
 */
export async function reconcileWorkflowDispatch(
  ctx: AuthContext,
  runId: string,
  input: WorkflowReconcileInput,
  ipAddress?: string | null,
  overrides?: ProviderOverrides
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  const dispatch = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) =>
    tx.workflowActionDispatch.findFirst({
      where: { id: input.dispatchId, runId, companyId },
    })
  );
  if (!dispatch) {
    throw new ServiceError("DISPATCH_NOT_FOUND", "Workflow dispatch record not found.", 404);
  }
  if (dispatch.dispatchStatus !== "UNKNOWN_RECONCILE") {
    throw new ServiceError(
      "RECONCILIATION_NOT_REQUIRED",
      `Dispatch is already in ${dispatch.dispatchStatus} state.`,
      400
    );
  }

  let resolvedSent = input.resolution === "CONFIRMED_SENT";
  let lookupDetail = input.notes;

  if (input.resolution === "PROVIDER_LOOKUP") {
    const integ = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) =>
      tx.integration.findUnique({
        where: { companyId_channel: { companyId, channel: dispatch.channel } },
      })
    );
    if (dispatch.channel === "WHATSAPP") {
      const p = overrides?.whatsapp ?? createWhatsAppProvider(integ);
      if (p.reconcileByIdempotencyKey) {
        const res = await p.reconcileByIdempotencyKey(dispatch.providerIdempotencyKey);
        resolvedSent = res.delivered;
        lookupDetail = `${input.notes} (${res.detail})`;
      }
    } else if (dispatch.channel === "EMAIL") {
      const p = overrides?.email ?? createEmailProvider(integ);
      if (p.reconcileByIdempotencyKey) {
        const res = await p.reconcileByIdempotencyKey(dispatch.providerIdempotencyKey);
        resolvedSent = res.delivered;
        lookupDetail = `${input.notes} (${res.detail})`;
      }
    } else {
      const p = overrides?.voice ?? createVoiceProvider(integ);
      if (p.reconcileByIdempotencyKey) {
        const res = await p.reconcileByIdempotencyKey(dispatch.providerIdempotencyKey);
        resolvedSent = res.initiated;
        lookupDetail = `${input.notes} (${res.detail})`;
      }
    }
  }

  await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    await tx.workflowActionDispatch.update({
      where: { id: dispatch.id },
      data: {
        dispatchStatus: resolvedSent ? "SENT" : "FAILED",
        reconciledAt: new Date(),
        reconciledByUserId: ctx.userId,
        reconciliationNotes: lookupDetail.slice(0, 490),
        errorMessage: resolvedSent ? null : `Reconciled as not sent: ${lookupDetail}`,
      },
    });

    if (dispatch.stepLogId) {
      await tx.workflowStepLog.update({
        where: { id: dispatch.stepLogId },
        data: {
          status: resolvedSent ? "SUCCEEDED" : "FAILED",
          outputJson: resolvedSent
            ? ({ nextHandle: "default", reconciled: true } as Prisma.InputJsonValue)
            : ({ reconciled: false } as Prisma.InputJsonValue),
          errorMessage: resolvedSent ? null : `Reconciled not sent: ${lookupDetail}`,
        },
      });
    }

    const runWithVer = await tx.workflowRun.findUnique({
      where: { id: runId },
      include: { workflowVersion: true },
    });
    let nextNodeAfterReconcile: string | null = runWithVer?.currentNodeId ?? null;
    if (resolvedSent && runWithVer) {
      const edges = (runWithVer.workflowVersion.edgesJson ?? []) as unknown as WorkflowEdgeInput[];
      const edge = edges.find((e) => e.source === dispatch.nodeId);
      nextNodeAfterReconcile = edge?.target ?? null;
    }

    await tx.workflowRun.update({
      where: { id: runId },
      data: {
        status: resolvedSent ? (nextNodeAfterReconcile ? "PENDING" : "COMPLETED") : "FAILED",
        ...(resolvedSent
          ? {
              currentNodeId: nextNodeAfterReconcile,
              stepsExecuted: { increment: 1 },
              ...(nextNodeAfterReconcile ? {} : { completedAt: new Date() }),
            }
          : {}),
        errorMessage: resolvedSent ? null : `Reconciled not sent: ${lookupDetail}`,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "workflow.dispatch_reconciled",
        resourceType: "workflow_action_dispatch",
        resourceId: dispatch.id,
        metadata: {
          runId,
          resolution: input.resolution,
          resolvedSent,
          notes: lookupDetail,
        },
        ipAddress,
      },
      tx
    );
  });

  return { dispatchId: dispatch.id, dispatchStatus: resolvedSent ? "SENT" : "FAILED", resolvedSent };
}

export async function retryWorkflowRun(
  ctx: AuthContext,
  runId: string,
  ipAddress?: string | null,
  targetCompanyId?: string,
  overrides?: ProviderOverrides
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  const lockToken = crypto.randomUUID();
  const run = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.workflowRun.findFirst({
      where: { id: runId, companyId },
      include: { dispatches: { where: { dispatchStatus: "UNKNOWN_RECONCILE" } } },
    });
    if (!existing) {
      throw new ServiceError("WORKFLOW_RUN_NOT_FOUND", "Workflow run not found.", 404);
    }
    if (existing.status === "EXPIRED") {
      throw new ServiceError(
        "APPROVAL_EXPIRED",
        "Expired workflow runs cannot be retried or resumed.",
        410
      );
    }
    if (existing.status === "NEEDS_RECONCILIATION" || existing.dispatches.length > 0) {
      throw new ServiceError(
        "RECONCILIATION_REQUIRED",
        "Delivery status is uncertain (UNKNOWN_RECONCILE). Complete reconciliation before retrying.",
        409
      );
    }
    if (existing.status !== "FAILED" && existing.status !== "PENDING") {
      throw new ServiceError(
        "RUN_NOT_RETRYABLE",
        `Workflow run in '${existing.status}' state cannot be manually retried.`,
        409
      );
    }

    // Increment stepsExecuted cycle slightly on FAILED retry so a fresh stepIdempotencyKey is permitted cleanly
    const claimed = await tx.workflowRun.updateMany({
      // Claim with compare-and-set so concurrent retry requests cannot both
      // restart the same PENDING/FAILED run and dispatch its side effects twice.
      where: { id: existing.id, companyId, status: existing.status },
      data: {
        status: "RUNNING",
        retryCount: { increment: 1 },
        lockToken,
        lockedBy: `retry:${ctx.userId}`,
        lockedAt: new Date(),
        leaseExpiresAt: new Date(Date.now() + 90_000),
        errorMessage: null,
        completedAt: null,
      },
    });
    if (claimed.count !== 1) {
      throw new ServiceError(
        "WORKFLOW_RUN_RETRY_CONFLICT",
        "This workflow run changed while retry was being requested. Refresh its status before retrying.",
        409
      );
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "workflow.run_retried",
        resourceType: "workflow_run",
        resourceId: existing.id,
        metadata: { currentNodeId: existing.currentNodeId },
        ipAddress,
      },
      tx
    );

    return existing;
  });

  const finalStatus = await advanceLockedWorkflowRun({
    runId: run.id,
    lockToken,
    actorUserId: ctx.userId,
    overrides,
  });

  return { runId: run.id, status: finalStatus };
}

export async function cancelWorkflowRun(
  ctx: AuthContext,
  runId: string,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.workflowRun.findFirst({
      where: { id: runId, companyId },
      select: { id: true, status: true, triggerEventId: true },
    });
    if (!existing) {
      throw new ServiceError("WORKFLOW_RUN_NOT_FOUND", "Workflow run not found.", 404);
    }
    if (["COMPLETED", "FAILED", "EXPIRED", "CANCELLED"].includes(existing.status)) {
      throw new ServiceError(
        "WORKFLOW_RUN_ALREADY_TERMINAL",
        `Workflow run is already ${existing.status.toLowerCase()}.`,
        409
      );
    }
    const cancelled = await tx.workflowRun.update({
      where: { id: existing.id },
      data: {
        status: "CANCELLED",
        lockToken: null,
        lockedBy: null,
        leaseExpiresAt: null,
        completedAt: new Date(),
      },
    });
    const pendingApprovals = await tx.workflowApproval.findMany({
      where: { companyId, runId: existing.id, status: "PENDING" },
      select: { id: true, stepLogId: true, actionType: true },
    });
    await tx.workflowApproval.updateMany({
      where: { companyId, runId: existing.id, status: "PENDING" },
      data: {
        status: "REJECTED",
        decidedByUserId: ctx.userId,
        decidedAt: new Date(),
        decisionNotes: "Workflow run cancelled.",
      },
    });
    if (pendingApprovals.length > 0) {
      const approvalIds = pendingApprovals.map((approval) => approval.id);
      for (const approval of pendingApprovals) {
        if (approval.actionType === "AI_TOOL_ACTION") {
          await markAiToolApprovalRejected(tx, {
            companyId,
            workflowApprovalId: approval.id,
            actorUserId: ctx.userId,
            notes: "Workflow run cancelled.",
            status: "REJECTED",
          });
        }
      }
      await tx.campaignApproval.updateMany({
        where: { companyId, workflowApprovalId: { in: approvalIds }, status: "PENDING" },
        data: {
          status: "REJECTED",
          decidedByUserId: ctx.userId,
          decidedAt: new Date(),
          decisionNotes: "Workflow run cancelled.",
        },
      });
      const stepLogIds = pendingApprovals
        .map((approval) => approval.stepLogId)
        .filter((id): id is string => Boolean(id));
      if (stepLogIds.length > 0) {
        await tx.workflowStepLog.updateMany({
          where: { id: { in: stepLogIds }, companyId },
          data: { status: "REJECTED", complianceReason: "Workflow run cancelled." },
        });
      }
    }
    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "workflow.run_cancelled",
        resourceType: "workflow_run",
        resourceId: existing.id,
        metadata: { previousStatus: existing.status },
        ipAddress,
      },
      tx
    );
    return cancelled;
  });
}

export async function getWorkflowOverviewMetrics(
  ctx: AuthContext,
  targetCompanyId?: string
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const now = new Date();
    const [
      totalWorkflows,
      activeWorkflows,
      draftWorkflows,
      pausedWorkflows,
      runsRunning,
      runsWaiting,
      runsCompleted,
      runsFailed,
      pendingApprovals,
      unknownReconcileCount,
      deadLetterEvents,
      pendingOutboxEvents,
    ] = await Promise.all([
      tx.workflow.count({ where: { companyId, archivedAt: null } }),
      tx.workflow.count({ where: { companyId, status: "ACTIVE" } }),
      tx.workflow.count({ where: { companyId, status: "DRAFT" } }),
      tx.workflow.count({ where: { companyId, status: "PAUSED" } }),
      tx.workflowRun.count({
        where: { companyId, isDryRun: false, status: { in: ["PENDING", "RUNNING"] } },
      }),
      tx.workflowRun.count({
        where: { companyId, isDryRun: false, status: { in: ["WAITING", "WAITING_APPROVAL"] } },
      }),
      tx.workflowRun.count({
        where: { companyId, isDryRun: false, status: "COMPLETED" },
      }),
      tx.workflowRun.count({
        where: { companyId, isDryRun: false, status: { in: ["FAILED", "NEEDS_RECONCILIATION"] } },
      }),
      tx.workflowApproval.count({
        where: { companyId, status: "PENDING", expiresAt: { gt: now } },
      }),
      tx.workflowActionDispatch.count({
        where: { companyId, dispatchStatus: "UNKNOWN_RECONCILE" },
      }),
      tx.automationEvent.count({
        where: { companyId, status: "FAILED" },
      }),
      tx.automationEvent.count({
        where: { companyId, status: { in: ["PENDING", "PROCESSING"] } },
      }),
    ]);

    return {
      totalWorkflows,
      activeWorkflows,
      draftWorkflows,
      pausedWorkflows,
      runsRunning,
      runsWaiting,
      runsCompleted,
      runsFailed,
      pendingApprovals,
      unknownReconcileCount,
      deadLetterEvents,
      pendingOutboxEvents,
    };
  });
}

export async function listWorkflowBuilderCatalog(
  ctx: AuthContext,
  targetCompanyId?: string
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [salesTeam, whatsappTemplates, emailTemplates, sampleLeads] = await Promise.all([
      tx.user.findMany({
        where: {
          companyId,
          status: "ACTIVE",
          role: { in: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"] },
        },
        orderBy: { fullName: "asc" },
        select: { id: true, fullName: true, email: true, role: true },
        take: 50,
      }),
      tx.whatsAppTemplate.findMany({
        where: { companyId },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          name: true,
          category: true,
          language: true,
          purpose: true,
          bodyText: true,
          status: true,
        },
        take: 50,
      }),
      tx.emailTemplate.findMany({
        where: { companyId },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          name: true,
          purpose: true,
          subjectTemplate: true,
          bodyText: true,
          status: true,
        },
        take: 50,
      }),
      tx.lead.findMany({
        where: { companyId, archivedAt: null },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          fullName: true,
          phone: true,
          email: true,
          status: true,
          priority: true,
          budgetMin: true,
          budgetMax: true,
          preferredLocation: true,
          preferredBhk: true,
          whatsappOptIn: true,
          emailOptIn: true,
          voiceOptIn: true,
        },
        take: 25,
      }),
    ]);

    return {
      salesTeam,
      whatsappTemplates,
      emailTemplates,
      sampleLeads: sampleLeads.map((l) => ({
        ...l,
        budgetMin: l.budgetMin ? Number(l.budgetMin) : null,
        budgetMax: l.budgetMax ? Number(l.budgetMax) : null,
      })),
    };
  });
}

export async function listWorkflowEventsAndDispatches(
  ctx: AuthContext,
  params: {
    companyId?: string;
    eventStatus?: EventStatus;
    dispatchStatus?: DispatchIntentStatus;
    page?: number;
    pageSize?: number;
  }
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, params.companyId ?? ctx.companyId);
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(50, Math.max(5, params.pageSize ?? 25));

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const eventWhere: Prisma.AutomationEventWhereInput = {
      companyId,
      ...(params.eventStatus ? { status: params.eventStatus } : {}),
    };
    const dispatchWhere: Prisma.WorkflowActionDispatchWhereInput = {
      companyId,
      ...(params.dispatchStatus ? { dispatchStatus: params.dispatchStatus } : {}),
    };

    const [events, totalEvents, dispatches, totalDispatches, unknownReconcileCount, deadLetterCount] =
      await Promise.all([
        tx.automationEvent.findMany({
          where: eventWhere,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        tx.automationEvent.count({ where: eventWhere }),
        tx.workflowActionDispatch.findMany({
          where: dispatchWhere,
          orderBy: { updatedAt: "desc" },
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: {
            run: {
              select: {
                id: true,
                status: true,
                leadId: true,
                workflow: { select: { id: true, name: true } },
              },
            },
          },
        }),
        tx.workflowActionDispatch.count({ where: dispatchWhere }),
        tx.workflowActionDispatch.count({
          where: { companyId, dispatchStatus: "UNKNOWN_RECONCILE" },
        }),
        tx.automationEvent.count({
          where: { companyId, status: "FAILED" },
        }),
      ]);

    return {
      events,
      totalEvents,
      dispatches,
      totalDispatches,
      unknownReconcileCount,
      deadLetterCount,
      page,
      pageSize,
    };
  });
}

export async function dispatchDueWorkflowsForOperator(
  ctx: AuthContext,
  targetCompanyId?: string,
  ipAddress?: string | null
) {
  requirePermission(ctx, "workflows:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);
  const workerId = `operator:${ctx.userId}`;

  // Global/cross-tenant safe sweep routines respect approval expiry and run locking
  const approvals = await expireOverdueWorkflowApprovals(`operator_sweep:${ctx.userId}`, 50);
  const followUps = await scanDueAndOverdueFollowUps(50);
  const events = await claimAndProcessAutomationEvents(workerId, 25);
  const runs = await recoverAndAdvanceDueRuns(workerId, 25);

  await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "workflow.operator_dispatch_sweep",
        resourceType: "workflow",
        resourceId: companyId,
        metadata: {
          expiredApprovals: approvals.expiredCount,
          followUpsDueEmitted: followUps.dueEmitted,
          followUpsOverdueEmitted: followUps.overdueEmitted,
          eventsClaimed: events.claimedEvents,
          runsDispatched: events.runsDispatched,
          runsDueAdvanced: runs.dueAdvanced,
          runsCrashedRecovered: runs.crashedRecovered,
        },
        ipAddress,
      },
      tx
    );
  });

  return { workerId, approvals, followUps, events, runs };
}
