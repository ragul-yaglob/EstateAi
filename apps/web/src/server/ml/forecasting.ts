import { AiPredictionCalibration, LeadStatus, Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext } from "@/server/security/rbac";
import { assertCanQueryManagerInsights } from "@/server/ai-agents/security";
import { buildSanitizedAiAuditMetadata } from "@/server/ai-agents/pii";
import { writeAuditLog } from "@/server/services/audit.service";
import {
  DEFAULT_ML_FORECAST_RETENTION_DAYS,
  resolveMlRetentionExpiry,
} from "@/server/ml/features";
import type { GenerateForecastInput } from "@/server/validation/ml";

export const FORECAST_MODEL_FAMILY = "FORECAST_BASELINE_V1" as const;
export const MIN_RESOLVED_FORECAST_SAMPLES = 30;
export const MAX_FORECAST_LEAD_SCAN = 5000;

const RESOLVED_STATUSES: LeadStatus[] = ["CONVERTED", "LOST"];
const ACTIVE_STATUSES: LeadStatus[] = [
  "NEW",
  "CONTACTED",
  "INTERESTED",
  "QUALIFIED",
  "SITE_VISIT",
  "NEGOTIATION",
  "FOLLOW_UP",
];

export interface WilsonInterval {
  rate: number | null;
  low: number | null;
  high: number | null;
}

export interface SourcePerformanceRow {
  source: string;
  totalLeads: number;
  resolvedLeads: number;
  convertedLeads: number;
  lostLeads: number;
  activeLeads: number;
  conversionRate: number | null;
  ciLow: number | null;
  ciHigh: number | null;
}

export interface RepPerformanceRow {
  userId: string;
  fullName: string;
  role: string;
  totalLeads: number;
  resolvedLeads: number;
  convertedLeads: number;
  activeLeads: number;
  conversionRate: number | null;
}

/**
 * Computes a safe Wilson score confidence interval for binomial proportions.
 * Never returns NaN or values outside [0, 1].
 */
