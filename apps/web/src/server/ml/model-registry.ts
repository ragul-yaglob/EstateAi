import type {
  AiMlModelFamily,
  AiMlModelStatus,
  AiPredictionCalibration,
  Prisma,
} from "@prisma/client";

export const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

/**
 * Approved Stage 9 chronological validation & promotion minimums.
 * Holdout < MIN_PRELIMINARY_HOLDOUT_PER_CLASS triggers INSUFFICIENT_DATA.
 * Holdout >= MIN_PRELIMINARY_HOLDOUT_PER_CLASS & < MIN_VALIDATED_HOLDOUT_PER_CLASS classifies PRELIMINARY (non-promotable).
 * VALIDATED requires >= MIN_VALIDATED_* across train, validation, and holdout plus PR-AUC and calibration gates.
 */
export const ML_PROMOTION_THRESHOLDS = {
  MIN_TRAIN_SAMPLES: 80,
  MIN_TRAIN_PER_CLASS: 15,
  MIN_VAL_PER_CLASS: 5,
  MIN_PRELIMINARY_HOLDOUT_PER_CLASS: 6,
  MIN_VALIDATED_HOLDOUT_PER_CLASS: 20,
  MIN_PR_AUC_MARGIN: 0.08,
  MIN_HOLDOUT_CAP_WHEN_HIGH_BASE_RATE: 0.55,
} as const;

export interface ModelValidationMetrics {
  prAuc?: number | null;
  rocAuc?: number | null;
  brierScore?: number | null;
  expectedCalibrationError?: number | null;
  windowCount?: number | null;
  minWindowPositiveCount?: number | null;
  minWindowNegativeCount?: number | null;
  trainingSampleCount: number;
  positiveSampleCount: number;
  negativeSampleCount: number;
  validationSampleCount: number;
  validationPositiveCount?: number;
  validationNegativeCount?: number;
  holdoutSampleCount: number;
  holdoutPositiveCount: number;
  holdoutNegativeCount: number;
}

export interface PromotionEvaluationResult {
  calibrationTier: AiPredictionCalibration;
  eligibleForPromotion: boolean;
  recommendedStatus: AiMlModelStatus;
  reasons: string[];
  holdoutPrevalence: number | null;
  requiredPrAuc: number | null;
}

/**
 * Validates that an artifact path is strictly relative/confined and never traverses outside storage.
 */
export function validateSafeArtifactStoragePath(artifactPath: string | null | undefined): boolean {
  if (!artifactPath) return false;
  if (artifactPath.includes("..") || artifactPath.startsWith("/") || artifactPath.startsWith("\\")) {
    return false;
  }
  if (/^[a-zA-Z]:/.test(artifactPath)) {
    return false;
  }
  return /^[a-zA-Z0-9._/-]+$/.test(artifactPath);
}

/**
 * Evaluates Stage 9 promotion eligibility from trusted sample counts and chronological validation metrics.
 * Never permits promotion on AUC alone or insufficient per-class samples.
 */
