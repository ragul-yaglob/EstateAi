import type {
  AiMlModelFamily,
  AiMlModelStatus,
  AiPredictionCalibration,
  Prisma,
} from "@prisma/client";
import { ServiceError } from "@/server/http/api-response";
import { writeAuditLog } from "@/server/services/audit.service";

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
 * Registers model metadata and training evidence inside `ai_model_versions`.
 * Candidates remain inactive until artifact verification and explicit promotion.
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
    throw new ServiceError(
      "INVALID_ARTIFACT_PATH",
      "INVALID_ARTIFACT_PATH: Model artifact path must be normalized and relative.",
      422
    );
  }
  if (input.artifactSha256 && !SHA256_HEX_REGEX.test(input.artifactSha256)) {
    throw new ServiceError(
      "INVALID_ARTIFACT_SHA256",
      "INVALID_ARTIFACT_SHA256: Artifact SHA-256 digest must be 64 lowercase hex characters.",
      422
    );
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

export async function getActiveModelVersion(
  tx: Prisma.TransactionClient,
  companyId: string,
  modelName = "lead_conversion"
) {
  return tx.aiModelVersion.findFirst({
    where: {
      companyId,
      modelName,
      isActive: true,
      status: "ACTIVE",
    },
  });
}

export interface PythonTrainResultShape {
  model_family?: "SKLEARN_LINEAR_JSON_V1" | "LIGHTGBM_TEXT_V1" | null;
  outcome:
    | "INSUFFICIENT_DATA"
    | "REJECTED_INSUFFICIENT_EVIDENCE"
    | "REJECTED_VALIDATION"
    | "PRELIMINARY_CANDIDATE"
    | "VALIDATED";
  eligible_for_promotion: boolean;
  feature_schema_version: string;
  artifact_key?: string | null;
  artifact_sha256?: string | null;
  artifact_size_bytes?: number | null;
  schema_metadata: Record<string, unknown>;
  validation: {
    total_samples: { total: number; positive: number; negative: number };
    calibration_split?: { total: number; positive: number; negative: number } | null;
    holdout_split?: { total: number; positive: number; negative: number } | null;
    roc_auc?: number | null;
    roc_auc_ci_low?: number | null;
    roc_auc_ci_high?: number | null;
    pr_auc?: number | null;
    pr_auc_ci_low?: number | null;
    pr_auc_ci_high?: number | null;
    holdout_prevalence?: number | null;
    pr_auc_normalized_gain?: number | null;
    brier_score?: number | null;
    deterministic_brier_score?: number | null;
    active_model_brier_score?: number | null;
    ece?: number | null;
    lift_top_20?: number | null;
    rejection_reasons: string[];
  };
}

export async function registerPythonTrainedModelCandidate(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    modelName?: string;
    trainResult: PythonTrainResultShape;
  }
) {
  const modelName = input.modelName ?? "lead_conversion";
  const t = input.trainResult;

  if (t.artifact_key && !validateSafeArtifactStoragePath(t.artifact_key)) {
    throw new ServiceError(
      "INVALID_ARTIFACT_PATH",
      "INVALID_ARTIFACT_PATH: Model artifact path must be normalized and relative.",
      422
    );
  }
  if (t.artifact_sha256 && !SHA256_HEX_REGEX.test(t.artifact_sha256)) {
    throw new ServiceError(
      "INVALID_ARTIFACT_SHA256",
      "INVALID_ARTIFACT_SHA256: Artifact SHA-256 digest must be 64 lowercase hex characters.",
      422
    );
  }

  const latest = await tx.aiModelVersion.findFirst({
    where: { companyId: input.companyId, modelName },
    orderBy: { versionNumber: "desc" },
    select: { versionNumber: true },
  });
  const nextVersion = (latest?.versionNumber ?? 0) + 1;

  const dbStatus: AiMlModelStatus =
    t.outcome === "INSUFFICIENT_DATA" || t.outcome === "REJECTED_INSUFFICIENT_EVIDENCE"
      ? "INSUFFICIENT_DATA"
      : t.outcome === "REJECTED_VALIDATION"
        ? "REJECTED"
        : "CANDIDATE";

  const dbCalibration: AiPredictionCalibration =
    t.outcome === "VALIDATED"
      ? "VALIDATED"
      : t.outcome === "PRELIMINARY_CANDIDATE"
        ? "PRELIMINARY"
        : "INSUFFICIENT_DATA";

  const modelFamily: AiMlModelFamily =
    t.model_family === "LIGHTGBM_TEXT_V1" ? "LIGHTGBM_TEXT_V1" : "SKLEARN_LINEAR_JSON_V1";

  return tx.aiModelVersion.create({
    data: {
      companyId: input.companyId,
      modelName,
      modelFamily,
      versionNumber: nextVersion,
      status: dbStatus,
      calibrationTier: dbCalibration,
      isActive: false,
      featureSchemaVersion: t.feature_schema_version,
      artifactPath: t.artifact_key ?? null,
      artifactSha256: t.artifact_sha256 ?? null,
      artifactSizeBytes:
        t.artifact_size_bytes !== undefined && t.artifact_size_bytes !== null
          ? BigInt(t.artifact_size_bytes)
          : null,
      trainingSampleCount: t.validation.total_samples.total,
      positiveSampleCount: t.validation.total_samples.positive,
      negativeSampleCount: t.validation.total_samples.negative,
      validationSampleCount: t.validation.calibration_split?.total ?? 0,
      holdoutSampleCount: t.validation.holdout_split?.total ?? 0,
      holdoutPositiveCount: t.validation.holdout_split?.positive ?? 0,
      holdoutNegativeCount: t.validation.holdout_split?.negative ?? 0,
      metricsJson: {
        outcome: t.outcome,
        eligibleForPromotion: t.eligible_for_promotion,
        rocAuc: t.validation.roc_auc ?? null,
        rocAucCiLow: t.validation.roc_auc_ci_low ?? null,
        rocAucCiHigh: t.validation.roc_auc_ci_high ?? null,
        prAuc: t.validation.pr_auc ?? null,
        prAucCiLow: t.validation.pr_auc_ci_low ?? null,
        prAucCiHigh: t.validation.pr_auc_ci_high ?? null,
        holdoutPrevalence: t.validation.holdout_prevalence ?? null,
        prAucNormalizedGain: t.validation.pr_auc_normalized_gain ?? null,
        brierScore: t.validation.brier_score ?? null,
        deterministicBrierScore: t.validation.deterministic_brier_score ?? null,
        activeModelBrierScore: t.validation.active_model_brier_score ?? null,
        ece: t.validation.ece ?? null,
        liftTop20: t.validation.lift_top_20 ?? null,
        rejectionReasons: t.validation.rejection_reasons,
      } as Prisma.InputJsonValue,
      featureSchemaJson: t.schema_metadata as Prisma.InputJsonValue,
      trainedAt: new Date(),
    },
  });
}

