import { LeadStatus } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { assertCanManageAiAgents } from "@/server/ai-agents/security";
import { buildSanitizedAiAuditMetadata } from "@/server/ai-agents/pii";
import { writeAuditLog } from "@/server/services/audit.service";
import {
  computeLatestSignalAtByLead,
  extractLeakageSafeLeadFeatures,
  isFeatureSnapshotFreshForLead,
  persistLeadFeatureSnapshot,
  DEFAULT_ML_SNAPSHOT_RETENTION_DAYS,
} from "@/server/ml/features";
import { predictLeadConversionWithFallback } from "@/server/ml/ml.service";
import type {
  AtRiskPredictionsQuery,
  BatchPredictInput,
  SnapshotBackfillInput,
} from "@/server/validation/ml";

const HOUR_MS = 60 * 60 * 1000;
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

/**
 * Deterministic, leakage-safe drop-off risk score in [0, 1] using strictly non-PII signals.
 */
export function computeDropOffRiskScore(signals: {
  daysSinceLastInbound: number | null;
  followupsOverdueAtCutoff: number;
  inboundReplies7d: number;
  siteVisitActivityCount: number;
  voiceCallsMissed30d: number;
}): number {
  let risk = 0.25;
  if (signals.daysSinceLastInbound === null) {
    risk += 0.2;
  } else if (signals.daysSinceLastInbound >= 21) {
    risk += 0.35;
  } else if (signals.daysSinceLastInbound >= 10) {
    risk += 0.2;
  } else if (signals.daysSinceLastInbound <= 3) {
    risk -= 0.15;
  }

  risk += Math.min(0.25, signals.followupsOverdueAtCutoff * 0.1);
  risk += Math.min(0.15, signals.voiceCallsMissed30d * 0.05);

  if (signals.inboundReplies7d > 0) risk -= 0.12;
  if (signals.siteVisitActivityCount > 0) risk -= 0.1;

  return Number(Math.max(0.02, Math.min(0.98, risk)).toFixed(3));
}

function resolveSnapshotCutoff(lead: {
  status: LeadStatus;
  createdAt: Date;
  updatedAt: Date;
}): { cutoffAt: Date; labelConverted: boolean | null } {
  const isResolved = RESOLVED_STATUSES.includes(lead.status);
  if (isResolved) {
    const candidate = new Date(lead.updatedAt.getTime() - HOUR_MS);
    const cutoffAt =
      candidate.getTime() >= lead.createdAt.getTime() ? candidate : lead.createdAt;
    return {
      cutoffAt,
      labelConverted: lead.status === "CONVERTED",
    };
  }
  const truncatedNow = new Date();
  truncatedNow.setUTCMinutes(0, 0, 0);
  const cutoffAt =
    truncatedNow.getTime() >= lead.createdAt.getTime() ? truncatedNow : lead.createdAt;
  return { cutoffAt, labelConverted: null };
}

/**
 * Bounded, resumable, idempotent tenant snapshot extraction & labeling batch.
 * Uses strictly point-in-time cutoff timestamps (`<= resolution - 1h` for resolved leads).
 */
