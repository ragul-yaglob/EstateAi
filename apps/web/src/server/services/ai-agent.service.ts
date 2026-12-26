import net from "node:net";
import { AiAgentType, AiKnowledgeSourceType, CommunicationChannel, Prisma } from "@prisma/client";
import { getServerEnv } from "@/lib/env";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import {
  acquireOrReplayAgentRun,
  buildWorkflowAgentIdempotencyKey,
  finalizeAgentRunWithLease,
  resolveInteractiveAgentIdempotencyKey,
} from "@/server/ai-agents/idempotency";
import {
  deleteKnowledgeDocument,
  ingestKnowledgeDocument,
  listKnowledgeDocuments,
  syncAvailablePropertiesToKnowledge,
} from "@/server/ai-agents/knowledge.service";
import {
  retrieveHybridKnowledgeChunks,
  searchHybridProperties,
  tryPrepareQueryEmbedding,
} from "@/server/ml/hybrid-search";
import {
  buildRedisCheckpointKey,
  DEFAULT_CHECKPOINT_RETENTION_DAYS,
  DEFAULT_MEMORY_RETENTION_DAYS,
  deleteTenantRedisKeys,
  handleLeadOptOutMemoryLifecycle,
} from "@/server/ai-agents/memory-lifecycle";
import { buildSanitizedAiAuditMetadata, redactPii, redactPiiObject } from "@/server/ai-agents/pii";
import {
  callPythonLeadScore,
  callPythonManagerAssistant,
  callPythonSalesIntelligence,
  callPythonSupervisorTurn,
  fetchPythonAiCapabilities,
} from "@/server/ai-agents/python-bridge";
import {
  assertCanAssistLead,
  assertCanManageAiAgents,
  assertCanQueryManagerInsights,
  DEFAULT_AI_DAILY_RUN_CAP,
} from "@/server/ai-agents/security";
import {
  executeValidatedToolProposal,
  ExecutedToolResult,
} from "@/server/ai-agents/tool-executor";
import {
  AI_AGENT_TYPES,
  AI_TOOL_ALLOWLIST,
  AgentRunsQueryInput,
  AiAgentTypeValue,
  ClearLeadMemoryInput,
  ExecuteAgentInput,
  LeadAssistInput,
  LeadScoreExecuteInput,
  ManagerAssistantQueryInput,
  ToolCallProposalInput,
  UpdateAiAgentConfigInput,
} from "@/server/validation/ai-agents";

export {
  ingestKnowledgeDocument,
  listKnowledgeDocuments,
  deleteKnowledgeDocument,
  syncAvailablePropertiesToKnowledge,
};

export interface AgentDirectoryDefinition {
  agentType: AiAgentTypeValue;
  label: string;
  description: string;
  requiredPermission: "ai_agents:assist" | "ai_agents:insights" | "ai_agents:manage";
  defaultAllowedTools: string[];
}

export const AGENT_DIRECTORY_CATALOG: AgentDirectoryDefinition[] = [
  {
    agentType: "CUSTOMER_CONVERSATION",
    label: "Customer Conversation Supervisor",
    description: "Routes multi-channel customer turns, enforces prompt-injection guards, and orchestrates specialist agents.",
    requiredPermission: "ai_agents:assist",
    defaultAllowedTools: [
      "update_lead_requirements",
      "link_property_interest",
      "create_follow_up_suggestion",
      "propose_site_visit",
      "send_channel_reply_draft",
      "escalate_to_human",
    ],
  },
  {
    agentType: "LEAD_QUALIFICATION",
    label: "Lead Qualification Agent",
    description: "Extracts budget, preferred location, BHK, property type, intent, and timeline in English and Tamil.",
    requiredPermission: "ai_agents:assist",
    defaultAllowedTools: ["update_lead_requirements", "record_crm_activity"],
  },
  {
    agentType: "PROPERTY_RECOMMENDATION",
    label: "Property Recommendation Agent",
    description: "Matches and ranks strictly tenant-scoped AVAILABLE properties with zero fabricated inventory.",
    requiredPermission: "ai_agents:assist",
    defaultAllowedTools: ["search_available_properties", "link_property_interest"],
  },
  {
    agentType: "FOLLOW_UP",
    label: "Follow-up Advisor Agent",
    description: "Suggests compliant follow-up timing and channels while honoring WhatsApp/Email/Voice opt-outs.",
    requiredPermission: "ai_agents:assist",
    defaultAllowedTools: ["create_follow_up_suggestion", "escalate_to_human"],
  },
  {
    agentType: "APPOINTMENT",
    label: "Appointment Planning Agent",
    description: "Suggests human-confirmed site visit windows from tenant availability without silent auto-booking.",
    requiredPermission: "ai_agents:assist",
    defaultAllowedTools: ["lookup_appointment_slots", "propose_site_visit"],
  },
  {
    agentType: "LEAD_SCORING",
    label: "Lead Scoring Agent (Deterministic V1)",
    description: "Computes explainable 0-100 fit, intent, engagement, and HOT/WARM/COLD lead temperature scores.",
    requiredPermission: "ai_agents:assist",
    defaultAllowedTools: ["persist_lead_score"],
  },
  {
    agentType: "SALES_INTELLIGENCE",
    label: "Sales Intelligence Copilot",
    description: "Summarizes CRM timelines, qualification gaps, objections, and grounded next-best actions for sales reps.",
    requiredPermission: "ai_agents:assist",
    defaultAllowedTools: ["search_available_properties", "record_crm_activity"],
  },
  {
    agentType: "MANAGER_ASSISTANT",
    label: "Manager Business Assistant",
    description: "Answers pipeline and operational questions strictly from authorized company metrics and indexed policies.",
    requiredPermission: "ai_agents:insights",
    defaultAllowedTools: [],
  },
];

const AGENT_PER_MINUTE_LIMIT = 30;

function parseRedisTarget(rawUrl: string): { host: string; port: number; password?: string; db: number } {
  try {
    const parsed = new URL(rawUrl);
    const dbNum = Number(parsed.pathname.replace("/", "") || "0");
    return {
      host: parsed.hostname || "127.0.0.1",
      port: Number(parsed.port || 6380),
      password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
      db: Number.isFinite(dbNum) ? dbNum : 0,
    };
  } catch {
    return { host: "127.0.0.1", port: 6380, db: 0 };
  }
}

/**
 * Per-tenant short-window Redis rate limiter (`estateai:ai_rl:{companyId}:{minute}`).
 * Fails open safely if Redis is temporarily unavailable in isolated unit tests.
 */
async function enforceTenantAiRateLimit(companyId: string): Promise<void> {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const rlKey = `estateai:ai_rl:${companyId}:${minuteBucket}`;
  const { host, port, password, db } = parseRedisTarget(getServerEnv().REDIS_URL);

  const count = await new Promise<number | null>((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    let buf = "";

    const done = (val: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(val);
    };

    const timer = setTimeout(() => done(null), 800);
    socket.on("error", () => {
      clearTimeout(timer);
      done(null);
    });
    socket.on("connect", () => {
      const cmd = (args: string[]) =>
        `*${args.length}\r\n` +
        args.map((a) => `$${Buffer.byteLength(a, "utf8")}\r\n${a}\r\n`).join("");
      let pipeline = "";
      if (password) pipeline += cmd(["AUTH", password]);
      if (db > 0) pipeline += cmd(["SELECT", String(db)]);
      pipeline += cmd(["INCR", rlKey]);
      pipeline += cmd(["EXPIRE", rlKey, "90"]);
      socket.write(pipeline);
    });
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const intLine = buf.split("\r\n").find((line) => line.startsWith(":"));
      if (intLine) {
        clearTimeout(timer);
        done(Number(intLine.slice(1)) || null);
      }
    });
  });

  if (count !== null && count > AGENT_PER_MINUTE_LIMIT) {
    throw new ServiceError(
      "AI_RATE_LIMIT_EXCEEDED",
      `Tenant AI execution rate limit exceeded (${AGENT_PER_MINUTE_LIMIT} requests/minute).`,
      429
    );
  }
}

