import { CommunicationChannel, Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { queryManagerAssistant } from "@/server/services/ai-agent.service";

const MAX_CAMPAIGN_ANALYTICS_SCAN = 200;

type AnalyticsQuery = {
  companyId?: string;
  from?: string;
  to?: string;
  channel?: CommunicationChannel;
  status?: string;
  campaignId?: string;
  page?: number;
  limit?: number;
  compareIds?: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rate(numerator: number, denominator: number): number {
  return denominator > 0 ? Number((numerator / denominator).toFixed(4)) : 0;
}

function explicitAmount(metadata: unknown, keys: string[]): number | null {
  if (!isRecord(metadata)) return null;
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function inRangeQuery(from?: string, to?: string) {
  const createdAt: { gte?: Date; lte?: Date } = {};
  if (from) createdAt.gte = new Date(from);
  if (to) createdAt.lte = new Date(to);
  return Object.keys(createdAt).length ? createdAt : undefined;
}

export async function getCampaignAnalytics(ctx: AuthContext, input: AnalyticsQuery) {
  requirePermission(ctx, "campaigns:manage");
  requirePermission(ctx, "reports:read");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const createdAt = inRangeQuery(input.from, input.to);
  const page = Math.max(1, Math.trunc(input.page ?? 1));
  const limit = Math.max(1, Math.min(MAX_CAMPAIGN_ANALYTICS_SCAN, Math.trunc(input.limit ?? 25)));

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const campaignWhere: Prisma.CampaignWhereInput = {
      companyId,
      ...(createdAt ? { createdAt } : {}),
      ...(input.channel ? { channel: input.channel } : {}),
      ...(input.status ? { status: input.status as Prisma.EnumCampaignStatusFilter } : {}),
      ...(input.campaignId ? { id: input.campaignId } : {}),
    };
    const [totalMatching, campaigns] = await Promise.all([
      tx.campaign.count({ where: campaignWhere }),
      tx.campaign.findMany({
        where: campaignWhere,
        orderBy: { createdAt: "desc" },
        take: MAX_CAMPAIGN_ANALYTICS_SCAN,
        include: {
          audiences: true,
          recipients: {
            select: {
              id: true,
              leadId: true,
              status: true,
              processedAt: true,
              createdAt: true,
            },
          },
          performanceEvents: {
            where: createdAt ? { occurredAt: createdAt } : undefined,
            orderBy: { occurredAt: "asc" },
            select: { eventType: true, occurredAt: true, metadataJson: true, recipientId: true },
          },
        },
      }),
    ]);

    const campaignIds = campaigns.map((campaign) => campaign.id);
    const leadIds = [
      ...new Set(
        campaigns
          .flatMap((campaign) => campaign.recipients)
          .map((recipient) => recipient.leadId)
          .filter((id): id is string => Boolean(id))
      ),
    ];

    const [convertedLeads, appointments] = await Promise.all([
      leadIds.length
        ? tx.lead.findMany({
            where: {
              companyId,
              id: { in: leadIds },
              status: "CONVERTED",
              convertedAt: { ...(input.from ? { gte: new Date(input.from) } : {}), ...(input.to ? { lte: new Date(input.to) } : {}) },
            },
            select: { id: true, convertedAt: true },
          })
        : [],
      leadIds.length
        ? tx.appointment.findMany({
            where: {
              companyId,
              leadId: { in: leadIds },
              ...(input.from || input.to
                ? {
                    createdAt: {
                      ...(input.from ? { gte: new Date(input.from) } : {}),
                      ...(input.to ? { lte: new Date(input.to) } : {}),
                    },
                  }
                : {}),
            },
            select: { id: true, leadId: true, appointmentType: true, status: true, completedAt: true, createdAt: true },
          })
        : [],
    ]);

    const convertedByLead = new Map(
      convertedLeads.map((lead) => [lead.id, lead.convertedAt])
    );

    const statusCounts: Record<string, number> = {};
    const channelRows: Record<CommunicationChannel, { campaigns: number; recipients: number; reached: number; delivered: number; opened: number; clicked: number; responded: number; suppressed: number; conversions: number }> =
      {
        WHATSAPP: { campaigns: 0, recipients: 0, reached: 0, delivered: 0, opened: 0, clicked: 0, responded: 0, suppressed: 0, conversions: 0 },
        EMAIL: { campaigns: 0, recipients: 0, reached: 0, delivered: 0, opened: 0, clicked: 0, responded: 0, suppressed: 0, conversions: 0 },
        VOICE: { campaigns: 0, recipients: 0, reached: 0, delivered: 0, opened: 0, clicked: 0, responded: 0, suppressed: 0, conversions: 0 },
      };
    const trend = new Map<string, { date: string; campaigns: number; reached: number; opened: number; clicked: number; responded: number }>();
    const campaignRows = [];

    for (const campaign of campaigns) {
      statusCounts[campaign.status] = (statusCounts[campaign.status] ?? 0) + 1;
      const eventTypes = campaign.performanceEvents.map((event) => event.eventType);
      const opened = eventTypes.filter((type) => type === "OPENED").length;
      const clicked = eventTypes.filter((type) => type === "CLICKED").length;
      const responded = eventTypes.filter((type) => type === "REPLIED").length;
      const recipientLeadIds = campaign.recipients.map((recipient) => recipient.leadId).filter((id): id is string => Boolean(id));
      const converted = recipientLeadIds.filter((leadId) => {
        const convertedAt = convertedByLead.get(leadId);
        return Boolean(convertedAt && convertedAt >= campaign.createdAt);
      }).length;

      channelRows[campaign.channel].campaigns += 1;
      channelRows[campaign.channel].recipients += campaign.totalRecipients;
      channelRows[campaign.channel].reached += campaign.sentCount;
      channelRows[campaign.channel].delivered += campaign.deliveredCount;
      channelRows[campaign.channel].opened += opened;
      channelRows[campaign.channel].clicked += clicked;
      channelRows[campaign.channel].responded += responded + campaign.repliedCount;
      channelRows[campaign.channel].suppressed += campaign.suppressedRecipients;
      channelRows[campaign.channel].conversions += recipientLeadIds.length
        ? recipientLeadIds.filter((leadId) => {
            const convertedAt = convertedByLead.get(leadId);
            return Boolean(convertedAt && convertedAt >= campaign.createdAt);
          }).length
        : 0;

      const key = dateKey(campaign.createdAt);
      const day = trend.get(key) ?? { date: key, campaigns: 0, reached: 0, opened: 0, clicked: 0, responded: 0 };
      day.campaigns += 1;
      day.reached += campaign.sentCount;
      day.opened += opened;
      day.clicked += clicked;
      day.responded += responded + campaign.repliedCount;
      trend.set(key, day);

      const campaignAppointments = appointments.filter((appointment) =>
        appointment.leadId &&
        recipientLeadIds.includes(appointment.leadId) &&
        appointment.createdAt >= campaign.createdAt
      );
      const completedSiteVisits = campaignAppointments.filter(
        (appointment) => appointment.appointmentType === "PROPERTY_SITE_VISIT" && appointment.status === "COMPLETED"
      ).length;

      const cost = explicitAmount(campaign.metadataJson, ["cost", "campaignCost", "spend"]);
      const revenue = explicitAmount(campaign.metadataJson, ["revenue", "conversionRevenue", "attributedRevenue"]);
      const roi = cost !== null && cost > 0 && revenue !== null ? Number(((revenue - cost) / cost).toFixed(4)) : null;

      campaignRows.push({
        id: campaign.id,
        name: campaign.name,
        channel: campaign.channel,
        status: campaign.status,
        createdAt: campaign.createdAt,
        scheduledAt: campaign.scheduledAt,
        recipients: campaign.totalRecipients,
        reached: campaign.sentCount,
        delivered: campaign.deliveredCount,
        opened,
        clicked,
        responded: responded + campaign.repliedCount,
        suppressed: campaign.suppressedRecipients,
        failed: campaign.failedCount,
        conversions: converted,
        conversionRate: rate(converted, campaign.sentCount),
        engagementRate: rate(opened + clicked + responded, campaign.sentCount),
        appointments: campaignAppointments.length,
        completedSiteVisits,
        cost,
        revenue,
        roi,
        costAndRoiAvailable: cost !== null || revenue !== null,
      });
    }

    const audienceRows = campaigns.flatMap((campaign) =>
      campaign.audiences.map((audience) => {
        const audienceRecipients = campaign.recipients.length;
        const eventTypes = campaign.performanceEvents.map((event) => event.eventType);
        const recipientLeadIds = campaign.recipients.map((recipient) => recipient.leadId).filter((id): id is string => Boolean(id));
        const conversions = recipientLeadIds.filter((leadId) => {
          const convertedAt = convertedByLead.get(leadId);
          return Boolean(convertedAt && convertedAt >= campaign.createdAt);
        }).length;
        return {
          campaignId: campaign.id,
          campaignName: campaign.name,
          channel: campaign.channel,
          segmentName: audience.name,
          filterJson: audience.filterJson,
          recipients: audienceRecipients,
          reached: campaign.sentCount,
          opened: eventTypes.filter((type) => type === "OPENED").length,
          clicked: eventTypes.filter((type) => type === "CLICKED").length,
          responded: eventTypes.filter((type) => type === "REPLIED").length + campaign.repliedCount,
          conversions,
          conversionRate: rate(conversions, campaign.sentCount),
        };
      })
    );

    const totals = campaignRows.reduce(
      (acc, row) => {
        acc.recipients += row.recipients;
        acc.reached += row.reached;
        acc.delivered += row.delivered;
        acc.opened += row.opened;
        acc.clicked += row.clicked;
        acc.responded += row.responded;
        acc.conversions += row.conversions;
        acc.appointments += row.appointments;
        acc.completedSiteVisits += row.completedSiteVisits;
        acc.suppressed += row.suppressed;
        acc.failedExecutions += row.failed;
        return acc;
      },
      { recipients: 0, reached: 0, delivered: 0, opened: 0, clicked: 0, responded: 0, conversions: 0, appointments: 0, completedSiteVisits: 0, suppressed: 0, failedExecutions: 0 }
    );

    const compareCampaignIds = [...new Set(input.compareIds ?? [])].filter((id) => campaignIds.includes(id));
    const comparisons = campaignRows.filter((campaign) => compareCampaignIds.includes(campaign.id));

    const skip = (page - 1) * limit;
    const paginatedCampaigns = campaignRows.slice(skip, skip + limit);
    const totalPages = Math.max(1, Math.ceil(campaignRows.length / limit));

    return {
      mode: "SIMULATED",
      range: { from: input.from ?? null, to: input.to ?? null },
      pagination: {
        page,
        limit,
        total: campaignRows.length,
        totalMatching,
        totalPages,
        truncated: totalMatching > MAX_CAMPAIGN_ANALYTICS_SCAN,
      },
      totals: {
        campaigns: campaigns.length,
        active: statusCounts.RUNNING ?? 0,
        scheduled: statusCounts.SCHEDULED ?? 0,
        completed: statusCounts.COMPLETED ?? 0,
        paused: statusCounts.PAUSED ?? 0,
        failed: statusCounts.FAILED ?? 0,
        ...totals,
        engagementRate: rate(totals.opened + totals.clicked + totals.responded, totals.reached),
        conversionRate: rate(totals.conversions, totals.reached),
      },
      statusCounts,
      channelPerformance: Object.entries(channelRows).map(([channel, row]) => ({
        channel,
        ...row,
        engagementRate: rate(row.opened + row.clicked + row.responded, row.reached),
        conversionRate: rate(row.conversions, row.reached),
      })),
      trend: [...trend.values()].sort((left, right) => left.date.localeCompare(right.date)),
      campaigns: paginatedCampaigns,
      audienceSegments: audienceRows,
      comparisons,
      reliability: {
        communication: "SIMULATED",
        deliveryMetrics: "Campaign deliveredCount is reported only when explicitly recorded; no live provider delivery is inferred.",
        conversionMetrics: "Lead conversions and appointments are attributed only by tenant campaign recipient lead IDs and event timing.",
        costAndRoi: "Cost and ROI are omitted unless numeric campaign metadata explicitly supplies cost and revenue.",
      },
    };
  });
}

export async function getCampaignAnalyticsDetail(ctx: AuthContext, campaignId: string, input: AnalyticsQuery) {
  const report = await getCampaignAnalytics(ctx, { ...input, campaignId });
  const campaign = report.campaigns[0];
  if (!campaign) {
    throw new ServiceError("CAMPAIGN_NOT_FOUND", "Campaign not found.", 404);
  }
  return { ...report, campaign };
}

export async function getCampaignAnalyticsInsights(
  ctx: AuthContext,
  campaignId: string | undefined,
  input: AnalyticsQuery,
  headerIdempotencyKey?: string | null,
  ipAddress?: string | null
) {
  requirePermission(ctx, "ai_agents:insights");
  const report = campaignId
    ? await getCampaignAnalyticsDetail(ctx, campaignId, input)
    : await getCampaignAnalytics(ctx, input);

  const result = await queryManagerAssistant(
    ctx,
    {
      companyId: assertSameTenant(ctx, input.companyId ?? ctx.companyId),
      question: [
        "Analyze the following tenant campaign analytics and provide concise improvements.",
        "Do not claim delivery, revenue, conversion or ROI unless the data explicitly provides it.",
        "Keep all communication labels as SIMULATED.",
        `Totals: ${JSON.stringify(report.totals)}`,
        `Channel performance: ${JSON.stringify(report.channelPerformance)}`,
        `Campaign rows: ${JSON.stringify(report.campaigns.slice(0, 20))}`,
        "Identify trends, underperforming channels or segments, and concrete next experiments.",
      ].join("\n"),
    },
    headerIdempotencyKey,
    ipAddress
  );

  const run = "assistant" in result ? null : result.run;
  const output = "assistant" in result ? result.assistant : run?.outputJson;
  const answer =
    isRecord(output) && typeof output.answer === "string"
      ? output.answer
      : "Insufficient AI output; use the available metrics and reliability labels below.";

  const successful = report.campaigns
    .filter((campaign) => campaign.conversionRate > 0 || campaign.engagementRate > 0)
    .sort((left, right) => right.conversionRate - left.conversionRate || right.engagementRate - left.engagementRate)
    .slice(0, 3);
  const underperforming = report.campaigns
    .filter((campaign) => campaign.reached > 0)
    .sort((left, right) => left.engagementRate - right.engagementRate)
    .slice(0, 3);

  return {
    report,
    aiDecision: {
      agentRunId: "runId" in result ? result.runId : result.run.id,
      executionMode:
        isRecord(output) && typeof output.execution_mode === "string"
          ? output.execution_mode
          : "DETERMINISTIC_FALLBACK",
      explanation: answer,
    },
    highlights: {
      successful,
      underperforming,
      opportunities: underperforming.length
        ? underperforming.map((campaign) => ({
            campaignId: campaign.id,
            suggestion: "Test a smaller, consent-verified segment and compare engagement before another SIMULATED batch.",
          }))
        : [],
    },
  };
}