export async function runTenantFeatureSnapshotBackfill(
  ctx: AuthContext,
  input: SnapshotBackfillInput,
  ipAddress?: string | null
) {
  const companyId = assertCanManageAiAgents(ctx, input.companyId);
  const safeBatch = Math.max(1, Math.min(100, Math.trunc(input.batchSize)));
  const statusFilter =
    input.mode === "RESOLVED_ONLY"
      ? RESOLVED_STATUSES
      : input.mode === "ACTIVE_ONLY"
        ? ACTIVE_STATUSES
        : undefined;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const whereClause = {
      companyId,
      archivedAt: null,
      ...(statusFilter ? { status: { in: statusFilter } } : {}),
    };

    const [totalEligible, leads] = await Promise.all([
      tx.lead.count({ where: whereClause }),
      tx.lead.findMany({
        where: whereClause,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: input.offset,
        take: safeBatch,
        select: { id: true, status: true, createdAt: true, updatedAt: true },
      }),
    ]);

    let processedCount = 0;
    let labeledPositiveCount = 0;
    let labeledNegativeCount = 0;
    let unlabeledActiveCount = 0;

    for (const lead of leads) {
      const { cutoffAt, labelConverted } = resolveSnapshotCutoff(lead);
      const snapshot = await extractLeakageSafeLeadFeatures(tx, companyId, lead.id, cutoffAt);
      if (!snapshot) continue;
      await persistLeadFeatureSnapshot(tx, snapshot, {
        labelConverted,
        labelHorizonDays: labelConverted !== null ? input.labelHorizonDays : null,
        retentionDays: DEFAULT_ML_SNAPSHOT_RETENTION_DAYS,
      });
      processedCount += 1;
      if (labelConverted === true) labeledPositiveCount += 1;
      else if (labelConverted === false) labeledNegativeCount += 1;
      else unlabeledActiveCount += 1;
    }

    const nextOffset = input.offset + processedCount;
    const remainingCount = Math.max(0, totalEligible - nextOffset);

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "ml.snapshots_backfilled",
        resourceType: "ai_lead_feature_snapshots",
        resourceId: null,
        ipAddress: ipAddress ?? null,
        metadata: buildSanitizedAiAuditMetadata({
          agentType: "LEAD_SCORING",
          outcome: `BACKFILLED_${processedCount}_REMAINING_${remainingCount}_MODE_${input.mode}`,
        }),
      },
      tx
    );

    return {
      companyId,
      mode: input.mode,
      totalEligible,
      processedCount,
      labeledPositiveCount,
      labeledNegativeCount,
      unlabeledActiveCount,
      nextOffset,
      remainingCount,
      complete: remainingCount === 0,
    };
  });
}

/**
 * Bounded batch conversion & drop-off risk prediction runner (capped at 100 leads).
 * Reuses `predictLeadConversionForUser` so active model SHA-256 verification and
 * `DETERMINISTIC_V1` fallback remain strictly enforced.
 */