async function loadEffectiveAgentConfig(
  tx: Prisma.TransactionClient,
  companyId: string,
  agentType: AiAgentType
) {
  const row = await tx.aiAgentConfig.findUnique({
    where: { companyId_agentType: { companyId, agentType } },
  });
  const catalog = AGENT_DIRECTORY_CATALOG.find((c) => c.agentType === agentType);
  return {
    agentType,
    enabled: row?.enabled ?? true,
    allowOllama: row?.allowOllama ?? true,
    modelName: row?.modelName ?? null,
    requireApprovalForWrites: row?.requireApprovalForWrites ?? true,
    allowedTools: Array.isArray(row?.allowedToolsJson)
      ? (row.allowedToolsJson as string[])
      : (catalog?.defaultAllowedTools ?? []),
    systemInstructions: row?.systemInstructions ?? null,
    dailyRunLimit: row?.dailyRunLimit ?? DEFAULT_AI_DAILY_RUN_CAP,
    retentionDays: row?.retentionDays ?? 90,
    escalationRules:
      row?.escalationRulesJson && typeof row.escalationRulesJson === "object"
        ? (row.escalationRulesJson as Record<string, unknown>)
        : {},
  };
}

async function assertWithinDailyRunCap(
  tx: Prisma.TransactionClient,
  companyId: string,
  dailyRunLimit: number
): Promise<void> {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const runsToday = await tx.aiAgentRun.count({
    where: { companyId, createdAt: { gte: startOfDay } },
  });
  if (runsToday >= dailyRunLimit) {
    throw new ServiceError(
      "AI_DAILY_RUN_LIMIT_REACHED",
      `Daily AI execution limit (${dailyRunLimit}) reached for this company.`,
      429
    );
  }
}

async function loadLeadContextSnapshot(
  tx: Prisma.TransactionClient,
  companyId: string,
  leadId: string,
  options?: { queryText?: string | null; queryEmbedding?: number[] | null }
) {
  const lead = await tx.lead.findFirst({
    where: { id: leadId, companyId, archivedAt: null },
  });
  if (!lead) {
    throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or archived.", 404);
  }

  const [repliesCount, outboundCount, answeredCallsCount, voiceDnd, hybridProps] =
    await Promise.all([
      tx.communicationLog.count({
        where: { companyId, leadId: lead.id, direction: "INBOUND" },
      }),
      tx.communicationLog.count({
        where: { companyId, leadId: lead.id, direction: "OUTBOUND" },
      }),
      tx.voiceCallLog.count({
        where: { companyId, leadId: lead.id, status: { in: ["ANSWERED", "COMPLETED"] } },
      }),
      lead.phone
        ? tx.voiceOptOut.findFirst({
            where: { companyId, phone: lead.phone },
            select: { id: true },
          })
        : Promise.resolve(null),
      searchHybridProperties(tx, {
        companyId,
        leadId: lead.id,
        query: options?.queryText ?? null,
        queryEmbedding: options?.queryEmbedding ?? null,
        location: lead.preferredLocation,
        propertyType: lead.preferredPropertyType,
        bhk: lead.preferredBhk,
        budgetMin: lead.budgetMin ? Number(lead.budgetMin) : null,
        budgetMax: lead.budgetMax ? Number(lead.budgetMax) : null,
        intent: lead.intent,
        limit: 20,
        strictStructuredFilters: false,
      }),
    ]);

  const daysSince = Math.max(
    0,
    Math.floor((Date.now() - lead.updatedAt.getTime()) / 86_400_000)
  );

  return {
    rawLead: lead,
    leadSnapshot: {
      id: lead.id,
      full_name: lead.fullName,
      status: lead.status,
      priority: lead.priority,
      intent: lead.intent,
      budget_min: lead.budgetMin ? Number(lead.budgetMin) : null,
      budget_max: lead.budgetMax ? Number(lead.budgetMax) : null,
      preferred_location: lead.preferredLocation,
      preferred_property_type: lead.preferredPropertyType,
      preferred_bhk: lead.preferredBhk,
      purchase_timeline: lead.purchaseTimeline,
      assigned_to_user_id: lead.assignedToUserId,
      whatsapp_opt_in: lead.whatsappOptIn,
      email_opt_in: lead.emailOptIn,
      voice_opt_in: lead.voiceOptIn,
      voice_dnd: Boolean(voiceDnd),
      inbound_replies_count: repliesCount,
      outbound_attempts_count: outboundCount,
      voice_calls_answered: answeredCallsCount,
      days_since_last_activity: daysSince,
    },
    availableProperties: hybridProps.items.map((p) => ({
      id: p.id,
      title: p.title,
      location: p.location,
      property_type: p.propertyType,
      bhk: p.bhk,
      price: p.price,
      status: p.status,
      highlights: p.matchReasons,
      hybrid_score: p.hybridScore,
    })),
    searchDiagnostics: hybridProps.diagnostics,
  };
}

export async function getAiCapabilities(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "ai_agents:assist");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);
  return fetchPythonAiCapabilities(companyId, ctx.userId);
}

