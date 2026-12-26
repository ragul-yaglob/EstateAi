import {
  AiAgentToolOutcome,
  AiAgentType,
  CommunicationChannel,
  Prisma,
} from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext, hasPermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { revalidateChannelCompliance } from "@/server/services/workflow-engine.service";
import { buildSanitizedAiAuditMetadata, redactPii, redactPiiObject } from "@/server/ai-agents/pii";
import { assertCanAssistLead } from "@/server/ai-agents/security";
import { createAiToolWorkflowApproval } from "@/server/ai-agents/approval";
import { searchHybridProperties } from "@/server/ml/hybrid-search";
import {
  AI_TOOL_ALLOWLIST,
  AiAllowedToolName,
  createFollowUpSuggestionArgsSchema,
  escalateToHumanArgsSchema,
  linkPropertyInterestArgsSchema,
  lookupAppointmentSlotsArgsSchema,
  persistLeadScoreArgsSchema,
  proposeSiteVisitArgsSchema,
  recordCrmActivityArgsSchema,
  searchAvailablePropertiesArgsSchema,
  sendChannelReplyDraftArgsSchema,
  ToolCallProposalInput,
  updateLeadRequirementsArgsSchema,
} from "@/server/validation/ai-agents";

const TOOL_RETENTION_DAYS = 90;

export interface ExecutedToolResult {
  toolCallId: string;
  toolName: string;
  outcome: AiAgentToolOutcome;
  requiresApproval: boolean;
  permissionChecked: string;
  result: Record<string, unknown>;
}

const LEAD_SCOPED_TOOLS = new Set<AiAllowedToolName>([
  "update_lead_requirements",
  "link_property_interest",
  "create_follow_up_suggestion",
  "propose_site_visit",
  "send_channel_reply_draft",
  "escalate_to_human",
  "lookup_appointment_slots",
  "persist_lead_score",
  "record_crm_activity",
]);

function isAllowedToolName(name: string): name is AiAllowedToolName {
  return (AI_TOOL_ALLOWLIST as readonly string[]).includes(name);
}

function buildBusinessAppointmentSlots(daysAhead: number): string[] {
  const slots: string[] = [];
  const base = new Date();
  for (let d = 1; d <= Math.min(daysAhead, 7) && slots.length < 4; d++) {
    const day = new Date(base.getTime() + d * 86_400_000);
    const dateLabel = day.toISOString().slice(0, 10);
    slots.push(`${dateLabel} 11:00 AM IST`);
    if (slots.length < 4) {
      slots.push(`${dateLabel} 04:00 PM IST`);
    }
  }
  return slots;
}

/**
 * Validates and executes a single allowlisted Python `ToolCallProposal` inside a strict
 * Next.js tenant transaction. Never trusts Python-supplied company IDs or permissions,
 * never runs raw SQL from LLM outputs, and never invokes external providers directly.
 */