export function wilsonScoreInterval(
  successes: number,
  total: number,
  z = 1.96
): WilsonInterval {
  if (!Number.isFinite(total) || total <= 0) {
    return { rate: null, low: null, high: null };
  }
  const safeSuccess = Math.max(0, Math.min(total, successes));
  const p = safeSuccess / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const halfWidth =
    (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;

  return {
    rate: Number(p.toFixed(4)),
    low: Number(Math.max(0, center - halfWidth).toFixed(4)),
    high: Number(Math.min(1, center + halfWidth).toFixed(4)),
  };
}

function buildSourceBreakdown(
  leads: Array<{ source: string; status: LeadStatus }>
): SourcePerformanceRow[] {
  const buckets = new Map<
    string,
    { total: number; converted: number; lost: number; active: number }
  >();

  for (const lead of leads) {
    const cur = buckets.get(lead.source) ?? {
      total: 0,
      converted: 0,
      lost: 0,
      active: 0,
    };
    cur.total += 1;
    if (lead.status === "CONVERTED") cur.converted += 1;
    else if (lead.status === "LOST") cur.lost += 1;
    else cur.active += 1;
    buckets.set(lead.source, cur);
  }

  return Array.from(buckets.entries())
    .map(([source, b]) => {
      const resolved = b.converted + b.lost;
      const ci = wilsonScoreInterval(b.converted, resolved);
      return {
        source,
        totalLeads: b.total,
        resolvedLeads: resolved,
        convertedLeads: b.converted,
        lostLeads: b.lost,
        activeLeads: b.active,
        conversionRate: ci.rate,
        ciLow: ci.low,
        ciHigh: ci.high,
      };
    })
    .sort((a, b) => b.totalLeads - a.totalLeads);
}

function buildRepBreakdown(
  leads: Array<{
    status: LeadStatus;
    assignedToUser: { id: string; fullName: string; role: string } | null;
  }>
): RepPerformanceRow[] {
  const buckets = new Map<
    string,
    {
      userId: string;
      fullName: string;
      role: string;
      total: number;
      converted: number;
      lost: number;
      active: number;
    }
  >();

  for (const lead of leads) {
    const user = lead.assignedToUser;
    if (!user) continue;
    const cur = buckets.get(user.id) ?? {
      userId: user.id,
      fullName: user.fullName,
      role: user.role,
      total: 0,
      converted: 0,
      lost: 0,
      active: 0,
    };
    cur.total += 1;
    if (lead.status === "CONVERTED") cur.converted += 1;
    else if (lead.status === "LOST") cur.lost += 1;
    else cur.active += 1;
    buckets.set(user.id, cur);
  }

  return Array.from(buckets.values())
    .map((b) => {
      const resolved = b.converted + b.lost;
      return {
        userId: b.userId,
        fullName: b.fullName,
        role: b.role,
        totalLeads: b.total,
        resolvedLeads: resolved,
        convertedLeads: b.converted,
        activeLeads: b.active,
        conversionRate: resolved > 0 ? Number((b.converted / resolved).toFixed(4)) : null,
      };
    })
    .sort((a, b) => b.convertedLeads - a.convertedLeads || b.totalLeads - a.totalLeads)
    .slice(0, 20);
}

export function computeForecastProjection(params: {
  horizonDays: number;
  resolvedCount: number;
  convertedCount: number;
  activePipelineCount: number;
}): {
  calibrationTier: AiPredictionCalibration;
  predictedConversions: number | null;
  lowerBound: number | null;
  upperBound: number | null;
  historicalConversionRate: number | null;
  summary: string;
} {
  const ci = wilsonScoreInterval(params.convertedCount, params.resolvedCount);

  if (params.resolvedCount < MIN_RESOLVED_FORECAST_SAMPLES || ci.rate === null || ci.low === null || ci.high === null) {
    return {
      calibrationTier: "INSUFFICIENT_DATA",
      predictedConversions: null,
      lowerBound: null,
      upperBound: null,
      historicalConversionRate: ci.rate,
      summary: `Insufficient resolved history (${params.resolvedCount}/${MIN_RESOLVED_FORECAST_SAMPLES} required) for a calibrated ${params.horizonDays}-day forecast.`,
    };
  }

  // Horizon maturity factor aligned to DB CHECK constraint (7, 30, 90 days)
  const maturityFactor =
    params.horizonDays <= 7 ? 0.2 : params.horizonDays <= 30 ? 0.55 : 1.0;
  const effectivePipeline = params.activePipelineCount * maturityFactor;

  const predicted = Number((effectivePipeline * ci.rate).toFixed(2));
  const lower = Number((effectivePipeline * ci.low).toFixed(2));
  const upper = Number((effectivePipeline * ci.high).toFixed(2));

  const tier: AiPredictionCalibration =
    params.resolvedCount >= 120 ? "VALIDATED" : "PRELIMINARY";

  return {
    calibrationTier: tier,
    predictedConversions: predicted,
    lowerBound: lower,
    upperBound: upper,
    historicalConversionRate: ci.rate,
    summary: `${tier} ${params.horizonDays}-day projection across ${params.activePipelineCount} active leads using ${params.resolvedCount} resolved leads (historical rate ${(ci.rate * 100).toFixed(1)}%).`,
  };
}

/**
 * Generates and persists tenant-isolated 30/60/90-day baseline conversion forecasts
 * into `ai_sales_forecasts` using Wilson confidence bounds and honest INSUFFICIENT_DATA gates.
 */
export async function generateTenantSalesForecast(
  ctx: AuthContext,
  input: GenerateForecastInput,
  ipAddress?: string | null
) {
  const companyId = assertCanQueryManagerInsights(ctx, input.companyId);
  const now = new Date();
  const expiresAt = resolveMlRetentionExpiry(now, DEFAULT_ML_FORECAST_RETENTION_DAYS);
  const uniqueHorizons = Array.from(new Set(input.horizons)).sort((a, b) => a - b);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const leads = await tx.lead.findMany({
      where: { companyId, archivedAt: null },
      orderBy: { createdAt: "desc" },
      take: MAX_FORECAST_LEAD_SCAN,
      select: {
        source: true,
        status: true,
        assignedToUser: {
          select: { id: true, fullName: true, role: true },
        },
      },
    });

    const resolvedLeads = leads.filter((l) => RESOLVED_STATUSES.includes(l.status));
    const convertedCount = resolvedLeads.filter((l) => l.status === "CONVERTED").length;
    const lostCount = resolvedLeads.filter((l) => l.status === "LOST").length;
    const activePipelineCount = leads.filter((l) => ACTIVE_STATUSES.includes(l.status)).length;

    const sourceBreakdown = buildSourceBreakdown(leads);
    const repBreakdown = buildRepBreakdown(leads);

    const createdForecasts = [];
    for (const horizonDays of uniqueHorizons) {
      const proj = computeForecastProjection({
        horizonDays,
        resolvedCount: resolvedLeads.length,
        convertedCount,
        activePipelineCount,
      });

      const saved = await tx.aiSalesForecast.create({
        data: {
          companyId,
          horizonDays,
          modelFamily: FORECAST_MODEL_FAMILY,
          calibrationTier: proj.calibrationTier,
          predictedConversions: proj.predictedConversions,
          lowerBound: proj.lowerBound,
          upperBound: proj.upperBound,
          historicalConversionRate: proj.historicalConversionRate,
          sampleLeadCount: resolvedLeads.length,
          sourceBreakdownJson: sourceBreakdown as unknown as Prisma.InputJsonValue,
          summary: proj.summary,
          generatedAt: now,
          expiresAt,
        },
      });
      createdForecasts.push(saved);
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "ml.forecast_generated",
        resourceType: "ai_sales_forecasts",
        resourceId: createdForecasts[0]?.id ?? null,
        ipAddress: ipAddress ?? null,
        metadata: buildSanitizedAiAuditMetadata({
          agentType: "SALES_INTELLIGENCE",
          outcome: `GENERATED_${uniqueHorizons.join("_")}_RESOLVED_${resolvedLeads.length}_ACTIVE_${activePipelineCount}`,
        }),
      },
      tx
    );

    return {
      companyId,
      generatedAt: now.toISOString(),
      totals: {
        totalLeadsScanned: leads.length,
        resolvedLeads: resolvedLeads.length,
        convertedLeads: convertedCount,
        lostLeads: lostCount,
        activePipelineLeads: activePipelineCount,
        minResolvedRequired: MIN_RESOLVED_FORECAST_SAMPLES,
      },
      forecasts: createdForecasts,
      sourceBreakdown,
      repBreakdown,
    };
  });
}