export async function listAiAgentOverview(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "ai_agents:assist");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  const isRep = ctx.role === "SALES_REP";
  const leadScopeWhere: Prisma.AiAgentRunWhereInput = isRep
    ? { lead: { is: { assignedToUserId: ctx.userId } } }
    : {};

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const since30d = new Date(Date.now() - 30 * 86_400_000);
    const [
      configs,
      totalRuns,
      waitingApproval,
      escalatedRuns,
      failedRuns,
      docCount,
      scoreCount,
      recentRuns,
    ] = await Promise.all([
      tx.aiAgentConfig.findMany({ where: { companyId } }),
      tx.aiAgentRun.count({
        where: { companyId, createdAt: { gte: since30d }, ...leadScopeWhere },
      }),
      tx.aiAgentRun.count({
        where: { companyId, status: "WAITING_APPROVAL", ...leadScopeWhere },
      }),
      tx.aiAgentRun.count({
        where: { companyId, status: "ESCALATED", createdAt: { gte: since30d }, ...leadScopeWhere },
      }),
      tx.aiAgentRun.count({
        where: { companyId, status: "FAILED", createdAt: { gte: since30d }, ...leadScopeWhere },
      }),
      tx.aiKnowledgeDocument.count({ where: { companyId, status: "INDEXED" } }),
      tx.aiLeadScore.count({
        where: {
          companyId,
          ...(isRep ? { lead: { is: { assignedToUserId: ctx.userId } } } : {}),
        },
      }),
      tx.aiAgentRun.findMany({
        where: { companyId, createdAt: { gte: since30d }, ...leadScopeWhere },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: {
          agentType: true,
          status: true,
          executionMode: true,
          createdAt: true,
        },
      }),
    ]);

    const perAgentStats = new Map<
      AiAgentType,
      {
        lastExecutedAt: Date | null;
        lastStatus: string | null;
        lastExecutionMode: string | null;
        successCount30d: number;
        failedCount30d: number;
      }
    >();
    for (const r of recentRuns) {
      const current = perAgentStats.get(r.agentType) ?? {
        lastExecutedAt: r.createdAt,
        lastStatus: r.status,
        lastExecutionMode: r.executionMode,
        successCount30d: 0,
        failedCount30d: 0,
      };
      if (r.status === "COMPLETED" || r.status === "WAITING_APPROVAL" || r.status === "ESCALATED") {
        current.successCount30d += 1;
      } else if (r.status === "FAILED") {
        current.failedCount30d += 1;
      }
      perAgentStats.set(r.agentType, current);
    }

    const configMap = new Map(configs.map((c) => [c.agentType, c]));
    const agents = AGENT_DIRECTORY_CATALOG.map((def) => {
      const cfg = configMap.get(def.agentType);
      const stats = perAgentStats.get(def.agentType);
      const rules =
        cfg?.escalationRulesJson && typeof cfg.escalationRulesJson === "object" && !Array.isArray(cfg.escalationRulesJson)
          ? (cfg.escalationRulesJson as Record<string, unknown>)
          : {};
      const defaultLanguage =
        rules.defaultLanguage === "ta" || rules.defaultLanguage === "bilingual"
          ? rules.defaultLanguage
          : "en";
      return {
        ...def,
        enabled: cfg?.enabled ?? true,
        allowOllama: cfg?.allowOllama ?? true,
        modelName: cfg?.modelName ?? null,
        requireApprovalForWrites: cfg?.requireApprovalForWrites ?? true,
        allowedTools: Array.isArray(cfg?.allowedToolsJson)
          ? (cfg.allowedToolsJson as string[])
          : def.defaultAllowedTools,
        systemInstructions: cfg?.systemInstructions ?? null,
        dailyRunLimit: cfg?.dailyRunLimit ?? DEFAULT_AI_DAILY_RUN_CAP,
        retentionDays: cfg?.retentionDays ?? 90,
        defaultLanguage,
        lastExecutedAt: stats?.lastExecutedAt ?? null,
        lastStatus: stats?.lastStatus ?? null,
        lastExecutionMode: stats?.lastExecutionMode ?? null,
        successCount30d: stats?.successCount30d ?? 0,
        failedCount30d: stats?.failedCount30d ?? 0,
        updatedAt: cfg?.updatedAt ?? null,
      };
    });

    return {
      agents,
      toolAllowlist: [...AI_TOOL_ALLOWLIST],
      metrics: {
        totalRuns30d: totalRuns,
        waitingApprovalCount: waitingApproval,
        escalatedRuns30d: escalatedRuns,
        failedRuns30d: failedRuns,
        indexedKnowledgeDocs: docCount,
        leadScoresRecorded: scoreCount,
      },
    };
  });
}

export async function updateAiAgentConfig(
  ctx: AuthContext,
  agentType: AiAgentType,
  input: UpdateAiAgentConfigInput,
  ipAddress?: string | null
) {
  const companyId = assertCanManageAiAgents(ctx, input.companyId);
  if (!AI_AGENT_TYPES.includes(agentType)) {
    throw new ServiceError("INVALID_AGENT_TYPE", "Unsupported AI agent type.", 400);
  }

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.aiAgentConfig.findUnique({
      where: { companyId_agentType: { companyId, agentType } },
    });

    const catalog = AGENT_DIRECTORY_CATALOG.find((c) => c.agentType === agentType);
    const existingRules =
      existing?.escalationRulesJson &&
      typeof existing.escalationRulesJson === "object" &&
      !Array.isArray(existing.escalationRulesJson)
        ? (existing.escalationRulesJson as Record<string, unknown>)
        : {};
    const mergedRules: Record<string, unknown> = {
      ...existingRules,
      ...(input.escalationRules ?? {}),
      ...(input.defaultLanguage !== undefined ? { defaultLanguage: input.defaultLanguage } : {}),
    };

    const updated = await tx.aiAgentConfig.upsert({
      where: { companyId_agentType: { companyId, agentType } },
      create: {
        companyId,
        agentType,
        enabled: input.enabled ?? true,
        allowOllama: input.allowOllama ?? true,
        modelName: input.modelName ?? null,
        requireApprovalForWrites: input.requireApprovalForWrites ?? true,
        allowedToolsJson: (input.allowedTools ??
          catalog?.defaultAllowedTools ??
          []) as Prisma.InputJsonValue,
        systemInstructions: input.systemInstructions
          ? redactPii(input.systemInstructions, 2000)
          : null,
        dailyRunLimit: input.dailyRunLimit ?? DEFAULT_AI_DAILY_RUN_CAP,
        retentionDays: input.retentionDays ?? 90,
        escalationRulesJson: mergedRules as Prisma.InputJsonValue,
      },
      update: {
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.allowOllama !== undefined ? { allowOllama: input.allowOllama } : {}),
        ...(input.modelName !== undefined ? { modelName: input.modelName } : {}),
        ...(input.requireApprovalForWrites !== undefined
          ? { requireApprovalForWrites: input.requireApprovalForWrites }
          : {}),
        ...(input.allowedTools !== undefined
          ? { allowedToolsJson: input.allowedTools as Prisma.InputJsonValue }
          : {}),
        ...(input.systemInstructions !== undefined
          ? {
              systemInstructions: input.systemInstructions
                ? redactPii(input.systemInstructions, 2000)
                : null,
            }
          : {}),
        ...(input.dailyRunLimit !== undefined ? { dailyRunLimit: input.dailyRunLimit } : {}),
        ...(input.retentionDays !== undefined ? { retentionDays: input.retentionDays } : {}),
        ...(input.escalationRules !== undefined || input.defaultLanguage !== undefined
          ? { escalationRulesJson: mergedRules as Prisma.InputJsonValue }
          : {}),
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: existing ? "ai_agent.config_updated" : "ai_agent.config_created",
        resourceType: "ai_agent_config",
        resourceId: updated.id,
        metadata: buildSanitizedAiAuditMetadata({
          agentType,
          outcome: updated.enabled ? "ENABLED" : "DISABLED",
        }),
        ipAddress,
      },
      tx
    );

    return updated;
  });
}