export function evaluateModelPromotionEligibility(
  metrics: ModelValidationMetrics
): PromotionEvaluationResult {
  const reasons: string[] = [];

  if (
    metrics.holdoutSampleCount <= 0 ||
    metrics.holdoutPositiveCount < ML_PROMOTION_THRESHOLDS.MIN_PRELIMINARY_HOLDOUT_PER_CLASS ||
    metrics.holdoutNegativeCount < ML_PROMOTION_THRESHOLDS.MIN_PRELIMINARY_HOLDOUT_PER_CLASS
  ) {
    reasons.push(
      `Holdout requires at least ${ML_PROMOTION_THRESHOLDS.MIN_PRELIMINARY_HOLDOUT_PER_CLASS} positive and ${ML_PROMOTION_THRESHOLDS.MIN_PRELIMINARY_HOLDOUT_PER_CLASS} negative samples for preliminary evaluation.`
    );
    return {
      calibrationTier: "INSUFFICIENT_DATA",
      eligibleForPromotion: false,
      recommendedStatus: "INSUFFICIENT_DATA",
      reasons,
      holdoutPrevalence:
        metrics.holdoutSampleCount > 0
          ? metrics.holdoutPositiveCount / metrics.holdoutSampleCount
          : null,
      requiredPrAuc: null,
    };
  }

  const holdoutPrevalence = metrics.holdoutPositiveCount / metrics.holdoutSampleCount;
  const requiredPrAuc =
    holdoutPrevalence + ML_PROMOTION_THRESHOLDS.MIN_PR_AUC_MARGIN > 0.95
      ? Math.max(holdoutPrevalence, ML_PROMOTION_THRESHOLDS.MIN_HOLDOUT_CAP_WHEN_HIGH_BASE_RATE)
      : Math.min(0.95, holdoutPrevalence + ML_PROMOTION_THRESHOLDS.MIN_PR_AUC_MARGIN);

  if (
    metrics.trainingSampleCount < ML_PROMOTION_THRESHOLDS.MIN_TRAIN_SAMPLES ||
    metrics.positiveSampleCount < ML_PROMOTION_THRESHOLDS.MIN_TRAIN_PER_CLASS ||
    metrics.negativeSampleCount < ML_PROMOTION_THRESHOLDS.MIN_TRAIN_PER_CLASS ||
    metrics.holdoutPositiveCount < ML_PROMOTION_THRESHOLDS.MIN_VALIDATED_HOLDOUT_PER_CLASS ||
    metrics.holdoutNegativeCount < ML_PROMOTION_THRESHOLDS.MIN_VALIDATED_HOLDOUT_PER_CLASS
  ) {
    reasons.push(
      `Sample count meets PRELIMINARY threshold only; VALIDATED promotion requires >=${ML_PROMOTION_THRESHOLDS.MIN_TRAIN_SAMPLES} training rows, >=${ML_PROMOTION_THRESHOLDS.MIN_TRAIN_PER_CLASS} per class in training, and >=${ML_PROMOTION_THRESHOLDS.MIN_VALIDATED_HOLDOUT_PER_CLASS} per class in chronological holdout.`
    );
    return {
      calibrationTier: "PRELIMINARY",
      eligibleForPromotion: false,
      recommendedStatus: "CANDIDATE",
      reasons,
      holdoutPrevalence,
      requiredPrAuc,
    };
  }

  const valPos = metrics.validationPositiveCount ?? 0;
  const valNeg = metrics.validationNegativeCount ?? 0;
  if (
    metrics.validationSampleCount === 0 ||
    valPos < ML_PROMOTION_THRESHOLDS.MIN_VAL_PER_CLASS ||
    valNeg < ML_PROMOTION_THRESHOLDS.MIN_VAL_PER_CLASS
  ) {
    reasons.push(
      `Chronological validation window requires at least ${ML_PROMOTION_THRESHOLDS.MIN_VAL_PER_CLASS} positive and ${ML_PROMOTION_THRESHOLDS.MIN_VAL_PER_CLASS} negative samples.`
    );
  }

  if (
    typeof metrics.prAuc !== "number" ||
    !Number.isFinite(metrics.prAuc) ||
    metrics.prAuc < requiredPrAuc
  ) {
    reasons.push(
      `PR-AUC (${metrics.prAuc ?? "missing"}) did not meet required baseline margin ${requiredPrAuc.toFixed(3)}.`
    );
  }

  if (typeof metrics.brierScore !== "number" || !Number.isFinite(metrics.brierScore)) {
    reasons.push("Calibrated Brier score must be measured before promotion (AUC alone is insufficient).");
  }

  if (reasons.length > 0) {
    return {
      calibrationTier: "PRELIMINARY",
      eligibleForPromotion: false,
      recommendedStatus: "REJECTED",
      reasons,
      holdoutPrevalence,
      requiredPrAuc,
    };
  }

  return {
    calibrationTier: "VALIDATED",
    eligibleForPromotion: true,
    recommendedStatus: "CANDIDATE",
    reasons: [],
    holdoutPrevalence,
    requiredPrAuc,
  };
}

