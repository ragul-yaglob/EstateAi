import { runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext } from "@/server/security/rbac";
import { assertCanQueryManagerInsights } from "@/server/ai-agents/security";
import { getActiveModelVersion, listTenantModelVersions } from "@/server/ml/model-registry";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_MONITORING_SAMPLE = 2000;

export interface PsiDriftResult {
  featureName: string;
  psi: number | null;
  status: "STABLE" | "MODERATE_SHIFT" | "HIGH_SHIFT" | "INSUFFICIENT_DATA";
  baselineCount: number;
  currentCount: number;
}

export interface MonitoringAlert {
  code: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  message: string;
}

/**
 * Pure Population Stability Index (PSI) for categorical/bucketed distributions.
 * Returns INSUFFICIENT_DATA when either window has < 20 samples.
 */
export function computePsi(
  featureName: string,
  baselineCounts: Record<string, number>,
  currentCounts: Record<string, number>,
  minSamples = 20
): PsiDriftResult {
  const baselineTotal = Object.values(baselineCounts).reduce((a, b) => a + b, 0);
  const currentTotal = Object.values(currentCounts).reduce((a, b) => a + b, 0);

  if (baselineTotal < minSamples || currentTotal < minSamples) {
    return {
      featureName,
      psi: null,
      status: "INSUFFICIENT_DATA",
      baselineCount: baselineTotal,
      currentCount: currentTotal,
    };
  }

  const keys = Array.from(
    new Set([...Object.keys(baselineCounts), ...Object.keys(currentCounts)])
  );
  const eps = 0.0001;
  let psi = 0;

  for (const key of keys) {
    const pBase = Math.max(eps, (baselineCounts[key] ?? 0) / baselineTotal);
    const pCurr = Math.max(eps, (currentCounts[key] ?? 0) / currentTotal);
    psi += (pCurr - pBase) * Math.log(pCurr / pBase);
  }

  const rounded = Number(Math.max(0, psi).toFixed(4));
  const status: PsiDriftResult["status"] =
    rounded >= 0.25 ? "HIGH_SHIFT" : rounded >= 0.1 ? "MODERATE_SHIFT" : "STABLE";

  return {
    featureName,
    psi: rounded,
    status,
    baselineCount: baselineTotal,
    currentCount: currentTotal,
  };
}