export async function executeValidatedToolProposal(params: {
  tx: Prisma.TransactionClient;
  ctx: AuthContext;
  companyId: string;
  agentRunId: string;
  agentType: AiAgentType;
  scopedLeadId?: string | null;
  proposal: ToolCallProposalInput;
  allowedToolsConfig?: string[] | null;
  requireApprovalForWrites?: boolean;
  allowDirectFollowUpWrite?: boolean;
  queryEmbedding?: number[] | null;
  searchQueryText?: string | null;
  actorUserIdOverride?: string | null;
  ipAddress?: string | null;
}): Promise<ExecutedToolResult> {
  const { tx, ctx, companyId, agentRunId, proposal } = params;
  const persistedActorUserId =
    params.actorUserIdOverride !== undefined ? params.actorUserIdOverride : ctx.userId;
  const expiresAt = new Date(Date.now() + TOOL_RETENTION_DAYS * 86_400_000);
  const permissionChecked = "ai_agents:assist";

  const persistToolRecord = async (
    outcome: AiAgentToolOutcome,
    requiresApproval: boolean,
    resultObj: Record<string, unknown>,
    workflowApprovalId?: string | null
  ): Promise<ExecutedToolResult> => {
    const argumentsJson = redactPiiObject(proposal.arguments ?? {}) as Prisma.InputJsonValue;
    const row = await tx.aiAgentToolCall.create({
      data: {
        companyId,
        agentRunId,
        toolName: proposal.tool_name.slice(0, 120),
        argumentsJson,
        permissionChecked,
        requiresApproval,
        workflowApprovalId: workflowApprovalId ?? null,
        outcome,
        resultJson: redactPiiObject(resultObj) as Prisma.InputJsonValue,
        expiresAt,
      },
      select: { id: true },
    });

    let resultSnapshot = resultObj;
    if (outcome === "QUEUED_APPROVAL" && requiresApproval) {
      const leadId = typeof proposal.arguments?.lead_id === "string" ? proposal.arguments.lead_id : null;
      const approval = await createAiToolWorkflowApproval(tx, {
        companyId,
        toolCallId: row.id,
        agentRunId,
        actorUserId: persistedActorUserId,
        leadId,
        toolName: proposal.tool_name,
        argumentsJson,
      });
      resultSnapshot = { ...resultObj, workflowApprovalId: approval.id };
      await tx.aiAgentToolCall.update({
        where: { id: row.id },
        data: { resultJson: redactPiiObject(resultSnapshot) as Prisma.InputJsonValue },
      });
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: persistedActorUserId,
        action:
          outcome === "EXECUTED"
            ? "ai_agent.tool_executed"
            : outcome === "QUEUED_APPROVAL"
              ? "ai_agent.tool_queued"
              : "ai_agent.tool_rejected",
        resourceType: "ai_agent_tool_call",
        resourceId: row.id,
        metadata: buildSanitizedAiAuditMetadata({
          agentType: params.agentType,
          agentRunId,
          leadId: params.scopedLeadId ?? null,
          outcome: `${proposal.tool_name}:${outcome}`,
          approvalQueued: outcome === "QUEUED_APPROVAL",
          ...(resultSnapshot.workflowApprovalId
            ? { workflowApprovalId: resultSnapshot.workflowApprovalId }
            : {}),
        }),
        ipAddress: params.ipAddress,
      },
      tx
    );

    return {
      toolCallId: row.id,
      toolName: proposal.tool_name,
      outcome,
      requiresApproval,
      permissionChecked,
      result: redactPiiObject(resultSnapshot) as Record<string, unknown>,
    };
  };

  const queueWriteIfRequired = async (
    resultObj: Record<string, unknown>
  ): Promise<ExecutedToolResult | null> => {
    if ((params.requireApprovalForWrites ?? true) || proposal.requires_approval) {
      return persistToolRecord("QUEUED_APPROVAL", true, {
        queuedSuggestion: true,
        ...resultObj,
      });
    }
    return null;
  };

  if (!hasPermission(ctx.role, "ai_agents:assist")) {
    return persistToolRecord("BLOCKED_RBAC", false, {
      error: "Caller lacks ai_agents:assist permission.",
    });
  }

  if (!isAllowedToolName(proposal.tool_name)) {
    return persistToolRecord("REJECTED", false, {
      error: `Tool '${proposal.tool_name}' is not in the EstateAI allowlist.`,
    });
  }

  const configuredTools = Array.isArray(params.allowedToolsConfig)
    ? params.allowedToolsConfig.filter((t) => typeof t === "string")
    : [];
  if (configuredTools.length > 0 && !configuredTools.includes(proposal.tool_name)) {
    return persistToolRecord("BLOCKED_RBAC", false, {
      error: `Tool '${proposal.tool_name}' is disabled by tenant AI agent policy.`,
    });
  }

  const toolName = proposal.tool_name;
  const rawArgs = proposal.arguments ?? {};

  // Reject any cross-tenant spoofing keys immediately if passed in untrusted args
  if ("company_id" in rawArgs || "companyId" in rawArgs) {
    return persistToolRecord("REJECTED", false, {
      error: "Arguments must not supply company identifiers; tenant scope comes exclusively from session auth.",
    });
  }

  if (LEAD_SCOPED_TOOLS.has(toolName)) {
    const candidateLeadId = typeof rawArgs.lead_id === "string" ? rawArgs.lead_id : "";
    if (params.scopedLeadId && candidateLeadId !== params.scopedLeadId) {
      return persistToolRecord("REJECTED", false, {
        error: "Tool target lead_id does not match the authorized run lead scope.",
      });
    }
    try {
      await assertCanAssistLead(tx, ctx, companyId, candidateLeadId);
    } catch {
      return persistToolRecord("BLOCKED_RBAC", false, {
        error: "Lead not found in tenant or outside SALES_REP assigned ownership.",
      });
    }
  }

  if (toolName === "update_lead_requirements") {
    const parsed = updateLeadRequirementsArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return persistToolRecord("REJECTED", false, {
        error: "Invalid update_lead_requirements arguments.",
        issues: parsed.error.issues.map((i) => i.message),
      });
    }
    const { lead_id, updates } = parsed.data;
    const updateKeys = Object.keys(updates);
    if (updateKeys.length === 0) {
      return persistToolRecord("EXECUTED", false, { updatedFields: [] });
    }

    const queued = await queueWriteIfRequired({ proposedChanges: updates });
    if (queued) return queued;

    await tx.lead.update({
      where: { id: lead_id },
      data: {
        ...(updates.budgetMin !== undefined ? { budgetMin: updates.budgetMin } : {}),
        ...(updates.budgetMax !== undefined ? { budgetMax: updates.budgetMax } : {}),
        ...(updates.preferredLocation !== undefined
          ? { preferredLocation: redactPii(updates.preferredLocation, 160) }
          : {}),
        ...(updates.preferredPropertyType !== undefined
          ? { preferredPropertyType: updates.preferredPropertyType }
          : {}),
        ...(updates.preferredBhk !== undefined ? { preferredBhk: updates.preferredBhk } : {}),
        ...(updates.intent !== undefined ? { intent: updates.intent } : {}),
        ...(updates.purchaseTimeline !== undefined
          ? { purchaseTimeline: redactPii(updates.purchaseTimeline, 80) }
          : {}),
        ...(updates.status !== undefined ? { status: updates.status } : {}),
      },
    });

    await tx.leadActivity.create({
      data: {
        companyId,
        leadId: lead_id,
        actorUserId: persistedActorUserId,
        activityType: "AI_QUALIFIED",
        summary: `AI updated lead qualification fields: ${updateKeys.join(", ")}`.slice(0, 300),
        metadataJson: redactPiiObject({ updatedFields: updateKeys }),
      },
    });

    return persistToolRecord("EXECUTED", false, { updatedFields: updateKeys });
  }

  if (toolName === "link_property_interest") {
    const parsed = linkPropertyInterestArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return persistToolRecord("REJECTED", false, {
        error: "Invalid link_property_interest arguments.",
      });
    }
    const { lead_id, property_id, notes } = parsed.data;
    const property = await tx.property.findFirst({
      where: { id: property_id, companyId, status: "AVAILABLE" },
      select: { id: true, title: true, location: true, price: true, status: true },
    });
    if (!property) {
      return persistToolRecord("REJECTED", false, {
        error: "Property is unavailable (SOLD/RESERVED/INACTIVE) or outside company tenant scope.",
      });
    }

    const queued = await queueWriteIfRequired({
      propertyId: property.id,
      propertyTitle: property.title,
      notes: notes ? redactPii(notes, 280) : null,
    });
    if (queued) return queued;

    await tx.leadPropertyInterest.upsert({
      where: { leadId_propertyId: { leadId: lead_id, propertyId: property.id } },
      create: {
        companyId,
        leadId: lead_id,
        propertyId: property.id,
        notes: notes ? redactPii(notes, 280) : "Matched by EstateAI Property Agent",
      },
      update: {},
    });

    await tx.leadActivity.create({
      data: {
        companyId,
        leadId: lead_id,
        actorUserId: persistedActorUserId,
        activityType: "PROPERTY_INTEREST_LINKED",
        summary: `AI linked available property match: ${property.title}`.slice(0, 300),
        metadataJson: { propertyId: property.id },
      },
    });

    return persistToolRecord("EXECUTED", false, {
      linkedPropertyId: property.id,
      title: property.title,
      status: property.status,
    });
  }

  if (toolName === "search_available_properties") {
    const parsed = searchAvailablePropertiesArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return persistToolRecord("REJECTED", false, {
        error: "Invalid search_available_properties arguments.",
      });
    }
    const f = parsed.data;
    const hybrid = await searchHybridProperties(tx, {
      companyId,
      leadId: params.scopedLeadId ?? null,
      query: params.searchQueryText ?? null,
      queryEmbedding: params.queryEmbedding ?? null,
      propertyType: f.property_type ?? null,
      bhk: f.bhk ?? null,
      location: f.location ?? null,
      budgetMax: f.budget_max ?? null,
      limit: f.limit,
    });

    return persistToolRecord("EXECUTED", false, {
      matchedCount: hybrid.items.length,
      properties: hybrid.items.map((p) => ({
        id: p.id,
        title: p.title,
        location: p.location,
        propertyType: p.propertyType,
        bhk: p.bhk,
        price: p.price,
        status: p.status,
        hybridScore: p.hybridScore,
        scoreBreakdown: p.scoreBreakdown,
        matchReasons: p.matchReasons,
      })),
      searchDiagnostics: hybrid.diagnostics,
    });
  }

  if (toolName === "lookup_appointment_slots") {
    const parsed = lookupAppointmentSlotsArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return persistToolRecord("REJECTED", false, {
        error: "Invalid lookup_appointment_slots arguments.",
      });
    }
    if (parsed.data.property_id) {
      const prop = await tx.property.findFirst({
        where: { id: parsed.data.property_id, companyId, status: "AVAILABLE" },
        select: { id: true },
      });
      if (!prop) {
        return persistToolRecord("REJECTED", false, {
          error: "Requested property for visit slot lookup is unavailable or outside tenant.",
        });
      }
    }
    const slots = buildBusinessAppointmentSlots(parsed.data.days_ahead);
    return persistToolRecord("EXECUTED", false, {
      suggestedSlots: slots,
      createsActualBooking: false,
    });
  }

  if (toolName === "propose_site_visit") {
    const parsed = proposeSiteVisitArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return persistToolRecord("REJECTED", false, {
        error: "Invalid propose_site_visit arguments.",
      });
    }
    if (parsed.data.property_id) {
      const prop = await tx.property.findFirst({
        where: { id: parsed.data.property_id, companyId, status: "AVAILABLE" },
        select: { id: true },
      });
      if (!prop) {
        return persistToolRecord("REJECTED", false, {
          error: "Site visit proposal rejected: property is unavailable or outside tenant scope.",
        });
      }
    }
    return persistToolRecord("QUEUED_APPROVAL", true, {
      queuedSuggestion: true,
      createsActualBooking: false,
      followUpType: "SITE_VISIT",
      suggestedSlots: parsed.data.suggested_slots,
      propertyId: parsed.data.property_id ?? null,
    });
  }

  if (toolName === "create_follow_up_suggestion") {
    const parsed = createFollowUpSuggestionArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return persistToolRecord("REJECTED", false, {
        error: "Invalid create_follow_up_suggestion arguments.",
      });
    }
    const data = parsed.data;
    const mustQueue =
      !params.allowDirectFollowUpWrite &&
      ((params.requireApprovalForWrites ?? true) || proposal.requires_approval);

    if (mustQueue) {
      return persistToolRecord("QUEUED_APPROVAL", true, {
        channel: data.channel,
        delayHours: data.delay_hours,
        priority: data.priority,
        reason: redactPii(data.reason, 280),
      });
    }

    const mappedType =
      data.channel === "WHATSAPP"
        ? "WHATSAPP"
        : data.channel === "EMAIL"
          ? "EMAIL"
          : data.channel === "CALL"
            ? "CALL"
            : "OTHER";
    const dueAt = new Date(Date.now() + data.delay_hours * 3_600_000);
    const fu = await tx.followUp.create({
      data: {
        companyId,
        leadId: data.lead_id,
        assignedToUserId: persistedActorUserId,
        title: redactPii(data.title ?? `AI Follow-up (${data.channel})`, 190),
        followUpType: mappedType,
        priority: data.priority,
        dueAt,
        notes: redactPii(data.reason, 300),
      },
      select: { id: true, dueAt: true },
    });

    await tx.leadActivity.create({
      data: {
        companyId,
        leadId: data.lead_id,
        actorUserId: persistedActorUserId,
        activityType: "FOLLOW_UP_CREATED",
        summary: `AI created follow-up task (${mappedType}) due ${dueAt.toISOString()}`.slice(0, 300),
        metadataJson: { followUpId: fu.id },
      },
    });

    return persistToolRecord("EXECUTED", false, {
      followUpId: fu.id,
      dueAt: fu.dueAt.toISOString(),
    });
  }

  if (toolName === "send_channel_reply_draft") {
    const parsed = sendChannelReplyDraftArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return persistToolRecord("REJECTED", false, {
        error: "Invalid send_channel_reply_draft arguments.",
      });
    }
    const { lead_id, channel, reply_text } = parsed.data;
    const nodeType =
      channel === "WHATSAPP"
        ? "WHATSAPP_SEND_MESSAGE"
        : channel === "EMAIL"
          ? "EMAIL_DRAFT_OR_SEND"
          : "VOICE_START_OUTBOUND_CALL";

    const compliance = await revalidateChannelCompliance(tx, {
      companyId,
      leadId: lead_id,
      channel: channel as CommunicationChannel,
      nodeType,
      config: {},
    });

    if (!compliance.allowed) {
      return persistToolRecord("BLOCKED_COMPLIANCE", true, {
        channel,
        complianceCode: compliance.code ?? "COMPLIANCE_BLOCKED",
        reason: compliance.reason ?? "Blocked by channel consent/compliance rules.",
        externalDispatchExecuted: false,
      });
    }

    // Security rule: AI tool executor NEVER sends outbound channel messages directly;
    // it queues human approval / Stage 4-6 draft dispatch only.
    return persistToolRecord("QUEUED_APPROVAL", true, {
      channel,
      externalDispatchExecuted: false,
      draftPreview: redactPii(reply_text, 600),
      complianceVerified: true,
    });
  }

  if (toolName === "escalate_to_human") {
    const parsed = escalateToHumanArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return persistToolRecord("REJECTED", false, {
        error: "Invalid escalate_to_human arguments.",
      });
    }
    const { lead_id, reason } = parsed.data;
    const cleanReason = redactPii(reason ?? "Human sales advisor handover requested.", 260);

    const queued = await queueWriteIfRequired({ handoverReason: cleanReason });
    if (queued) return queued;

    await tx.leadActivity.create({
      data: {
        companyId,
        leadId: lead_id,
        actorUserId: persistedActorUserId,
        activityType: "HUMAN_HANDOVER",
        summary: `AI escalated lead to human advisor: ${cleanReason}`.slice(0, 300),
        metadataJson: { handoverReason: cleanReason },
      },
    });

    await tx.conversation.updateMany({
      where: {
        companyId,
        leadId: lead_id,
        status: { in: ["OPEN", "AI_HANDLING"] },
      },
      data: {
        status: "HUMAN_HANDOVER",
        handoverReason: cleanReason,
      },
    });

    return persistToolRecord("EXECUTED", false, {
      escalated: true,
      handoverReason: cleanReason,
    });
  }

  if (toolName === "persist_lead_score") {
    const parsed = persistLeadScoreArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return persistToolRecord("REJECTED", false, {
        error: "Invalid persist_lead_score arguments.",
      });
    }
    const d = parsed.data;
    const queued = await queueWriteIfRequired({
      proposedScore: {
        scoringEngine: d.scoring_engine,
        totalScore: d.total_score,
        fitScore: d.fit_score,
        engagementScore: d.engagement_score,
        intentScore: d.intent_score,
        temperature: d.temperature,
        factors: d.factors,
      },
    });
    if (queued) return queued;

    const row = await tx.aiLeadScore.create({
      data: {
        companyId,
        leadId: d.lead_id,
        scoringEngine: d.scoring_engine,
        totalScore: d.total_score,
        fitScore: d.fit_score,
        engagementScore: d.engagement_score,
        intentScore: d.intent_score,
        temperature: d.temperature,
        factorsJson: redactPiiObject(d.factors),
      },
      select: { id: true, totalScore: true, temperature: true, scoredAt: true },
    });

    return persistToolRecord("EXECUTED", false, {
      scoreId: row.id,
      totalScore: row.totalScore,
      temperature: row.temperature,
      scoredAt: row.scoredAt.toISOString(),
    });
  }

  // record_crm_activity
  const parsedAct = recordCrmActivityArgsSchema.safeParse(rawArgs);
  if (!parsedAct.success) {
    return persistToolRecord("REJECTED", false, {
      error: "Invalid record_crm_activity arguments.",
    });
  }
  const queued = await queueWriteIfRequired({
    proposedActivity: {
      activityType: parsedAct.data.activity_type,
      summary: redactPii(parsedAct.data.summary, 300),
      metadata: redactPiiObject(parsedAct.data.metadata ?? {}),
    },
  });
  if (queued) return queued;

  const act = await tx.leadActivity.create({
    data: {
      companyId,
      leadId: parsedAct.data.lead_id,
      actorUserId: persistedActorUserId,
      activityType: parsedAct.data.activity_type,
      summary: redactPii(parsedAct.data.summary, 300),
      metadataJson: redactPiiObject(parsedAct.data.metadata ?? {}),
    },
    select: { id: true },
  });

  return persistToolRecord("EXECUTED", false, { activityId: act.id });
}

export async function executeToolProposalsBatch(params: {
  ctx: AuthContext;
  companyId: string;
  agentRunId: string;
  agentType: AiAgentType;
  scopedLeadId?: string | null;
  proposals: ToolCallProposalInput[];
  allowedToolsConfig?: string[] | null;
  requireApprovalForWrites?: boolean;
  allowDirectFollowUpWrite?: boolean;
  ipAddress?: string | null;
}): Promise<ExecutedToolResult[]> {
  return runInTenantTransaction(params.companyId, params.ctx.role === "SUPER_ADMIN", async (tx) => {
    const results: ExecutedToolResult[] = [];
    for (const proposal of params.proposals.slice(0, 12)) {
      const res = await executeValidatedToolProposal({
        tx,
        ctx: params.ctx,
        companyId: params.companyId,
        agentRunId: params.agentRunId,
        agentType: params.agentType,
        scopedLeadId: params.scopedLeadId,
        proposal,
        allowedToolsConfig: params.allowedToolsConfig,
        requireApprovalForWrites: params.requireApprovalForWrites,
        allowDirectFollowUpWrite: params.allowDirectFollowUpWrite,
        ipAddress: params.ipAddress,
      });
      results.push(res);
    }
    return results;
  });
}