export async function listAgentRuns(ctx: AuthContext, query: AgentRunsQueryInput) {
  requirePermission(ctx, "ai_agents:assist");
  const companyId = assertSameTenant(ctx, query.companyId ?? ctx.companyId);
  const isRep = ctx.role === "SALES_REP";

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const fromDate = query.from ? new Date(query.from) : null;
    const toDate = query.to ? new Date(query.to) : null;
    if (toDate && !Number.isNaN(toDate.getTime()) && query.to && !query.to.includes("T")) {
      toDate.setUTCHours(23, 59, 59, 999);
    }

    const createdAtFilter: Prisma.DateTimeFilter = {};
    if (fromDate && !Number.isNaN(fromDate.getTime())) createdAtFilter.gte = fromDate;
    if (toDate && !Number.isNaN(toDate.getTime())) createdAtFilter.lte = toDate;

    const where: Prisma.AiAgentRunWhereInput = {
      companyId,
      ...(query.agentType ? { agentType: query.agentType } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.leadId ? { leadId: query.leadId } : {}),
      ...(Object.keys(createdAtFilter).length > 0 ? { createdAt: createdAtFilter } : {}),
      ...(isRep ? { lead: { is: { assignedToUserId: ctx.userId } } } : {}),
    };

    const [items, total] = await Promise.all([
      tx.aiAgentRun.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          idempotencyKey: true,
          agentType: true,
          workflowRunId: true,
          leadId: true,
          channel: true,
          status: true,
          executionMode: true,
          modelUsed: true,
          latencyMs: true,
          errorMessage: true,
          createdAt: true,
          lead: { select: { id: true, fullName: true, status: true } },
          _count: { select: { toolCalls: true } },
        },
      }),
      tx.aiAgentRun.count({ where }),
    ]);

    return { items, total, page: query.page, pageSize: query.pageSize };
  });
}

