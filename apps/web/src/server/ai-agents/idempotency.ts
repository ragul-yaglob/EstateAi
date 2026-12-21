import crypto from "node:crypto";
import { AiAgentType, CommunicationChannel, Prisma } from "@prisma/client";
import { ServiceError } from "@/server/http/api-response";
import { redactPiiObject } from "@/server/ai-agents/pii";

const SAFE_IDEMPOTENCY_REGEX = /^[a-zA-Z0-9:_.-]{4,180}$/;
const ACTIVE_RUN_LEASE_MS = 30_000;
const DEFAULT_RUN_RETENTION_DAYS = 90;

/**
 * Deterministic key for Stage 7 workflow-triggered agent steps.
 */
export function buildWorkflowAgentIdempotencyKey(
  workflowRunId: string,
  stepIdempotencyKey: string
): string {
  return `wf:${workflowRunId}:${stepIdempotencyKey}`.slice(0, 180);
}

/**
 * Deterministic key for inbound/automated channel turns.
 */
export function buildChannelAgentIdempotencyKey(
  channel: CommunicationChannel,
  messageOrEventId: string
): string {
  return `ch:${channel}:${messageOrEventId}`.slice(0, 180);
}

/**
 * Resolves interactive request idempotency keys from `Idempotency-Key` header or payload.
 * Preserves valid client-supplied retry keys; falls back to a server UUID.
 */
export function resolveInteractiveAgentIdempotencyKey(
  headerKey?: string | null,
  bodyKey?: string | null
): string {
  const candidate = (headerKey ?? bodyKey ?? "").trim();
  if (candidate && SAFE_IDEMPOTENCY_REGEX.test(candidate)) {
    return candidate;
  }
  return `int:${crypto.randomUUID()}`;
}

export interface LiveApprovalSnapshot {
  approvalId: string;
  toolName: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
  expiresAt: string;
  decidedAt: string | null;
  decisionNotes: string | null;
}

export type AcquireAgentRunResult =
  | {
      action: "ACQUIRED";
      leaseToken: string;
      leaseExpiresAt: string;
      run: {
        id: string;
        companyId: string;
        idempotencyKey: string;
        agentType: AiAgentType;
        status: "RUNNING";
      };
    }
  | {
      action: "REPLAY";
      run: {
        id: string;
        companyId: string;
        idempotencyKey: string;
        agentType: AiAgentType;
        status: string;
        effectiveStatus: string;
        outputJson: unknown;
        liveApprovals: LiveApprovalSnapshot[];
      };
    }
  | {
      action: "ALREADY_FAILED";
      run: {
        id: string;
        companyId: string;
        idempotencyKey: string;
        agentType: AiAgentType;
        status: "FAILED";
        errorMessage: string | null;
      };
    };

function extractLeaseMeta(inputSnapshotJson: unknown): { token: string; expiresAtMs: number } | null {
  if (!inputSnapshotJson || typeof inputSnapshotJson !== "object" || Array.isArray(inputSnapshotJson)) {
    return null;
  }
  const lease = (inputSnapshotJson as Record<string, unknown>)._lease;
  if (!lease || typeof lease !== "object" || Array.isArray(lease)) return null;
  const rec = lease as Record<string, unknown>;
  if (typeof rec.token === "string" && typeof rec.expiresAtMs === "number") {
    return { token: rec.token, expiresAtMs: rec.expiresAtMs };
  }
  return null;
}

/**
 * Acquires an idempotent execution slot in `ai_agent_runs` keyed by `(companyId, idempotencyKey)`
 * with explicit lease-token ownership so concurrent callers cannot double-execute.
 *
 * Contract:
 * - Duplicate completed/escalated requests replay the stored output cleanly without re-executing.
 * - WAITING_APPROVAL replays ALWAYS read the LIVE linked WorkflowApproval rows from PostgreSQL so
 *   rejected, approved, or wall-clock expired approvals never replay as stale PENDING state.
 * - Concurrent active RUNNING requests (valid lease) reject with 409 AGENT_RUN_IN_PROGRESS.
 * - Stale RUNNING runs (expired lease) require an explicit retry key unless `allowStaleTakeover` is true.
 * - FAILED runs do not silently re-execute under the same key (caller uses an explicit retry key
 *   e.g. `${baseKey}:retry:${attempt}`).
 */