/**
 * Registers model metadata + authoritative DB checksum inside `ai_model_versions`
 * (always non-active in Phase 1; training & promotion remain disabled until Phase 2/3).
 */
export async function registerModelVersionMetadata(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    modelName?: string;
    modelFamily: AiMlModelFamily;
    featureSchemaVersion?: string;
    artifactPath?: string | null;
    artifactSha256?: string | null;
    artifactSizeBytes?: number | null;
    metrics: ModelValidationMetrics;
    featureSchemaJson?: Record<string, unknown>;
    promotionNotes?: string | null;
  }
) {
  const modelName = input.modelName ?? "lead_conversion";

  if (input.artifactPath && !validateSafeArtifactStoragePath(input.artifactPath)) {
    throw new Error("INVALID_ARTIFACT_PATH: Model artifact path must be normalized and relative.");
  }
  if (input.artifactSha256 && !SHA256_HEX_REGEX.test(input.artifactSha256)) {
    throw new Error("INVALID_ARTIFACT_SHA256: Artifact SHA-256 digest must be 64 lowercase hex characters.");
  }

  const latest = await tx.aiModelVersion.findFirst({
    where: { companyId: input.companyId, modelName },
    orderBy: { versionNumber: "desc" },
    select: { versionNumber: true },
  });
  const nextVersion = (latest?.versionNumber ?? 0) + 1;
  const evaluation = evaluateModelPromotionEligibility(input.metrics);

  return tx.aiModelVersion.create({
    data: {
      companyId: input.companyId,
      modelName,
      modelFamily: input.modelFamily,
      versionNumber: nextVersion,
      status: evaluation.recommendedStatus,
      calibrationTier: evaluation.calibrationTier,
      isActive: false,
      featureSchemaVersion: input.featureSchemaVersion ?? "FEAT_V1",
      artifactPath: input.artifactPath ?? null,
      artifactSha256: input.artifactSha256 ?? null,
      artifactSizeBytes:
        input.artifactSizeBytes !== undefined && input.artifactSizeBytes !== null
          ? BigInt(input.artifactSizeBytes)
          : null,
      trainingSampleCount: input.metrics.trainingSampleCount,
      positiveSampleCount: input.metrics.positiveSampleCount,
      negativeSampleCount: input.metrics.negativeSampleCount,
      validationSampleCount: input.metrics.validationSampleCount,
      holdoutSampleCount: input.metrics.holdoutSampleCount,
      holdoutPositiveCount: input.metrics.holdoutPositiveCount,
      holdoutNegativeCount: input.metrics.holdoutNegativeCount,
      metricsJson: {
        prAuc: input.metrics.prAuc ?? null,
        rocAuc: input.metrics.rocAuc ?? null,
        brierScore: input.metrics.brierScore ?? null,
        expectedCalibrationError: input.metrics.expectedCalibrationError ?? null,
        holdoutPrevalence: evaluation.holdoutPrevalence,
        requiredPrAuc: evaluation.requiredPrAuc,
        rejectionReasons: evaluation.reasons,
      } as Prisma.InputJsonValue,
      featureSchemaJson: (input.featureSchemaJson ?? {}) as Prisma.InputJsonValue,
      promotionNotes: input.promotionNotes ?? null,
      trainedAt: new Date(),
    },
  });
}

export async function listTenantModelVersions(
  tx: Prisma.TransactionClient,
  companyId: string,
  modelName?: string
) {
  return tx.aiModelVersion.findMany({
    where: {
      companyId,
      ...(modelName ? { modelName } : {}),
    },
    orderBy: [{ modelName: "asc" }, { versionNumber: "desc" }],
  });
}