export async function getAgentRunDetail(
  ctx: AuthContext,
  runId: string,
  targetCompanyId?: string
) {
  requirePermission(ctx, "ai_agents:assist");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const run = await tx.aiAgentRun.findFirst({
      where: {
        id: runId,
        companyId,
        ...(ctx.role === "SALES_REP"
          ? { lead: { is: { assignedToUserId: ctx.userId } } }
          : {}),
      },
      include: {
        lead: { select: { id: true, fullName: true, status: true, assignedToUserId: true } },
        toolCalls: {
          orderBy: { createdAt: "asc" },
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

    if (!run) {
      throw new ServiceError("AGENT_RUN_NOT_FOUND", "AI agent run not found.", 404);
    }

    const rawSnap =
      run.inputSnapshotJson &&
      typeof run.inputSnapshotJson === "object" &&
      !Array.isArray(run.inputSnapshotJson)
        ? { ...(run.inputSnapshotJson as Record<string, unknown>) }
        : {};
    delete rawSnap._lease;

    return {
      ...run,
      inputSnapshotJson: rawSnap,
    };
  });
}

/**
 * Executes a live conversational supervisor turn with strict RBAC, FTS RAG retrieval,
 * phase-1 idempotency & lease protection, validated tool execution, and Tier 1/2 memory updates.
 */
export async function executeSupervisorAgentTurn(
  ctx: AuthContext,
  input: ExecuteAgentInput,
  headerIdempotencyKey?: string | null,
  ipAddress?: string | null,
  options?: { persistActorUserId?: string | null }
) {
  const startMs = Date.now();
  const persistedActorUserId =
    options?.persistActorUserId !== undefined ? options.persistActorUserId : ctx.userId;
  const threadId = input.threadId ?? `lead-${input.leadId}-${input.channel.toLowerCase()}`;
  const idempotencyKey = resolveInteractiveAgentIdempotencyKey(
    headerIdempotencyKey,
    input.idempotencyKey
  );

  // 1. Pre-fetch optional ONNX query embedding outside DB tx, then validate tenant & load context
  const scopedTenantId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const queryVecPrep = await tryPrepareQueryEmbedding({
    companyId: scopedTenantId,
    actorUserId: ctx.userId,
    isSuperAdmin: ctx.role === "SUPER_ADMIN",
    scopes: ["PROPERTY", "KNOWLEDGE_CHUNK"],
    queryText: input.messageText,
  });

  const prep = await runInTenantTransaction(
    scopedTenantId,
    ctx.role === "SUPER_ADMIN",
    async (tx) => {
      const { companyId } = await assertCanAssistLead(tx, ctx, input.companyId, input.leadId);
      const config = await loadEffectiveAgentConfig(tx, companyId, input.agentType);
      if (!config.enabled) {
        throw new ServiceError("AGENT_DISABLED", `${input.agentType} is disabled for this company.`, 409);
      }

      const acq = await acquireOrReplayAgentRun(tx, {
        companyId,
        idempotencyKey,
        agentType: input.agentType,
        leadId: input.leadId,
        workflowRunId: input.workflowRunId ?? null,
        actorUserId: persistedActorUserId,
        channel: input.channel as CommunicationChannel,
        inputSnapshot: {
          channel: input.channel,
          threadId,
          activeLanguage: input.activeLanguage,
          messagePreview: redactPii(input.messageText, 300),
        },
        retentionDays: config.retentionDays,
      });

      if (acq.action === "REPLAY") {
        return { mode: "REPLAY" as const, companyId, run: acq.run };
      }
      if (acq.action === "ALREADY_FAILED") {
        throw new ServiceError(
          "AGENT_RUN_PREVIOUSLY_FAILED",
          acq.run.errorMessage ?? "Previous execution with this idempotency key failed.",
          409
        );
      }

      await assertWithinDailyRunCap(tx, companyId, config.dailyRunLimit);

      const [company, leadCtx, knowledgeSnippets, checkpoint, memories] = await Promise.all([
        tx.company.findUnique({ where: { id: companyId }, select: { name: true } }),
        loadLeadContextSnapshot(tx, companyId, input.leadId, {
          queryText: input.messageText,
          queryEmbedding: queryVecPrep.embedding,
        }),
        retrieveHybridKnowledgeChunks(tx, {
          companyId,
          query: input.messageText,
          queryEmbedding: queryVecPrep.embedding,
          limit: 3,
        }),
        tx.aiConversationCheckpoint.findUnique({
          where: {
            companyId_channel_threadId: {
              companyId,
              channel: input.channel as CommunicationChannel,
              threadId,
            },
          },
        }),
        tx.aiLeadMemory.findMany({
          where: {
            companyId,
            leadId: input.leadId,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          take: 15,
        }),
      ]);

      return {
        mode: "ACQUIRED" as const,
        companyId,
        companyName: company?.name ?? "EstateAI",
        config,
        run: acq.run,
        leaseToken: acq.leaseToken,
        leadCtx,
        knowledgeSnippets,
        checkpoint,
        memories,
      };
    }
  );

  if (prep.mode === "REPLAY") {
    return { replayed: true, run: prep.run };
  }

  await enforceTenantAiRateLimit(prep.companyId);

  const cpState =
    prep.checkpoint?.stateJson &&
    typeof prep.checkpoint.stateJson === "object" &&
    !Array.isArray(prep.checkpoint.stateJson)
      ? (prep.checkpoint.stateJson as Record<string, unknown>)
      : {};
  const customerClaimedMemory: Record<string, unknown> = {};
  for (const m of prep.memories) {
    customerClaimedMemory[m.memoryKey] = m.summaryText;
  }

  // 2. Call Python FastAPI LangGraph Supervisor outside DB transaction
  let aiRes: Awaited<ReturnType<typeof callPythonSupervisorTurn>>;
  try {
    aiRes = await callPythonSupervisorTurn(
      {
        company_id: prep.companyId,
        company_name: prep.companyName,
        actor_user_id: ctx.userId,
        actor_role: ctx.role,
        idempotency_key: idempotencyKey,
        channel: input.channel,
        thread_id: threadId,
        message_text: input.messageText,
        active_language: input.activeLanguage,
        allow_ollama: prep.config.allowOllama,
        model_name: prep.config.modelName,
        lead: prep.leadCtx.leadSnapshot,
        customer_claimed_memory: customerClaimedMemory,
        recent_turns: Array.isArray(cpState.recentTurns) ? cpState.recentTurns.slice(-8) : [],
        available_properties: prep.leadCtx.availableProperties,
        knowledge_snippets: prep.knowledgeSnippets.map((k) => ({
          chunk_id: k.chunkId,
          document_id: k.documentId,
          title: k.title,
          chunk_text: k.chunkText,
          rank: k.rank,
        })),
        available_visit_slots: [],
      },
      prep.companyId,
      ctx.userId
    );
  } catch (err) {
    const errMsg = redactPii(err instanceof Error ? err.message : "Agent execution error", 400);
    await runInTenantTransaction(prep.companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
      await finalizeAgentRunWithLease(tx, {
        companyId: prep.companyId,
        runId: prep.run.id,
        leaseToken: prep.leaseToken,
        status: "FAILED",
        executionMode: "DETERMINISTIC_FALLBACK",
        latencyMs: Date.now() - startMs,
        errorMessage: errMsg,
      });
    });
    throw err;
  }

  // 3. Validate and execute Python tool proposals + update Tier 1/2 memory + finalize run atomically
  return runInTenantTransaction(prep.companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const toolResults: ExecutedToolResult[] = [];
    for (const proposal of (aiRes.tool_proposals ?? []).slice(0, 10)) {
      const result = await executeValidatedToolProposal({
        tx,
        ctx,
        companyId: prep.companyId,
        agentRunId: prep.run.id,
        agentType: input.agentType,
        scopedLeadId: input.leadId,
        proposal: proposal as ToolCallProposalInput,
        allowedToolsConfig: prep.config.allowedTools,
        requireApprovalForWrites: prep.config.requireApprovalForWrites,
        queryEmbedding: queryVecPrep.embedding,
        searchQueryText: input.messageText,
        actorUserIdOverride: persistedActorUserId,
        ipAddress,
      });
      toolResults.push(result);
    }

    // Update Tier 1 conversation checkpoint ONLY if channel consent is active
    const channelOptedIn =
      input.channel === "WHATSAPP"
        ? prep.leadCtx.rawLead.whatsappOptIn
        : input.channel === "EMAIL"
          ? prep.leadCtx.rawLead.emailOptIn
          : prep.leadCtx.rawLead.voiceOptIn;

    if (channelOptedIn) {
      const prevTurns = Array.isArray(cpState.recentTurns)
        ? (cpState.recentTurns as Array<Record<string, unknown>>)
        : [];
      const nextTurns = [
        ...prevTurns.slice(-6),
        { speaker: "CUSTOMER", text: redactPii(input.messageText, 400) },
        { speaker: "AI_AGENT", text: redactPii(aiRes.reply_text, 400) },
      ];
      await tx.aiConversationCheckpoint.upsert({
        where: {
          companyId_channel_threadId: {
            companyId: prep.companyId,
            channel: input.channel as CommunicationChannel,
            threadId,
          },
        },
        create: {
          companyId: prep.companyId,
          leadId: input.leadId,
          channel: input.channel as CommunicationChannel,
          threadId,
          activeLanguage: aiRes.active_language,
          stateJson: { recentTurns: nextTurns } as Prisma.InputJsonValue,
          lastTurnAt: new Date(),
          expiresAt: new Date(Date.now() + DEFAULT_CHECKPOINT_RETENTION_DAYS * 86_400_000),
        },
        update: {
          activeLanguage: aiRes.active_language,
          stateJson: { recentTurns: nextTurns } as Prisma.InputJsonValue,
          lastTurnAt: new Date(),
          expiresAt: new Date(Date.now() + DEFAULT_CHECKPOINT_RETENTION_DAYS * 86_400_000),
        },
      });

      const claimed = aiRes.qualification?.customer_claimed ?? {};
      for (const [k, v] of Object.entries(claimed).slice(0, 6)) {
        if (v === null || v === undefined) continue;
        await tx.aiLeadMemory.upsert({
          where: {
            companyId_leadId_scope_memoryKey: {
              companyId: prep.companyId,
              leadId: input.leadId,
              scope: "PREFERENCE",
              memoryKey: k.slice(0, 120),
            },
          },
          create: {
            companyId: prep.companyId,
            leadId: input.leadId,
            scope: "PREFERENCE",
            memoryKey: k.slice(0, 120),
            summaryText: redactPii(String(v), 500),
            confidence: Number(aiRes.qualification?.overall_confidence ?? 0.75),
            sourceRef: `${input.channel}:${prep.run.id}`,
            expiresAt: new Date(Date.now() + DEFAULT_MEMORY_RETENTION_DAYS * 86_400_000),
          },
          update: {
            summaryText: redactPii(String(v), 500),
            lastAccessedAt: new Date(),
            expiresAt: new Date(Date.now() + DEFAULT_MEMORY_RETENTION_DAYS * 86_400_000),
          },
        });
      }
    }

    const finalStatus = aiRes.escalate_to_human
      ? "ESCALATED"
      : toolResults.some((t) => t.outcome === "QUEUED_APPROVAL")
        ? "WAITING_APPROVAL"
        : "COMPLETED";

    const finalized = await finalizeAgentRunWithLease(tx, {
      companyId: prep.companyId,
      runId: prep.run.id,
      leaseToken: prep.leaseToken,
      status: finalStatus,
      executionMode: aiRes.execution_mode,
      modelUsed: aiRes.model_used ?? null,
      latencyMs: Date.now() - startMs,
      outputJson: {
        ...aiRes,
        toolResults,
        knowledgeCitations: prep.knowledgeSnippets.map((k) => ({
          documentId: k.documentId,
          title: k.title,
          sourceType: k.sourceType,
          injectionFlagged: k.injectionFlagged,
        })),
      },
    });

    await writeAuditLog(
      {
        companyId: prep.companyId,
        actorUserId: persistedActorUserId,
        action: "ai_agent.supervisor_executed",
        resourceType: "ai_agent_run",
        resourceId: finalized.id,
        metadata: buildSanitizedAiAuditMetadata({
          agentType: input.agentType,
          agentRunId: finalized.id,
          leadId: input.leadId,
          idempotencyKey: finalized.idempotencyKey,
          outcome: finalStatus,
          executionMode: aiRes.execution_mode,
          toolCallCount: toolResults.length,
          approvalQueued: finalStatus === "WAITING_APPROVAL",
        }),
        ipAddress,
      },
      tx
    );

    return {
      replayed: false,
      run: {
        id: finalized.id,
        idempotencyKey: finalized.idempotencyKey,
        status: finalized.status,
        executionMode: finalized.executionMode,
        modelUsed: finalized.modelUsed,
        latencyMs: finalized.latencyMs,
        outputJson: finalized.outputJson,
      },
      toolResults,
      knowledgeSnippets: prep.knowledgeSnippets,
    };
  });
}

/**
 * Isolated simulation / dry-run preview endpoint: NEVER writes CRM lead records,
 * NEVER updates checkpoints/memories, and NEVER executes outbound communications.
 */
export async function simulateAgentTurn(
  ctx: AuthContext,
  input: ExecuteAgentInput,
  ipAddress?: string | null
) {
  const scopedTenantId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const queryVecPrep = await tryPrepareQueryEmbedding({
    companyId: scopedTenantId,
    actorUserId: ctx.userId,
    isSuperAdmin: ctx.role === "SUPER_ADMIN",
    scopes: ["PROPERTY", "KNOWLEDGE_CHUNK"],
    queryText: input.messageText,
  });

  const prep = await runInTenantTransaction(
    scopedTenantId,
    ctx.role === "SUPER_ADMIN",
    async (tx) => {
      const { companyId } = await assertCanAssistLead(tx, ctx, input.companyId, input.leadId);
      const [company, leadCtx, knowledgeSnippets, config] = await Promise.all([
        tx.company.findUnique({ where: { id: companyId }, select: { name: true } }),
        loadLeadContextSnapshot(tx, companyId, input.leadId, {
          queryText: input.messageText,
          queryEmbedding: queryVecPrep.embedding,
        }),
        retrieveHybridKnowledgeChunks(tx, {
          companyId,
          query: input.messageText,
          queryEmbedding: queryVecPrep.embedding,
          limit: 3,
        }),
        loadEffectiveAgentConfig(tx, companyId, input.agentType),
      ]);
      if (!config.enabled) {
        throw new ServiceError("AGENT_DISABLED", `${input.agentType} is disabled for this company.`, 409);
      }
      return {
        companyId,
        companyName: company?.name ?? "EstateAI",
        leadCtx,
        knowledgeSnippets,
        config,
      };
    }
  );

  await enforceTenantAiRateLimit(prep.companyId);

  const simRes = await callPythonSupervisorTurn(
    {
      company_id: prep.companyId,
      company_name: prep.companyName,
      actor_user_id: ctx.userId,
      actor_role: ctx.role,
      idempotency_key: `sim:${Date.now()}`,
      channel: input.channel,
      thread_id: input.threadId ?? `sim-${input.leadId}`,
      message_text: input.messageText,
      active_language: input.activeLanguage,
      allow_ollama: prep.config.allowOllama,
      model_name: prep.config.modelName,
      lead: prep.leadCtx.leadSnapshot,
      customer_claimed_memory: {},
      recent_turns: [],
      available_properties: prep.leadCtx.availableProperties,
      knowledge_snippets: prep.knowledgeSnippets.map((k) => ({
        chunk_id: k.chunkId,
        document_id: k.documentId,
        title: k.title,
        chunk_text: k.chunkText,
        rank: k.rank,
      })),
      available_visit_slots: [],
    },
    prep.companyId,
    ctx.userId
  );

  await writeAuditLog({
    companyId: prep.companyId,
    actorUserId: ctx.userId,
    action: "ai_agent.simulation_executed",
    resourceType: "lead",
    resourceId: input.leadId,
    metadata: buildSanitizedAiAuditMetadata({
      agentType: input.agentType,
      leadId: input.leadId,
      outcome: `SIMULATED_ONLY:${input.channel}`,
      executionMode: simRes.execution_mode,
    }),
    ipAddress,
  });

  return {
    simulationOnly: true,
    crmMutated: false,
    externalCommunicationSent: false,
    result: redactPiiObject(simRes),
    knowledgeSnippets: prep.knowledgeSnippets,
  };
}

/**
 * Computes and persists deterministic 0-100 lead score with full factor breakdown.
 */
export async function scoreLeadWithAgent(
  ctx: AuthContext,
  leadId: string,
  input: LeadScoreExecuteInput,
  headerIdempotencyKey?: string | null,
  workflowRunId?: string | null,
  ipAddress?: string | null,
  options?: { persistActorUserId?: string | null }
) {
  const startMs = Date.now();
  const persistedActorUserId =
    options?.persistActorUserId !== undefined ? options.persistActorUserId : ctx.userId;
  const idempotencyKey = resolveInteractiveAgentIdempotencyKey(
    headerIdempotencyKey,
    input.idempotencyKey
  );

  const scopedTenantId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const prep = await runInTenantTransaction(
    scopedTenantId,
    ctx.role === "SUPER_ADMIN",
    async (tx) => {
      const { companyId } = await assertCanAssistLead(tx, ctx, input.companyId, leadId);
      const config = await loadEffectiveAgentConfig(tx, companyId, "LEAD_SCORING");
      const acq = await acquireOrReplayAgentRun(tx, {
        companyId,
        idempotencyKey,
        agentType: "LEAD_SCORING",
        leadId,
        workflowRunId: workflowRunId ?? null,
        actorUserId: persistedActorUserId,
        inputSnapshot: { leadId },
        retentionDays: config.retentionDays,
      });

      if (acq.action === "REPLAY") {
        return { mode: "REPLAY" as const, companyId, run: acq.run };
      }
      if (acq.action === "ALREADY_FAILED") {
        throw new ServiceError(
          "AGENT_RUN_PREVIOUSLY_FAILED",
          acq.run.errorMessage ?? "Previous lead scoring run failed.",
          409
        );
      }

      await assertWithinDailyRunCap(tx, companyId, config.dailyRunLimit);
      const leadCtx = await loadLeadContextSnapshot(tx, companyId, leadId);
      return {
        mode: "ACQUIRED" as const,
        companyId,
        run: acq.run,
        leaseToken: acq.leaseToken,
        leadCtx,
      };
    }
  );

  if (prep.mode === "REPLAY") {
    return { replayed: true, run: prep.run };
  }

  const scoreRes = await callPythonLeadScore(
    {
      company_id: prep.companyId,
      actor_user_id: ctx.userId,
      actor_role: ctx.role,
      idempotency_key: idempotencyKey,
      lead: prep.leadCtx.leadSnapshot,
      available_properties: prep.leadCtx.availableProperties,
    },
    prep.companyId,
    ctx.userId
  );

  return runInTenantTransaction(prep.companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const toolRes = await executeValidatedToolProposal({
      tx,
      ctx,
      companyId: prep.companyId,
      agentRunId: prep.run.id,
      agentType: "LEAD_SCORING",
      scopedLeadId: leadId,
      proposal: {
        tool_name: "persist_lead_score",
        arguments: {
          lead_id: leadId,
          scoring_engine: scoreRes.scoring_engine,
          total_score: scoreRes.total_score,
          fit_score: scoreRes.fit_score,
          engagement_score: scoreRes.engagement_score,
          intent_score: scoreRes.intent_score,
          temperature: scoreRes.temperature,
          factors: {
            breakdown: scoreRes.factors,
            explanations: scoreRes.explanations,
          },
        },
        requires_approval: false,
        reason: "Persist deterministic Stage 8 lead score.",
      },
      actorUserIdOverride: persistedActorUserId,
      ipAddress,
    });

    const finalized = await finalizeAgentRunWithLease(tx, {
      companyId: prep.companyId,
      runId: prep.run.id,
      leaseToken: prep.leaseToken,
      status: "COMPLETED",
      executionMode: "DETERMINISTIC_FALLBACK",
      latencyMs: Date.now() - startMs,
      outputJson: scoreRes,
    });

    return {
      replayed: false,
      runId: finalized.id,
      score: scoreRes,
      persisted: toolRes.result,
    };
  });
}