export async function acquireOrReplayAgentRun(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    idempotencyKey: string;
    agentType: AiAgentType;
    workflowRunId?: string | null;
    leadId?: string | null;
    actorUserId?: string | null;
    channel?: CommunicationChannel | null;
    inputSnapshot: unknown;
    retentionDays?: number;
    leaseDurationMs?: number;
    allowStaleTakeover?: boolean;
  }
): Promise<AcquireAgentRunResult> {
  const existing = await tx.aiAgentRun.findUnique({
    where: {
      companyId_idempotencyKey: {
        companyId: params.companyId,
        idempotencyKey: params.idempotencyKey,
      },
    },
    include: {
      toolCalls: {
        where: { workflowApprovalId: { not: null } },
        include: {
          workflowApproval: {
            select: {
              id: true,
              status: true,
              expiresAt: true,
              decidedAt: true,
              decisionNotes: true,
            },
          },
        },
      },
    },
  });

  if (existing) {
    if (existing.status === "RUNNING") {
      const leaseMeta = extractLeaseMeta(existing.inputSnapshotJson);
      const nowMs = Date.now();
      const leaseExpired = leaseMeta
        ? nowMs >= leaseMeta.expiresAtMs
        : nowMs - existing.updatedAt.getTime() >= ACTIVE_RUN_LEASE_MS;

      if (!leaseExpired) {
        throw new ServiceError(
          "AGENT_RUN_IN_PROGRESS",
          "An agent execution with this idempotency key is currently in progress.",
          409
        );
      }

      if (!params.allowStaleTakeover) {
        throw new ServiceError(
          "STALE_AGENT_RUN_FAILED",
          "Previous agent run stalled past execution lease; retry using a fresh retry idempotency key.",
          409
        );
      }

      const nextLeaseToken = crypto.randomUUID();
      const nextLeaseExpiresMs = nowMs + (params.leaseDurationMs ?? ACTIVE_RUN_LEASE_MS);
      const baseSnap =
        existing.inputSnapshotJson &&
        typeof existing.inputSnapshotJson === "object" &&
        !Array.isArray(existing.inputSnapshotJson)
          ? (existing.inputSnapshotJson as Record<string, unknown>)
          : {};

      const recovered = await tx.aiAgentRun.update({
        where: { id: existing.id },
        data: {
          inputSnapshotJson: {
            ...baseSnap,
            _lease: { token: nextLeaseToken, expiresAtMs: nextLeaseExpiresMs },
          } as Prisma.InputJsonValue,
        },
        select: {
          id: true,
          companyId: true,
          idempotencyKey: true,
          agentType: true,
          status: true,
        },
      });

      return {
        action: "ACQUIRED",
        leaseToken: nextLeaseToken,
        leaseExpiresAt: new Date(nextLeaseExpiresMs).toISOString(),
        run: {
          id: recovered.id,
          companyId: recovered.companyId,
          idempotencyKey: recovered.idempotencyKey,
          agentType: recovered.agentType,
          status: "RUNNING",
        },
      };
    }

    if (existing.status === "FAILED") {
      return {
        action: "ALREADY_FAILED",
        run: {
          id: existing.id,
          companyId: existing.companyId,
          idempotencyKey: existing.idempotencyKey,
          agentType: existing.agentType,
          status: "FAILED",
          errorMessage: existing.errorMessage,
        },
      };
    }

    // Revalidate live WorkflowApproval states so WAITING_APPROVAL never returns stale PENDING after expiry/decision
    const nowMs = Date.now();
    const liveApprovals: LiveApprovalSnapshot[] = [];
    for (const tc of existing.toolCalls) {
      if (!tc.workflowApproval) continue;
      const app = tc.workflowApproval;
      const isOverduePending = app.status === "PENDING" && app.expiresAt.getTime() <= nowMs;
      liveApprovals.push({
        approvalId: app.id,
        toolName: tc.toolName,
        status: isOverduePending ? "EXPIRED" : app.status,
        expiresAt: app.expiresAt.toISOString(),
        decidedAt: app.decidedAt ? app.decidedAt.toISOString() : null,
        decisionNotes: app.decisionNotes,
      });
    }

    let effectiveStatus: string = existing.status;
    if (existing.status === "WAITING_APPROVAL" && liveApprovals.length > 0) {
      if (liveApprovals.some((a) => a.status === "EXPIRED")) {
        effectiveStatus = "EXPIRED";
      } else if (liveApprovals.some((a) => a.status === "REJECTED")) {
        effectiveStatus = "REJECTED";
      } else if (liveApprovals.every((a) => a.status === "APPROVED")) {
        effectiveStatus = "APPROVED";
      }
    }

    return {
      action: "REPLAY",
      run: {
        id: existing.id,
        companyId: existing.companyId,
        idempotencyKey: existing.idempotencyKey,
        agentType: existing.agentType,
        status: existing.status,
        effectiveStatus,
        outputJson: existing.outputJson,
        liveApprovals,
      },
    };
  }

  const retentionDays = Math.min(365, Math.max(7, params.retentionDays ?? DEFAULT_RUN_RETENTION_DAYS));
  const expiresAt = new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000);
  const leaseToken = crypto.randomUUID();
  const leaseExpiresMs = Date.now() + (params.leaseDurationMs ?? ACTIVE_RUN_LEASE_MS);
  const redactedSnapshot = redactPiiObject(params.inputSnapshot);
  const snapshotWithLease =
    redactedSnapshot && typeof redactedSnapshot === "object" && !Array.isArray(redactedSnapshot)
      ? {
          ...(redactedSnapshot as Record<string, unknown>),
          _lease: { token: leaseToken, expiresAtMs: leaseExpiresMs },
        }
      : { payload: redactedSnapshot, _lease: { token: leaseToken, expiresAtMs: leaseExpiresMs } };

  const created = await tx.aiAgentRun.create({
    data: {
      companyId: params.companyId,
      idempotencyKey: params.idempotencyKey,
      agentType: params.agentType,
      workflowRunId: params.workflowRunId ?? null,
      leadId: params.leadId ?? null,
      actorUserId: params.actorUserId ?? null,
      channel: params.channel ?? null,
      status: "RUNNING",
      inputSnapshotJson: snapshotWithLease as Prisma.InputJsonValue,
      expiresAt,
    },
    select: {
      id: true,
      companyId: true,
      idempotencyKey: true,
      agentType: true,
      status: true,
    },
  });

  return {
    action: "ACQUIRED",
    leaseToken,
    leaseExpiresAt: new Date(leaseExpiresMs).toISOString(),
    run: {
      id: created.id,
      companyId: created.companyId,
      idempotencyKey: created.idempotencyKey,
      agentType: created.agentType,
      status: "RUNNING",
    },
  };
}