function tallyCategory(
  rows: Array<Record<string, string | null>>,
  field: string
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const key = row[field] ?? "UNSPECIFIED";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

function extractNumericMetric(
  metrics: Record<string, unknown>,
  camelKey: string,
  snakeKey: string
): number | null {
  const raw = metrics[camelKey] ?? metrics[snakeKey];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

/**
 * Returns live tenant-isolated ML health, calibration, prediction distribution,
 * embedding coverage, drift flags, and DETERMINISTIC_V1 vs ML_CONVERSION_V1 comparison.
 * Never fabricates missing metrics.
 */
export async function getTenantMlMonitoringSummary(
  ctx: AuthContext,
  targetCompanyId?: string
) {
  const companyId = assertCanQueryManagerInsights(ctx, targetCompanyId);
  const now = new Date();
  const since7d = new Date(now.getTime() - 7 * DAY_MS);
  const since30d = new Date(now.getTime() - 30 * DAY_MS);

  const dbSummary = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const predictionWindow30d = { companyId, predictedAt: { gte: since30d, lte: now } };
    const predictionWindow7d = { companyId, predictedAt: { gte: since7d, lte: now } };
    const fallbackPrediction = {
      OR: [
        { conversionProbability: null },
        { calibrationTier: "INSUFFICIENT_DATA" as const },
        { scoringEngine: { not: "ML_CONVERSION_V1" } },
      ],
    };

    const [
      activeModel,
      allModels,
      preds30d,
      detScores30d,
      labeledSnaps,
      recentSnaps,
      embVersions,
      predictionCount30d,
      fallbackCount30d,
      predictionCount7d,
      fallbackCount7d,
      highDropOffCount30d,
      labeledSnapshotCount,
      recentSnapshotCount30d,
    ] = await Promise.all([
      getActiveModelVersion(tx, companyId, "lead_conversion"),
      listTenantModelVersions(tx, companyId, "lead_conversion"),
      tx.aiLeadPrediction.findMany({
        where: predictionWindow30d,
        orderBy: { predictedAt: "desc" },
        take: MAX_MONITORING_SAMPLE,
        select: {
          leadId: true,
          scoringEngine: true,
          conversionProbability: true,
          calibrationTier: true,
          priorityBand: true,
          dropOffRiskScore: true,
          predictedAt: true,
        },
      }),
      tx.aiLeadScore.findMany({
        where: {
          companyId,
          scoringEngine: "DETERMINISTIC_V1",
          scoredAt: { gte: since30d, lte: now },
        },
        orderBy: { scoredAt: "desc" },
        take: MAX_MONITORING_SAMPLE,
        select: { leadId: true, totalScore: true, scoredAt: true },
      }),
      tx.aiLeadFeatureSnapshot.findMany({
        where: { companyId, labelConverted: { not: null } },
        orderBy: { cutoffAt: "desc" },
        take: 1000,
        select: { leadSource: true, budgetMidpointBucket: true },
      }),
      tx.aiLeadFeatureSnapshot.findMany({
        where: { companyId, createdAt: { gte: since30d, lte: now } },
        orderBy: { createdAt: "desc" },
        take: 1000,
        select: { leadSource: true, budgetMidpointBucket: true },
      }),
      tx.aiEmbeddingVersion.findMany({
        where: { companyId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          scope: true,
          modelName: true,
          versionTag: true,
          status: true,
          isActive: true,
          expectedCount: true,
          completedCount: true,
          failedCount: true,
          activatedAt: true,
          updatedAt: true,
        },
      }),
      tx.aiLeadPrediction.count({ where: predictionWindow30d }),
      tx.aiLeadPrediction.count({
        where: { ...predictionWindow30d, ...fallbackPrediction },
      }),
      tx.aiLeadPrediction.count({ where: predictionWindow7d }),
      tx.aiLeadPrediction.count({
        where: { ...predictionWindow7d, ...fallbackPrediction },
      }),
      tx.aiLeadPrediction.count({
        where: {
          ...predictionWindow30d,
          dropOffRiskScore: { gte: 0.7 },
        },
      }),
      tx.aiLeadFeatureSnapshot.count({
        where: { companyId, labelConverted: { not: null } },
      }),
      tx.aiLeadFeatureSnapshot.count({
        where: { companyId, createdAt: { gte: since30d, lte: now } },
      }),
    ]);

      const total30d = predictionCount30d;
      const fallback30d = fallbackCount30d;
      const total7d = predictionCount7d;
      const fallback7d = fallbackCount7d;

      // Prediction probability histogram (only non-null ML probabilities)
      const histLabels = ["0-20%", "20-40%", "40-60%", "60-80%", "80-100%"];
      const histCounts = [0, 0, 0, 0, 0];
      let probSum = 0;
      let probCount = 0;

      const latestMlByLead = new Map<string, number>();
      for (const p of preds30d) {
        if (typeof p.conversionProbability === "number") {
          const clamped = Math.max(0, Math.min(1, p.conversionProbability));
          const idx = Math.min(4, Math.floor(clamped * 5));
          histCounts[idx] += 1;
          probSum += clamped;
          probCount += 1;
          if (!latestMlByLead.has(p.leadId)) {
            latestMlByLead.set(p.leadId, clamped);
          }
        }
      }

      // Latest deterministic score per lead for side-by-side comparison
      const latestDetByLead = new Map<string, number>();
      for (const d of detScores30d) {
        if (!latestDetByLead.has(d.leadId)) {
          latestDetByLead.set(d.leadId, d.totalScore / 100);
        }
      }

      let pairedCount = 0;
      let pairedMlSum = 0;
      let pairedDetSum = 0;
      let absDiffSum = 0;
      for (const [leadId, mlProb] of latestMlByLead.entries()) {
        const detProb = latestDetByLead.get(leadId);
        if (detProb !== undefined) {
          pairedCount += 1;
          pairedMlSum += mlProb;
          pairedDetSum += detProb;
          absDiffSum += Math.abs(mlProb - detProb);
        }
      }

      const activeMetrics =
        activeModel?.metricsJson &&
        typeof activeModel.metricsJson === "object" &&
        !Array.isArray(activeModel.metricsJson)
          ? (activeModel.metricsJson as Record<string, unknown>)
          : {};

      const driftIndicators: PsiDriftResult[] = [
        computePsi(
          "lead_source",
          tallyCategory(
            labeledSnaps as unknown as Array<Record<string, string | null>>,
            "leadSource"
          ),
          tallyCategory(
            recentSnaps as unknown as Array<Record<string, string | null>>,
            "leadSource"
          )
        ),
        computePsi(
          "budget_midpoint_bucket",
          tallyCategory(
            labeledSnaps as unknown as Array<Record<string, string | null>>,
            "budgetMidpointBucket"
          ),
          tallyCategory(
            recentSnaps as unknown as Array<Record<string, string | null>>,
            "budgetMidpointBucket"
          )
        ),
      ];

      const propVers = embVersions.filter((v) => v.scope === "PROPERTY");
      const kbVers = embVersions.filter((v) => v.scope === "KNOWLEDGE_CHUNK");

      return {
        modelHealth: {
          hasActiveModel: Boolean(activeModel),
          totalVersions: allModels.length,
          activeVersion: activeModel
            ? {
                id: activeModel.id,
                modelName: activeModel.modelName,
                modelFamily: activeModel.modelFamily,
                versionNumber: activeModel.versionNumber,
                calibrationTier: activeModel.calibrationTier,
                trainingSampleCount: activeModel.trainingSampleCount,
                positiveSampleCount: activeModel.positiveSampleCount,
                negativeSampleCount: activeModel.negativeSampleCount,
                holdoutSampleCount: activeModel.holdoutSampleCount,
                promotedAt: activeModel.promotedAt,
                metrics: {
                  rocAuc: extractNumericMetric(activeMetrics, "rocAuc", "roc_auc"),
                  prAuc: extractNumericMetric(activeMetrics, "prAuc", "pr_auc"),
                  brierScore: extractNumericMetric(activeMetrics, "brierScore", "brier_score"),
                  ece: extractNumericMetric(activeMetrics, "ece", "ece"),
                  liftTop20: extractNumericMetric(activeMetrics, "liftTop20", "lift_top_20"),
                },
              }
            : null,
        },
        predictions: {
          last7dTotal: total7d,
          last7dFallbackCount: fallback7d,
          last7dFallbackRate: total7d > 0 ? Number((fallback7d / total7d).toFixed(4)) : null,
          last30dTotal: total30d,
          last30dFallbackCount: fallback30d,
          last30dFallbackRate: total30d > 0 ? Number((fallback30d / total30d).toFixed(4)) : null,
          highDropOffCount30d,
          meanMlProbability30d: probCount > 0 ? Number((probSum / probCount).toFixed(4)) : null,
          analysisSampleCount: preds30d.length,
          analysisSampleLimit: MAX_MONITORING_SAMPLE,
          distribution: histLabels.map((bucket, idx) => ({
            bucket,
            count: histCounts[idx],
          })),
        },
        engineComparison: {
          pairedLeadCount: pairedCount,
          meanMlProbability: pairedCount > 0 ? Number((pairedMlSum / pairedCount).toFixed(4)) : null,
          meanDeterministicNormalized:
            pairedCount > 0 ? Number((pairedDetSum / pairedCount).toFixed(4)) : null,
          meanAbsoluteDifference:
            pairedCount > 0 ? Number((absDiffSum / pairedCount).toFixed(4)) : null,
        },
        snapshots: {
          labeledCount: labeledSnapshotCount,
          recent30dCount: recentSnapshotCount30d,
          labeledSampleCount: labeledSnaps.length,
          recent30dSampleCount: recentSnaps.length,
        },
        driftIndicators,
        embeddings: {
          property: {
            eligibleCount:
              propVers.find((v) => v.isActive)?.expectedCount ??
              propVers[0]?.expectedCount ??
              0,
            versionsCount: propVers.length,
            activeVersion: propVers.find((v) => v.isActive) ?? null,
            buildingCount: propVers.filter((v) => v.status === "BUILDING").length,
          },
          knowledgeChunk: {
            eligibleCount:
              kbVers.find((v) => v.isActive)?.expectedCount ??
              kbVers[0]?.expectedCount ??
              0,
            versionsCount: kbVers.length,
            activeVersion: kbVers.find((v) => v.isActive) ?? null,
            buildingCount: kbVers.filter((v) => v.status === "BUILDING").length,
          },
        },
        buildingTotal: embVersions.filter((v) => v.status === "BUILDING").length,
      };
    });

  const alerts: MonitoringAlert[] = [];
  if (!dbSummary.modelHealth.hasActiveModel) {
    alerts.push({
      code: "NO_ACTIVE_MODEL",
      severity: "INFO",
      message:
        "No validated ML conversion model is active; DETERMINISTIC_V1 remains the active fallback.",
    });
  }
  if (
    dbSummary.predictions.last7dTotal >= 5 &&
    dbSummary.predictions.last7dFallbackRate !== null &&
    dbSummary.predictions.last7dFallbackRate >= 0.8 &&
    dbSummary.modelHealth.hasActiveModel
  ) {
    alerts.push({
      code: "HIGH_FALLBACK_RATE",
      severity: "WARNING",
      message: `High 7-day fallback rate (${(dbSummary.predictions.last7dFallbackRate * 100).toFixed(1)}%) despite an active model.`,
    });
  }
  for (const d of dbSummary.driftIndicators) {
    if (d.status === "HIGH_SHIFT") {
      alerts.push({
        code: "FEATURE_DRIFT_HIGH",
        severity: "WARNING",
        message: `Significant distribution shift detected on ${d.featureName} (PSI ${d.psi}).`,
      });
    }
  }
  if (dbSummary.buildingTotal > 0) {
    alerts.push({
      code: "EMBEDDING_BACKFILL_PENDING",
      severity: "INFO",
      message: `${dbSummary.buildingTotal} embedding version(s) currently in BUILDING state.`,
    });
  }

  return {
    companyId,
    generatedAt: now.toISOString(),
    modelHealth: dbSummary.modelHealth,
    predictions: dbSummary.predictions,
    engineComparison: dbSummary.engineComparison,
    snapshots: dbSummary.snapshots,
    driftIndicators: dbSummary.driftIndicators,
    embeddings: dbSummary.embeddings,
    alerts,
  };
}