export async function listLeadScores(
  ctx: AuthContext,
  params: { companyId?: string; leadId?: string; temperature?: "HOT" | "WARM" | "COLD" }
) {
  requirePermission(ctx, "ai_agents:assist");
  const companyId = assertSameTenant(ctx, params.companyId ?? ctx.companyId);
  const isRep = ctx.role === "SALES_REP";

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) =>
    tx.aiLeadScore.findMany({
      where: {
        companyId,
        ...(params.leadId ? { leadId: params.leadId } : {}),
        ...(params.temperature ? { temperature: params.temperature } : {}),
        ...(isRep ? { lead: { is: { assignedToUserId: ctx.userId } } } : {}),
      },
      orderBy: [{ scoredAt: "desc" }],
      take: 50,
      include: {
        lead: {
          select: {
            id: true,
            fullName: true,
            status: true,
            preferredLocation: true,
            budgetMax: true,
            assignedToUserId: true,
          },
        },
      },
    })
  );
}

/**
 * Generates an on-demand Sales Intelligence copilot brief for a single authorized CRM lead.
 */
export async function getSalesIntelligenceBrief(
  ctx: AuthContext,
  leadId: string,
  input: LeadAssistInput,
  headerIdempotencyKey?: string | null,
  ipAddress?: string | null
) {
  const startMs = Date.now();
  const idempotencyKey = resolveInteractiveAgentIdempotencyKey(
    headerIdempotencyKey,
    input.idempotencyKey
  );

  const scopedTenantId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const prep = await runInTenantTransaction(
    scopedTenantId,
    ctx.role === "SUPER_ADMIN",
    async (tx) => {
      const { companyId } = await assertCanAssistLead(tx, ctx, input.companyId, leadId);
      const config = await loadEffectiveAgentConfig(tx, companyId, "SALES_INTELLIGENCE");
      if (!config.enabled) {
        throw new ServiceError("AGENT_DISABLED", "SALES_INTELLIGENCE is disabled for this company.", 409);
      }
      const acq = await acquireOrReplayAgentRun(tx, {
        companyId,
        idempotencyKey,
        agentType: "SALES_INTELLIGENCE",
        leadId,
        actorUserId: ctx.userId,
        inputSnapshot: { leadId },
        retentionDays: config.retentionDays,
      });

      if (acq.action === "REPLAY") {
        return { mode: "REPLAY" as const, companyId, run: acq.run };
      }
      if (acq.action === "ALREADY_FAILED") {
        throw new ServiceError("AGENT_RUN_PREVIOUSLY_FAILED", acq.run.errorMessage ?? "Brief failed.", 409);
      }

      const [leadCtx, activities, comms] = await Promise.all([
        loadLeadContextSnapshot(tx, companyId, leadId),
        tx.leadActivity.findMany({
          where: { companyId, leadId },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: { activityType: true, summary: true, createdAt: true },
        }),
        tx.communicationLog.findMany({
          where: { companyId, leadId },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: { channel: true, direction: true, status: true, bodyText: true, createdAt: true },
        }),
      ]);

      const kbQuery = [
        leadCtx.rawLead.preferredLocation,
        leadCtx.rawLead.preferredPropertyType,
        leadCtx.rawLead.preferredBhk ? `${leadCtx.rawLead.preferredBhk} BHK` : null,
      ]
        .filter(Boolean)
        .join(" ");
      const knowledgeSnippets = kbQuery
        ? await retrieveHybridKnowledgeChunks(tx, {
            companyId,
            query: kbQuery,
            limit: 3,
          })
        : [];

      return {
        mode: "ACQUIRED" as const,
        companyId,
        config,
        run: acq.run,
        leaseToken: acq.leaseToken,
        leadCtx,
        activities,
        comms,
        knowledgeSnippets,
      };
    }
  );

  if (prep.mode === "REPLAY") {
    return { replayed: true, run: prep.run };
  }

  const brief = await callPythonSalesIntelligence(
    {
      company_id: prep.companyId,
      actor_user_id: ctx.userId,
      actor_role: ctx.role,
      idempotency_key: idempotencyKey,
      allow_ollama: prep.config.allowOllama,
      model_name: prep.config.modelName,
      lead: prep.leadCtx.leadSnapshot,
      recent_activities: prep.activities.map((a) => ({
        activity_type: a.activityType,
        summary: redactPii(a.summary, 240),
        created_at: a.createdAt.toISOString(),
      })),
      recent_communications: prep.comms.map((c) => ({
        channel: c.channel,
        direction: c.direction,
        status: c.status,
        body_preview: redactPii(c.bodyText ?? "", 220),
        created_at: c.createdAt.toISOString(),
      })),
      available_properties: prep.leadCtx.availableProperties,
      knowledge_snippets: prep.knowledgeSnippets.map((k) => ({
        chunk_id: k.chunkId,
        document_id: k.documentId,
        title: k.title,
        chunk_text: k.chunkText,
        rank: k.rank,
      })),
    },
    prep.companyId,
    ctx.userId
  );

  return runInTenantTransaction(prep.companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const finalized = await finalizeAgentRunWithLease(tx, {
      companyId: prep.companyId,
      runId: prep.run.id,
      leaseToken: prep.leaseToken,
      status: "COMPLETED",
      executionMode: brief.execution_mode,
      modelUsed: brief.model_used ?? null,
      latencyMs: Date.now() - startMs,
      outputJson: brief,
    });

    await writeAuditLog(
      {
        companyId: prep.companyId,
        actorUserId: ctx.userId,
        action: "ai_agent.sales_brief_generated",
        resourceType: "ai_agent_run",
        resourceId: finalized.id,
        metadata: buildSanitizedAiAuditMetadata({
          agentType: "SALES_INTELLIGENCE",
          agentRunId: finalized.id,
          leadId,
          outcome: "COMPLETED",
          executionMode: brief.execution_mode,
        }),
        ipAddress,
      },
      tx
    );

    return {
      replayed: false,
      runId: finalized.id,
      brief,
    };
  });
}

