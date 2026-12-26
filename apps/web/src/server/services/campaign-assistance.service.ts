import { CommunicationChannel, LeadStatus, Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { redactPii } from "@/server/ai-agents/pii";
import { queryManagerAssistant } from "@/server/services/ai-agent.service";
import { previewCampaignAudience } from "@/server/services/campaign.service";
import {
  buildCampaignMessageDraft,
  buildCampaignOptimizationRecommendations,
  deriveCampaignAudienceFilter,
  renderPersonalizedCampaignMessage,
} from "@/server/services/campaign-ai";
import { campaignAudienceFilterSchema } from "@/server/validation/stage10";

type ManagerAssistantResult = Awaited<ReturnType<typeof queryManagerAssistant>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getManagerAssistantOutput(result: ManagerAssistantResult) {
  const run = "assistant" in result ? null : result.run;
  const output = "assistant" in result ? result.assistant : run?.outputJson;
  if (!isRecord(output) || typeof output.answer !== "string") {
    throw new ServiceError(
      "CAMPAIGN_ASSISTANT_OUTPUT_INVALID",
      "The campaign assistant returned no usable explanation. Retry the draft request.",
      502
    );
  }

  return {
    runId: "runId" in result ? result.runId : result.run.id,
    executionMode:
      typeof output.execution_mode === "string" ? output.execution_mode : "DETERMINISTIC_FALLBACK",
    explanation: redactPii(output.answer, 1000),
    citedMetricKeys: Array.isArray(output.cited_metric_keys)
      ? output.cited_metric_keys.filter((value): value is string => typeof value === "string")
      : [],
    promptInjectionDetected: output.prompt_injection_detected === true,
  };
}

function toLocalHour(date: Date, timezone: string): number | null {
  try {
    const hour = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(date);
    const parsed = Number(hour);
    return Number.isInteger(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function summarizeStatusCounts(
  counts: Array<{ status: LeadStatus; _count: { _all: number } }>
): Partial<Record<LeadStatus, number>> {
  return Object.fromEntries(counts.map((row) => [row.status, row._count._all])) as Partial<
    Record<LeadStatus, number>
  >;
}

export async function generateCampaignAssistance(
  ctx: AuthContext,
  input: {
    companyId?: string;
    objective: string;
    channel: CommunicationChannel;
    idempotencyKey?: string;
  },
  headerIdempotencyKey?: string | null,
  ipAddress?: string | null
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const objective = redactPii(input.objective, 1000);
  const crm = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [company, statusGroups, locationGroups, historicCampaigns] = await Promise.all([
      tx.company.findUnique({
        where: { id: companyId },
        select: { name: true, timezone: true },
      }),
      tx.lead.groupBy({
        by: ["status"],
        where: { companyId, archivedAt: null },
        _count: { _all: true },
      }),
      tx.lead.groupBy({
        by: ["preferredLocation"],
        where: { companyId, archivedAt: null, preferredLocation: { not: null } },
        _count: { _all: true },
        orderBy: { preferredLocation: "asc" },
        take: 100,
      }),
      tx.campaign.findMany({
        where: { companyId, channel: input.channel, status: "COMPLETED", scheduledAt: { not: null } },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { scheduledAt: true, sentCount: true, totalRecipients: true },
      }),
    ]);

    if (!company) {
      throw new ServiceError("COMPANY_NOT_FOUND", "Tenant was not found.", 404);
    }

    const statusCounts = summarizeStatusCounts(statusGroups);
    const locationCounts = locationGroups
      .filter((row): row is typeof row & { preferredLocation: string } => Boolean(row.preferredLocation))
      .map((row) => ({ location: row.preferredLocation, count: row._count._all }))
      .sort((left, right) => right.count - left.count);
    const initialFilter = deriveCampaignAudienceFilter({
      objective,
      statusCounts,
      locationCounts,
    });
    const leadWhere = {
      companyId,
      archivedAt: null,
      ...(Array.isArray(initialFilter.leadStatuses)
        ? { status: { in: initialFilter.leadStatuses as LeadStatus[] } }
        : {}),
      ...(typeof initialFilter.intent === "string"
        ? { intent: initialFilter.intent as "BUY" | "RENT" | "INVEST" }
        : {}),
      ...(typeof initialFilter.preferredLocation === "string"
        ? { preferredLocation: { contains: initialFilter.preferredLocation, mode: "insensitive" as const } }
        : {}),
    };
    const candidateLeads = await tx.lead.findMany({
      where: leadWhere,
      orderBy: { updatedAt: "desc" },
      take: 500,
      select: { id: true, fullName: true, preferredLocation: true, intent: true },
    });
    const candidateIds = candidateLeads.map((lead) => lead.id);
    const now = new Date();
    const predictions = candidateIds.length
      ? await tx.aiLeadPrediction.findMany({
          where: {
            companyId,
            leadId: { in: candidateIds },
            expiresAt: { gt: now },
            calibrationTier: "VALIDATED",
            conversionProbability: { not: null },
          },
          orderBy: { predictedAt: "desc" },
          take: 500,
          select: { leadId: true, conversionProbability: true, predictedAt: true },
        })
      : [];
    const latestPredictionByLead = new Map<string, number>();
    for (const prediction of predictions) {
      if (!latestPredictionByLead.has(prediction.leadId) && prediction.conversionProbability !== null) {
        latestPredictionByLead.set(prediction.leadId, prediction.conversionProbability);
      }
    }

    let mlSignal: "VALIDATED_ML" | "STAGE8_AI_SCORE" | "CRM_ONLY" = "VALIDATED_ML";
    let scoredLeadIds = [...latestPredictionByLead.entries()]
      .sort((left, right) => right[1] - left[1])
      .map(([leadId]) => leadId);

    if (scoredLeadIds.length === 0 && candidateIds.length) {
      const scores = await tx.aiLeadScore.findMany({
        where: { companyId, leadId: { in: candidateIds } },
        orderBy: [{ scoredAt: "desc" }, { totalScore: "desc" }],
        take: 500,
        select: { leadId: true, totalScore: true },
      });
      const latestScoreByLead = new Map<string, number>();
      for (const score of scores) {
        if (!latestScoreByLead.has(score.leadId)) latestScoreByLead.set(score.leadId, score.totalScore);
      }
      scoredLeadIds = [...latestScoreByLead.entries()]
        .sort((left, right) => right[1] - left[1])
        .map(([leadId]) => leadId);
      mlSignal = scoredLeadIds.length ? "STAGE8_AI_SCORE" : "CRM_ONLY";
    }

    const scheduledHours = historicCampaigns
      .filter((campaign) => campaign.scheduledAt && campaign.sentCount > 0)
      .map((campaign) => toLocalHour(campaign.scheduledAt!, company.timezone))
      .filter((hour): hour is number => hour !== null);
    const hourFrequency = new Map<number, number>();
    for (const hour of scheduledHours) {
      hourFrequency.set(hour, (hourFrequency.get(hour) ?? 0) + 1);
    }
    const recommendedLocalHour =
      [...hourFrequency.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? 10;

    return {
      company,
      statusCounts,
      locationCounts,
      candidateLeads,
      scoredLeadIds: scoredLeadIds.slice(0, 50),
      mlSignal,
      historicCampaignCount: historicCampaigns.length,
      recommendedLocalHour,
    };
  });

  const filterJson = campaignAudienceFilterSchema.parse(
    deriveCampaignAudienceFilter({
      objective,
      statusCounts: crm.statusCounts,
      locationCounts: crm.locationCounts,
      scoredLeadIds: crm.scoredLeadIds,
    })
  );
  const assistantQuestion = [
    "Create a concise, tenant-scoped campaign strategy explanation for an editable SIMULATED-only draft.",
    `Objective: ${objective}`,
    `Channel: ${input.channel}`,
    `CRM status counts: ${JSON.stringify(crm.statusCounts)}`,
    `Candidate count before consent checks: ${crm.candidateLeads.length}`,
    `Scoring signal used: ${crm.mlSignal}`,
    `Tenant timezone: ${crm.company.timezone}`,
    `Historical completed campaigns for this channel: ${crm.historicCampaignCount}`,
    "Do not claim messages were sent. Stage 7 must retain approval and scheduling authority.",
  ].join("\n");
  const assistantResult = await queryManagerAssistant(
    ctx,
    {
      companyId,
      question: assistantQuestion,
      idempotencyKey: input.idempotencyKey ?? undefined,
    },
    headerIdempotencyKey,
    ipAddress
  );
  const aiDecision = getManagerAssistantOutput(assistantResult);
  const preview = await previewCampaignAudience(ctx, {
    companyId,
    channel: input.channel,
    filterJson,
    includeLeads: true,
    includeCustomers: false,
    requireOptIn: true,
    limit: 50,
  });
  const previewLeadIds = preview.items
    .map((item) => item.leadId)
    .filter((id): id is string => id !== null)
    .slice(0, 3);
  const previewLeads = previewLeadIds.length
    ? await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) =>
        tx.lead.findMany({
          where: { companyId, id: { in: previewLeadIds } },
          select: { id: true, fullName: true, preferredLocation: true, intent: true },
        })
      )
    : [];
  const message = buildCampaignMessageDraft(input.channel);
  const personalizations = previewLeads.map((lead) => ({
    leadId: lead.id,
    fullName: lead.fullName,
    maskedContact: preview.items.find((item) => item.leadId === lead.id)?.maskedContact ?? null,
    bodyPreview: renderPersonalizedCampaignMessage(message.bodyPreview, lead),
    ...(message.subject
      ? { subjectPreview: renderPersonalizedCampaignMessage(message.subject, lead) }
      : {}),
  }));
  const objectiveSlug = objective.replace(/\s+/g, " ").trim().slice(0, 100);

  return {
    objective,
    draft: {
      name: `AI: ${objectiveSlug}`.slice(0, 180),
      description: `AI-assisted SIMULATED campaign for: ${objective}`,
      channel: input.channel,
      timezone: crm.company.timezone,
      audience: {
        name: "AI-recommended CRM segment",
        filterJson,
        includeLeads: true,
        includeCustomers: false,
        requireOptIn: true,
      },
      message,
    },
    audience: {
      totalMatched: preview.totalMatched,
      eligibleCount: preview.eligibleCount,
      suppressedCount: preview.suppressedCount,
      mlSignal: crm.mlSignal,
      scoringCandidates: crm.scoredLeadIds.length,
    },
    personalizationExamples: personalizations,
    timing: {
      recommendedLocalHour: crm.recommendedLocalHour,
      timezone: crm.company.timezone,
      historicalCampaignCount: crm.historicCampaignCount,
      explanation:
        crm.historicCampaignCount > 0
          ? "Suggested from tenant-local schedule times in completed same-channel campaigns; simulated history is directional only."
          : "No completed same-channel timing history is available; 10:00 local is a baseline suggestion.",
    },
    followUp: {
      workflowPresetKey: "campaign-lead-follow-up",
      workflowName: "Campaign Lead Follow-up Task",
      delayHours: 24,
      requiresStage7Activation: true,
      sendsCommunications: false,
    },
    aiDecision: {
      agentRunId: aiDecision.runId,
      executionMode: aiDecision.executionMode,
      explanation: aiDecision.explanation,
      citedMetricKeys: aiDecision.citedMetricKeys,
      promptInjectionDetected: aiDecision.promptInjectionDetected,
      messageGenerationMode: "PERSONALIZED_EDITABLE_TEMPLATE",
    },
  };
}

export async function generateCampaignOptimizationRecommendations(
  ctx: AuthContext,
  campaignId: string,
  options?: { companyId?: string; idempotencyKey?: string },
  headerIdempotencyKey?: string | null,
  ipAddress?: string | null
) {
  requirePermission(ctx, "campaigns:manage");
  const companyId = assertSameTenant(ctx, options?.companyId ?? ctx.companyId);
  const metrics = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const campaign = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      select: {
        id: true,
        name: true,
        channel: true,
        status: true,
        totalRecipients: true,
        sentCount: true,
        suppressedRecipients: true,
      },
    });
    if (!campaign) {
      throw new ServiceError("CAMPAIGN_NOT_FOUND", "Campaign not found.", 404);
    }

    const [events, peers] = await Promise.all([
      tx.campaignPerformanceEvent.findMany({
        where: { companyId, campaignId },
        select: { eventType: true },
        take: 1000,
      }),
      tx.campaign.findMany({
        where: {
          companyId,
          channel: campaign.channel,
          status: "COMPLETED",
          id: { not: campaignId },
        },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, sentCount: true },
      }),
    ]);

    const peerIds = peers.map((peer) => peer.id);
    const peerEvents = peerIds.length
      ? await tx.campaignPerformanceEvent.findMany({
          where: {
            companyId,
            campaignId: { in: peerIds },
            eventType: { in: ["OPENED", "CLICKED", "REPLIED"] },
          },
          select: { campaignId: true },
          take: 2000,
        })
      : [];
    const peerEngagement = new Map<string, number>();
    for (const event of peerEvents) {
      peerEngagement.set(event.campaignId, (peerEngagement.get(event.campaignId) ?? 0) + 1);
    }
    const historicalRates = peers
      .filter((peer) => peer.sentCount > 0)
      .map((peer) => (peerEngagement.get(peer.id) ?? 0) / peer.sentCount);
    const currentSuppressed = events.filter((event) => event.eventType === "SUPPRESSED_AT_EXECUTION").length;
    const engagementEvents = events.filter((event) =>
      ["OPENED", "CLICKED", "REPLIED"].includes(event.eventType)
    ).length;

    return {
      campaign,
      events,
      historicalCampaignCount: peers.length,
      historicalEngagementRate:
        historicalRates.length > 0
          ? historicalRates.reduce((sum, rate) => sum + rate, 0) / historicalRates.length
          : null,
      currentSuppressed:
        currentSuppressed > 0 ? currentSuppressed : campaign.suppressedRecipients,
      engagementEvents,
    };
  });
  const recommendationSet = buildCampaignOptimizationRecommendations({
    simulatedSent: metrics.campaign.sentCount,
    suppressed: metrics.currentSuppressed,
    audienceSize: metrics.campaign.totalRecipients,
    engagementEvents: metrics.engagementEvents,
    historicalEngagementRate: metrics.historicalEngagementRate,
  });
  const assistantResult = await queryManagerAssistant(
    ctx,
    {
      companyId,
      question: [
        "Explain these tenant-scoped campaign optimization signals in concise language.",
        `Campaign: ${redactPii(metrics.campaign.name, 120)}`,
        `Channel: ${metrics.campaign.channel}; status: ${metrics.campaign.status}`,
        `SIMULATED recipient count: ${metrics.campaign.sentCount}`,
        `Execution-time suppressions: ${metrics.currentSuppressed}`,
        `Observed engagement events: ${metrics.engagementEvents}`,
        `Same-channel historical engagement rate: ${metrics.historicalEngagementRate ?? "unavailable"}`,
        "Do not describe SIMULATED counts as delivered messages or real-world engagement.",
      ].join("\n"),
      idempotencyKey: options?.idempotencyKey ?? undefined,
    },
    headerIdempotencyKey,
    ipAddress
  );
  const aiDecision = getManagerAssistantOutput(assistantResult);
  const generatedAt = new Date();

  await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const campaign = await tx.campaign.findFirst({
      where: { id: campaignId, companyId },
      select: { status: true, metadataJson: true },
    });
    if (!campaign) {
      throw new ServiceError("CAMPAIGN_NOT_FOUND", "Campaign not found.", 404);
    }
    const currentMetadata = isRecord(campaign.metadataJson) ? campaign.metadataJson : {};
    const aiOptimization = {
      agentRunId: aiDecision.runId,
      executionMode: aiDecision.executionMode,
      explanation: aiDecision.explanation,
      recommendations: recommendationSet.recommendations,
      suppressionRate: recommendationSet.suppressionRate,
      engagementRate: recommendationSet.engagementRate,
      generatedAt: generatedAt.toISOString(),
    };
    await tx.campaign.update({
      where: { id: campaignId },
      data: {
        metadataJson: {
          ...currentMetadata,
          aiOptimization,
        } as Prisma.InputJsonValue,
      },
    });
    await tx.campaignExecutionHistory.create({
      data: {
        companyId,
        campaignId,
        actorUserId: ctx.userId,
        fromStatus: campaign.status,
        toStatus: campaign.status,
        eventType: "AI_OPTIMIZATION_RECOMMENDED",
        notes: [
          aiDecision.explanation,
          ...recommendationSet.recommendations.map(
            (recommendation) => `${recommendation.priority}: ${recommendation.title} - ${recommendation.explanation}`
          ),
        ].join("\n\n").slice(0, 500),
        metadataJson: {
          agentRunId: aiDecision.runId,
          executionMode: aiDecision.executionMode,
          recommendationCount: recommendationSet.recommendations.length,
        },
      },
    });
  });

  return {
    campaignId,
    metrics: {
      simulatedSent: metrics.campaign.sentCount,
      suppressed: metrics.currentSuppressed,
      audienceSize: metrics.campaign.totalRecipients,
      engagementEvents: metrics.engagementEvents,
      historicalEngagementRate: metrics.historicalEngagementRate,
      engagementRate: recommendationSet.engagementRate,
      suppressionRate: recommendationSet.suppressionRate,
      historicalCampaignCount: metrics.historicalCampaignCount,
    },
    recommendations: recommendationSet.recommendations,
    aiDecision: {
      agentRunId: aiDecision.runId,
      executionMode: aiDecision.executionMode,
      explanation: aiDecision.explanation,
      citedMetricKeys: aiDecision.citedMetricKeys,
    },
  };
}