/**
 * Renews an active `ai_agent_runs` lease strictly if the caller presents the matching leaseToken.
 */
export async function renewAgentRunLease(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    runId: string;
    leaseToken: string;
    extendMs?: number;
  }
): Promise<{ leaseExpiresAt: string }> {
  const existing = await tx.aiAgentRun.findFirst({
    where: { id: params.runId, companyId: params.companyId },
    select: { id: true, status: true, inputSnapshotJson: true },
  });
  if (!existing) {
    throw new ServiceError("AGENT_RUN_NOT_FOUND", "AI agent run not found.", 404);
  }
  const leaseMeta = extractLeaseMeta(existing.inputSnapshotJson);
  if (existing.status !== "RUNNING" || !leaseMeta || leaseMeta.token !== params.leaseToken) {
    throw new ServiceError(
      "AGENT_LEASE_LOST",
      "Cannot renew AI agent lease because ownership was lost or run is no longer RUNNING.",
      409
    );
  }

  const nextExpiresMs = Date.now() + (params.extendMs ?? ACTIVE_RUN_LEASE_MS);
  const baseSnap = existing.inputSnapshotJson as Record<string, unknown>;
  await tx.aiAgentRun.update({
    where: { id: existing.id },
    data: {
      inputSnapshotJson: {
        ...baseSnap,
        _lease: { token: params.leaseToken, expiresAtMs: nextExpiresMs },
      } as Prisma.InputJsonValue,
    },
  });

  return { leaseExpiresAt: new Date(nextExpiresMs).toISOString() };
}

/**
 * Finalizes an acquired `ai_agent_runs` record ONLY if the caller holds the active leaseToken,
 * redacting outputJson and errorMessage before persistence.
 */
export async function finalizeAgentRunWithLease(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    runId: string;
    leaseToken: string;
    status: "COMPLETED" | "WAITING_APPROVAL" | "ESCALATED" | "FAILED";
    executionMode: "OLLAMA" | "DETERMINISTIC_FALLBACK";
    modelUsed?: string | null;
    promptTokens?: number;
    completionTokens?: number;
    latencyMs?: number;
    outputJson?: unknown;
    errorMessage?: string | null;
  }
) {
  const existing = await tx.aiAgentRun.findFirst({
    where: { id: params.runId, companyId: params.companyId },
    select: { id: true, status: true, inputSnapshotJson: true },
  });
  if (!existing) {
    throw new ServiceError("AGENT_RUN_NOT_FOUND", "AI agent run not found.", 404);
  }
  const leaseMeta = extractLeaseMeta(existing.inputSnapshotJson);
  if (existing.status !== "RUNNING" || !leaseMeta || leaseMeta.token !== params.leaseToken) {
    throw new ServiceError(
      "AGENT_LEASE_LOST",
      "Cannot finalize AI agent run: lease ownership mismatch.",
      409
    );
  }

  const cleanSnap: Record<string, unknown> = {
    ...(existing.inputSnapshotJson as Record<string, unknown>),
  };
  delete cleanSnap._lease;

  return tx.aiAgentRun.update({
    where: { id: existing.id },
    data: {
      status: params.status,
      executionMode: params.executionMode,
      modelUsed: params.modelUsed ?? null,
      promptTokens: params.promptTokens ?? 0,
      completionTokens: params.completionTokens ?? 0,
      latencyMs: params.latencyMs ?? null,
      inputSnapshotJson: cleanSnap as Prisma.InputJsonValue,
      outputJson: redactPiiObject(params.outputJson ?? {}),
      errorMessage: params.errorMessage
        ? String(redactPiiObject(params.errorMessage, 1, 900)).slice(0, 1000)
        : null,
    },
  });
}