/**
 * Manager Business Assistant (`ai_agents:insights` required; strictly denied for SALES_REP).
 */
export async function queryManagerAssistant(
  ctx: AuthContext,
  input: ManagerAssistantQueryInput,
  headerIdempotencyKey?: string | null,
  ipAddress?: string | null
) {
  const companyId = assertCanQueryManagerInsights(ctx, input.companyId);
  const startMs = Date.now();
  const idempotencyKey = resolveInteractiveAgentIdempotencyKey(
    headerIdempotencyKey,
    input.idempotencyKey
  );

  const prep = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const config = await loadEffectiveAgentConfig(tx, companyId, "MANAGER_ASSISTANT");
    if (!config.enabled) {
      throw new ServiceError("AGENT_DISABLED", "MANAGER_ASSISTANT is disabled for this company.", 409);
    }
    const acq = await acquireOrReplayAgentRun(tx, {
      companyId,
      idempotencyKey,
      agentType: "MANAGER_ASSISTANT",
      actorUserId: ctx.userId,
      inputSnapshot: { questionPreview: redactPii(input.question, 240) },
      retentionDays: config.retentionDays,
    });

    if (acq.action === "REPLAY") {
      return { mode: "REPLAY" as const, run: acq.run };
    }
    if (acq.action === "ALREADY_FAILED") {
      throw new ServiceError("AGENT_RUN_PREVIOUSLY_FAILED", acq.run.errorMessage ?? "Assistant run failed.", 409);
    }

    await assertWithinDailyRunCap(tx, companyId, config.dailyRunLimit);

    const now = new Date();
    const [
      totalLeads,
      qualifiedLeads,
      convertedLeads,
      availableProperties,
      pendingApprovals,
      overdueFollowUps,
      activeWorkflows,
      knowledgeSnippets,
    ] = await Promise.all([
      tx.lead.count({ where: { companyId, archivedAt: null } }),
      tx.lead.count({ where: { companyId, archivedAt: null, status: "QUALIFIED" } }),
      tx.lead.count({ where: { companyId, archivedAt: null, status: "CONVERTED" } }),
      tx.property.count({ where: { companyId, status: "AVAILABLE" } }),
      tx.workflowApproval.count({
        where: { companyId, status: "PENDING", expiresAt: { gt: now } },
      }),
      tx.followUp.count({
        where: { companyId, status: "PENDING", dueAt: { lt: now } },
      }),
      tx.workflow.count({ where: { companyId, status: "ACTIVE", archivedAt: null } }),
      retrieveHybridKnowledgeChunks(tx, {
        companyId,
        query: input.question,
        limit: 4,
      }),
    ]);

    return {
      mode: "ACQUIRED" as const,
      config,
      run: acq.run,
      leaseToken: acq.leaseToken,
      authorizedMetrics: {
        totalLeads,
        qualifiedLeads,
        convertedLeads,
        availableProperties,
        pendingApprovals,
        overdueFollowUps,
        activeWorkflows,
      },
      knowledgeSnippets,
    };
  });

  if (prep.mode === "REPLAY") {
    return { replayed: true, run: prep.run };
  }

  const answer = await callPythonManagerAssistant(
    {
      company_id: companyId,
      actor_user_id: ctx.userId,
      actor_role: ctx.role,
      idempotency_key: idempotencyKey,
      question: input.question,
      allow_ollama: prep.config.allowOllama,
      model_name: prep.config.modelName,
      authorized_metrics: prep.authorizedMetrics,
      knowledge_snippets: prep.knowledgeSnippets.map((k) => ({
        chunk_id: k.chunkId,
        document_id: k.documentId,
        title: k.title,
        chunk_text: k.chunkText,
        rank: k.rank,
      })),
    },
    companyId,
    ctx.userId
  );

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const finalized = await finalizeAgentRunWithLease(tx, {
      companyId,
      runId: prep.run.id,
      leaseToken: prep.leaseToken,
      status: "COMPLETED",
      executionMode: answer.execution_mode,
      modelUsed: answer.model_used ?? null,
      latencyMs: Date.now() - startMs,
      outputJson: answer,
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "ai_agent.manager_assistant_queried",
        resourceType: "ai_agent_run",
        resourceId: finalized.id,
        metadata: buildSanitizedAiAuditMetadata({
          agentType: "MANAGER_ASSISTANT",
          agentRunId: finalized.id,
          outcome: answer.prompt_injection_detected ? "COMPLETED_INJECTION_GUARDED" : "COMPLETED",
          executionMode: answer.execution_mode,
        }),
        ipAddress,
      },
      tx
    );

    return {
      replayed: false,
      runId: finalized.id,
      authorizedMetrics: prep.authorizedMetrics,
      assistant: answer,
      knowledgeCitations: prep.knowledgeSnippets.map((k) => ({
        documentId: k.documentId,
        title: k.title,
        sourceType: k.sourceType,
      })),
    };
  });
}