export async function activateValidatedModelVersion(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    modelVersionId: string;
    actorUserId: string;
    promotionNotes?: string;
    ipAddress?: string | null;
  }
) {
  const candidate = await tx.aiModelVersion.findFirst({
    where: { id: input.modelVersionId, companyId: input.companyId },
  });
  if (!candidate) {
    throw new ServiceError("MODEL_VERSION_NOT_FOUND", "Model version not found.", 404);
  }
  if (candidate.calibrationTier !== "VALIDATED" || candidate.status !== "CANDIDATE") {
    throw new ServiceError(
      "MODEL_NOT_ELIGIBLE_FOR_PROMOTION",
      "Model version is no longer eligible for promotion.",
      409
    );
  }
  if (!candidate.artifactPath || !candidate.artifactSha256) {
    throw new ServiceError(
      "MODEL_ARTIFACT_INTEGRITY_MISSING",
      "Model artifact integrity metadata is missing.",
      422
    );
  }

  const now = new Date();
  await tx.aiModelVersion.updateMany({
    where: {
      companyId: input.companyId,
      modelName: candidate.modelName,
      isActive: true,
    },
    data: {
      isActive: false,
      status: "ROLLED_BACK",
      rolledBackAt: now,
    },
  });

  const activated = await tx.aiModelVersion.update({
    where: { id: candidate.id },
    data: {
      isActive: true,
      status: "ACTIVE",
      promotedAt: now,
      promotionNotes: input.promotionNotes ?? null,
    },
  });

  await writeAuditLog(
    {
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      action: "ai_model.promoted",
      resourceType: "ai_model_version",
      resourceId: activated.id,
      metadata: {
        modelName: activated.modelName,
        versionNumber: activated.versionNumber,
        modelFamily: activated.modelFamily,
      },
      ipAddress: input.ipAddress,
    },
    tx
  );

  return activated;
}

export async function rollbackValidatedModelVersion(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    targetModelVersionId: string;
    actorUserId: string;
    reason?: string;
    ipAddress?: string | null;
  }
) {
  const target = await tx.aiModelVersion.findFirst({
    where: { id: input.targetModelVersionId, companyId: input.companyId },
  });
  if (!target) {
    throw new ServiceError("TARGET_MODEL_NOT_FOUND", "Rollback model version not found.", 404);
  }
  if (target.calibrationTier !== "VALIDATED" || !target.artifactPath || !target.artifactSha256) {
    throw new ServiceError(
      "TARGET_MODEL_NOT_VALIDATED",
      "Rollback model version is not validated or has incomplete integrity metadata.",
      422
    );
  }

  const now = new Date();
  await tx.aiModelVersion.updateMany({
    where: {
      companyId: input.companyId,
      modelName: target.modelName,
      isActive: true,
      id: { not: target.id },
    },
    data: {
      isActive: false,
      status: "ROLLED_BACK",
      rolledBackAt: now,
    },
  });

  const restored = await tx.aiModelVersion.update({
    where: { id: target.id },
    data: {
      isActive: true,
      status: "ACTIVE",
      promotedAt: now,
      rolledBackAt: null,
      promotionNotes: input.reason ?? "Rolled back by administrator.",
    },
  });

  await writeAuditLog(
    {
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      action: "ai_model.rolled_back",
      resourceType: "ai_model_version",
      resourceId: restored.id,
      metadata: {
        modelName: restored.modelName,
        versionNumber: restored.versionNumber,
        reason: input.reason ?? "operator_rollback",
      },
      ipAddress: input.ipAddress,
    },
    tx
  );

  return restored;
}