/**
 * Fetches latest persisted tenant sales forecasts and live non-PII source/rep breakdowns.
 */
export async function getTenantSalesForecasts(
  ctx: AuthContext,
  targetCompanyId?: string,
  horizonDays?: number
) {
  const companyId = assertCanQueryManagerInsights(ctx, targetCompanyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const horizons = horizonDays ? [horizonDays] : [7, 30, 90];
    const latestForecasts = [];

    for (const h of horizons) {
      const row = await tx.aiSalesForecast.findFirst({
        where: { companyId, horizonDays: h },
        orderBy: { generatedAt: "desc" },
      });
      if (row) latestForecasts.push(row);
    }

    const leads = await tx.lead.findMany({
      where: { companyId, archivedAt: null },
      orderBy: { createdAt: "desc" },
      take: MAX_FORECAST_LEAD_SCAN,
      select: {
        source: true,
        status: true,
        assignedToUser: {
          select: { id: true, fullName: true, role: true },
        },
      },
    });

    const resolvedLeads = leads.filter((l) => RESOLVED_STATUSES.includes(l.status));
    const convertedCount = resolvedLeads.filter((l) => l.status === "CONVERTED").length;
    const lostCount = resolvedLeads.filter((l) => l.status === "LOST").length;
    const activePipelineCount = leads.filter((l) => ACTIVE_STATUSES.includes(l.status)).length;

    return {
      companyId,
      totals: {
        totalLeadsScanned: leads.length,
        resolvedLeads: resolvedLeads.length,
        convertedLeads: convertedCount,
        lostLeads: lostCount,
        activePipelineLeads: activePipelineCount,
        minResolvedRequired: MIN_RESOLVED_FORECAST_SAMPLES,
      },
      forecasts: latestForecasts,
      sourceBreakdown: buildSourceBreakdown(leads),
      repBreakdown: buildRepBreakdown(leads),
    };
  });
}