export async function clearLeadAiMemory(
  ctx: AuthContext,
  leadId: string,
  input: ClearLeadMemoryInput,
  ipAddress?: string | null
) {
  let companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  let redisKeysToDelete: string[] = [];

  const summary = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const auth = await assertCanAssistLead(tx, ctx, input.companyId, leadId);
    companyId = auth.companyId;
    const lifecycle = await handleLeadOptOutMemoryLifecycle(tx, {
      companyId,
      leadId,
      actorUserId: ctx.userId,
      channel: (input.channel as CommunicationChannel | undefined) ?? null,
      fullOptOutOrErasure: input.fullOptOutOrErasure,
      ipAddress,
    });
    redisKeysToDelete = lifecycle.redisKeysToDelete;
    return {
      deletedCheckpoints: lifecycle.deletedCheckpoints,
      deletedMemories: lifecycle.deletedMemories,
    };
  });

  const redisResult = await deleteTenantRedisKeys(companyId, redisKeysToDelete);
  return { ...summary, redisDeleted: redisResult.deleted };
}

/**
 * Executes Stage 7 workflow nodes `AI_SCORE_LEAD` and `AI_RUN_AGENT` deterministically
 * using step-level idempotency keys (`wf:{workflowRunId}:{stepIdempotencyKey}`),
 * while delegating communication/approval gates to the Stage 7 engine.
 */
export async function executeWorkflowAiStep(params: {
  companyId: string;
  workflowRunId: string;
  stepIdempotencyKey: string;
  nodeType: "AI_RUN_AGENT" | "AI_SCORE_LEAD";
  nodeConfig: Record<string, unknown>;
  leadId: string | null;
  actorUserId?: string | null;
}) {
  if (!params.leadId) {
    return {
      ok: false as const,
      reason: `${params.nodeType} requires a linked CRM lead.`,
      nextHandle: "default",
    };
  }

  const wfAuthCtx: AuthContext = {
    userId: params.actorUserId ?? "00000000-0000-4000-8000-000000000001",
    companyId: params.companyId,
    companyName: null,
    companySlug: null,
    role: "COMPANY_ADMIN",
    email: "workflow-engine@estateai.local",
    fullName: "Workflow Engine",
    sessionId: params.workflowRunId,
  };
  const stepKey = buildWorkflowAgentIdempotencyKey(params.workflowRunId, params.stepIdempotencyKey);

  if (params.nodeType === "AI_SCORE_LEAD") {
    const scored = await scoreLeadWithAgent(
      wfAuthCtx,
      params.leadId,
      { companyId: params.companyId, idempotencyKey: stepKey },
      stepKey,
      params.workflowRunId,
      null,
      { persistActorUserId: params.actorUserId ?? null }
    );
    return {
      ok: true as const,
      nodeType: params.nodeType,
      idempotencyKey: stepKey,
      replayed: scored.replayed,
      summary: scored,
    };
  }

  const rawAgent = String(params.nodeConfig.agentType ?? "CUSTOMER_CONVERSATION");
  const agentType = (AI_AGENT_TYPES as readonly string[]).includes(rawAgent)
    ? (rawAgent as AiAgentTypeValue)
    : "CUSTOMER_CONVERSATION";
  const channel =
    params.nodeConfig.channel === "EMAIL" || params.nodeConfig.channel === "VOICE"
      ? params.nodeConfig.channel
      : "WHATSAPP";
  const messageText = String(
    params.nodeConfig.promptText ??
      params.nodeConfig.messageText ??
      "Evaluate lead requirements and suggest best available property matches."
  ).slice(0, 2000);

  const agentOut = await executeSupervisorAgentTurn(
    wfAuthCtx,
    {
      companyId: params.companyId,
      agentType,
      leadId: params.leadId,
      channel,
      messageText,
      activeLanguage: params.nodeConfig.language === "ta" ? "ta" : "en",
      idempotencyKey: stepKey,
      workflowRunId: params.workflowRunId,
    },
    stepKey,
    null,
    { persistActorUserId: params.actorUserId ?? null }
  );

  return {
    ok: true as const,
    nodeType: params.nodeType,
    idempotencyKey: stepKey,
    replayed: agentOut.replayed,
    summary: agentOut,
  };
}

export { buildRedisCheckpointKey, AiKnowledgeSourceType };