export async function runTenantBatchLeadPredictions(
  ctx: AuthContext,
  input: BatchPredictInput,
  ipAddress?: string | null
) {
  const companyId = assertCanManageAiAgents(ctx, input.companyId);
  const safeBatch = Math.max(1, Math.min(100, Math.trunc(input.batchSize)));
  const staleCutoff =
    input.onlyStaleHours > 0
      ? new Date(Date.now() - input.onlyStaleHours * HOUR_MS)
      : null;

  const candidateIds = await runInTenantTransaction(
    companyId,
    ctx.role === "SUPER_ADMIN",
    async (tx) => {
      const leads = await tx.lead.findMany({
        where: {
          companyId,
          archivedAt: null,
          status: { in: ACTIVE_STATUSES },
        },
        orderBy: { updatedAt: "desc" },
        take: safeBatch * 2,
        select: { id: true, updatedAt: true },
      });

      if (!staleCutoff || leads.length === 0) {
        return leads.slice(0, safeBatch).map((l) => l.id);
      }

      const [recentPreds, latestSignalByLead] = await Promise.all([
        tx.aiLeadPrediction.findMany({
          where: {
            companyId,
            leadId: { in: leads.map((l) => l.id) },
            predictedAt: { gte: staleCutoff },
          },
          select: {
            leadId: true,
            featureSnapshot: { select: { cutoffAt: true } },
          },
        }),
        computeLatestSignalAtByLead(tx, companyId, leads),
      ]);
      const freshSet = new Set(
        recentPreds
          .filter((prediction) => {
            const latestSignalAt = latestSignalByLead.get(prediction.leadId);
            return (
              latestSignalAt !== undefined &&
              isFeatureSnapshotFreshForLead(prediction.featureSnapshot?.cutoffAt, latestSignalAt)
            );
          })
          .map((prediction) => prediction.leadId)
      );
      return leads
        .filter((l) => !freshSet.has(l.id))
        .slice(0, safeBatch)
        .map((l) => l.id);
    }
  );

  let predictedCount = 0;
  let fallbackCount = 0;
  let failedCount = 0;

  for (const leadId of candidateIds) {
    try {
      const res = await predictLeadConversionWithFallback(ctx, leadId, { companyId });
      await runInTenantTransaction(
        companyId,
        ctx.role === "SUPER_ADMIN",
        async (tx) => {
          const snap = await extractLeakageSafeLeadFeatures(tx, companyId, leadId, new Date());
          if (!snap) return null;
          const risk = computeDropOffRiskScore({
            daysSinceLastInbound: snap.daysSinceLastInbound,
            followupsOverdueAtCutoff: snap.followupsOverdueAtCutoff,
            inboundReplies7d: snap.inboundReplies7d,
            siteVisitActivityCount: snap.siteVisitActivityCount,
            voiceCallsMissed30d: snap.voiceCallsMissed30d,
          });
          await tx.aiLeadPrediction.update({
            where: { id: res.prediction.id },
            data: { dropOffRiskScore: risk },
          });
          return risk;
        }
      );
      predictedCount += 1;
      if (res.fallbackUsed) fallbackCount += 1;
    } catch {
      failedCount += 1;
    }
  }

  await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "ml.predictions_batch_completed",
        resourceType: "ai_lead_predictions",
        resourceId: null,
        ipAddress: ipAddress ?? null,
        metadata: buildSanitizedAiAuditMetadata({
          agentType: "LEAD_SCORING",
          outcome: `PREDICTED_${predictedCount}_FALLBACK_${fallbackCount}_FAILED_${failedCount}`,
        }),
      },
      tx
    );
  });

  return {
    companyId,
    attemptedCount: candidateIds.length,
    predictedCount,
    fallbackCount,
    failedCount,
  };
}

/**
 * Paginated at-risk leads list sorted by latest `dropOffRiskScore` DESC.
 * Strict RBAC: SALES_REP sees ONLY their assigned leads. No phone/email/notes exposed.
 */
export async function listAtRiskLeadPredictions(
  ctx: AuthContext,
  query: AtRiskPredictionsQuery
) {
  requirePermission(ctx, "ai_agents:assist");
  const companyId = assertSameTenant(ctx, query.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const skip = (query.page - 1) * query.limit;
    const predWhere = {
      companyId,
      dropOffRiskScore: { gte: query.minRisk },
      lead: {
        archivedAt: null,
        status: { in: ACTIVE_STATUSES },
        ...(ctx.role === "SALES_REP" ? { assignedToUserId: ctx.userId } : {}),
      },
    };

    const rows = await tx.aiLeadPrediction.findMany({
      where: predWhere,
      orderBy: [{ predictedAt: "desc" }],
      take: 500,
      select: {
        id: true,
        leadId: true,
        scoringEngine: true,
        conversionProbability: true,
        confidenceLow: true,
        confidenceHigh: true,
        calibrationTier: true,
        priorityBand: true,
        dropOffRiskScore: true,
        explanationSummary: true,
        predictedAt: true,
        lead: {
          select: {
            id: true,
            fullName: true,
            status: true,
            source: true,
            priority: true,
            preferredLocation: true,
            assignedToUser: {
              select: { id: true, fullName: true },
            },
          },
        },
      },
    });

    // Deduplicate to latest prediction per lead, then sort by drop-off risk DESC
    const latestByLead = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      if (!latestByLead.has(r.leadId)) {
        latestByLead.set(r.leadId, r);
      }
    }
    const sorted = Array.from(latestByLead.values()).sort(
      (a, b) => (b.dropOffRiskScore ?? 0) - (a.dropOffRiskScore ?? 0)
    );

    return {
      companyId,
      page: query.page,
      limit: query.limit,
      total: sorted.length,
      items: sorted.slice(skip, skip + query.limit),
    };
  });
}
