import { Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import {
  assertCanAssistLead,
  assertCanManageAiAgents,
  assertCanQueryManagerInsights,
} from "@/server/ai-agents/security";
import { buildSanitizedAiAuditMetadata } from "@/server/ai-agents/pii";
import { writeAuditLog } from "@/server/services/audit.service";
import {
  activateVerifiedEmbeddingVersion,
  getTenantEmbeddingOverview,
  runTenantEmbeddingBackfillBatch,
} from "@/server/ml/embedding-backfill";
import {
  searchHybridProperties,
  tryPrepareQueryEmbedding,
} from "@/server/ml/hybrid-search";
import { HybridPropertySearchInput } from "@/server/validation/ml";
import {
  DEFAULT_ML_SNAPSHOT_RETENTION_DAYS,
  extractLeakageSafeLeadFeatures,
  persistLeadFeatureSnapshot,
  resolveMlRetentionExpiry,
} from "@/server/ml/features";
import {
  activateValidatedModelVersion,
  getActiveModelVersion,
  listTenantModelVersions,
  registerPythonTrainedModelCandidate,
  rollbackValidatedModelVersion,
} from "@/server/ml/model-registry";
import {
  callPythonMlPredict,
  callPythonMlTrain,
  callPythonVerifyArtifact,
} from "@/server/ml/python-ml-client";

export async function trainTenantLeadConversionModel(
  ctx: AuthContext,
  options?: {
    companyId?: string;
    modelName?: string;
    ipAddress?: string | null;
  }
) {
  const companyId = assertCanManageAiAgents(ctx, options?.companyId);
  const modelName = options?.modelName ?? "lead_conversion";

  const prep = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const snapshots = await tx.aiLeadFeatureSnapshot.findMany({
      where: {
        companyId,
        labelConverted: { not: null },
      },
      orderBy: [{ cutoffAt: "asc" }, { leadId: "asc" }],
      take: 5000,
    });

    const active = await getActiveModelVersion(tx, companyId, modelName);
    const activeMetrics =
      active?.metricsJson && typeof active.metricsJson === "object" && !Array.isArray(active.metricsJson)
        ? (active.metricsJson as Record<string, unknown>)
        : {};
    const activeModelBrier =
      typeof activeMetrics.brierScore === "number" ? activeMetrics.brierScore : null;

    // Fetch latest DETERMINISTIC_V1 score strictly <= snapshot.cutoffAt per lead for baseline Brier
    const leadIds = Array.from(new Set(snapshots.map((s) => s.leadId)));
    const detScores = leadIds.length
      ? await tx.aiLeadScore.findMany({
          where: {
            companyId,
            leadId: { in: leadIds },
            scoringEngine: "DETERMINISTIC_V1",
          },
          orderBy: { scoredAt: "desc" },
          select: { leadId: true, totalScore: true, scoredAt: true },
        })
      : [];

    const samples = snapshots.map((s) => {
      const priorScore = detScores.find(
        (d) => d.leadId === s.leadId && d.scoredAt.getTime() <= s.cutoffAt.getTime()
      );
      const detProb = priorScore ? Math.max(0.01, Math.min(0.99, priorScore.totalScore / 100)) : 0.5;
      return {
        company_id: companyId,
        lead_id: s.leadId,
        cutoff_at: s.cutoffAt.toISOString(),
        feature_schema_version: s.featureSchemaVersion,
        features: (s.featuresJson ?? {}) as Record<string, unknown>,
        label_converted: Boolean(s.labelConverted),
        deterministic_prob: detProb,
      };
    });

    return { samples, activeModelBrier };
  });

  if (prep.samples.length === 0) {
    throw new ServiceError(
      "NO_LABELED_SNAPSHOTS",
      "No point-in-time labeled lead feature snapshots exist for training.",
      400
    );
  }

  const pyRes = await callPythonMlTrain(
    {
      company_id: companyId,
      actor_user_id: ctx.userId,
      model_name: modelName,
      samples: prep.samples,
      active_model_brier: prep.activeModelBrier,
    },
    companyId,
    ctx.userId
  );

  if (!pyRes.ok) {
    throw new ServiceError("ML_TRAINING_FAILED", `ML training service failed: ${pyRes.error}`, 503);
  }

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const saved = await registerPythonTrainedModelCandidate(tx, {
      companyId,
      modelName,
      trainResult: pyRes.data,
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "ai_model.candidate_trained",
        resourceType: "ai_model_version",
        resourceId: saved.id,
        metadata: buildSanitizedAiAuditMetadata({
          agentType: "LEAD_SCORING",
          outcome: pyRes.data.outcome,
        }),
        ipAddress: options?.ipAddress,
      },
      tx
    );

    return {
      modelVersion: saved,
      validation: pyRes.data.validation,
      eligibleForPromotion: pyRes.data.eligible_for_promotion,
    };
  });
}

export async function promoteTenantModelVersion(
  ctx: AuthContext,
  modelVersionId: string,
  options?: { companyId?: string; promotionNotes?: string; ipAddress?: string | null }
) {
  const companyId = assertCanManageAiAgents(ctx, options?.companyId);

  const candidate = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return tx.aiModelVersion.findFirst({
      where: { id: modelVersionId, companyId },
    });
  });

  if (!candidate) {
    throw new ServiceError("MODEL_VERSION_NOT_FOUND", "Model version not found.", 404);
  }

  if (candidate.calibrationTier !== "VALIDATED" || candidate.status !== "CANDIDATE") {
    throw new ServiceError(
      "MODEL_NOT_PROMOTABLE",
      `Model status=${candidate.status} / tier=${candidate.calibrationTier} is not eligible for promotion.`,
      400
    );
  }

  if (!candidate.artifactPath || !candidate.artifactSha256 || candidate.modelFamily === "FORECAST_BASELINE_V1") {
    throw new ServiceError(
      "MODEL_ARTIFACT_MISSING",
      "Validated candidate model is missing verified artifact integrity metadata.",
      400
    );
  }

  const verify = await callPythonVerifyArtifact({
    company_id: companyId,
    actor_user_id: ctx.userId,
    model_family: candidate.modelFamily,
    artifact_key: candidate.artifactPath,
    expected_sha256: candidate.artifactSha256,
  });

  if (!verify.ok || !verify.data.verified) {
    throw new ServiceError(
      "ARTIFACT_INTEGRITY_FAILED",
      `Artifact integrity check failed before promotion: ${verify.ok ? verify.data.failure_reason : verify.error}`,
      422
    );
  }

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return activateValidatedModelVersion(tx, {
      companyId,
      modelVersionId: candidate.id,
      actorUserId: ctx.userId,
      promotionNotes: options?.promotionNotes,
      ipAddress: options?.ipAddress,
    });
  });
}

export async function rollbackTenantModelVersion(
  ctx: AuthContext,
  targetModelVersionId: string,
  options?: { companyId?: string; reason?: string; ipAddress?: string | null }
) {
  const companyId = assertCanManageAiAgents(ctx, options?.companyId);

  const target = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return tx.aiModelVersion.findFirst({
      where: { id: targetModelVersionId, companyId },
    });
  });
  if (!target) {
    throw new ServiceError("MODEL_VERSION_NOT_FOUND", "Target rollback model version not found.", 404);
  }
  if (
    target.calibrationTier !== "VALIDATED" ||
    !target.artifactPath ||
    !target.artifactSha256 ||
    target.modelFamily === "FORECAST_BASELINE_V1"
  ) {
    throw new ServiceError(
      "ROLLBACK_TARGET_INVALID",
      "Rollback target must be a previously VALIDATED model with intact SHA-256 artifact metadata.",
      400
    );
  }

  const verify = await callPythonVerifyArtifact({
    company_id: companyId,
    actor_user_id: ctx.userId,
    model_family: target.modelFamily,
    artifact_key: target.artifactPath,
    expected_sha256: target.artifactSha256,
  });
  if (!verify.ok || !verify.data.verified) {
    throw new ServiceError(
      "ARTIFACT_INTEGRITY_FAILED",
      "Target rollback artifact failed integrity verification.",
      422
    );
  }

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return rollbackValidatedModelVersion(tx, {
      companyId,
      targetModelVersionId: target.id,
      actorUserId: ctx.userId,
      reason: options?.reason,
      ipAddress: options?.ipAddress,
    });
  });
}

export async function predictLeadConversionWithFallback(
  ctx: AuthContext,
  leadId: string,
  options?: { companyId?: string }
) {
  let companyId = assertSameTenant(ctx, options?.companyId ?? ctx.companyId);

  const ctxData = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const auth = await assertCanAssistLead(tx, ctx, options?.companyId, leadId);
    companyId = auth.companyId;
    const cutoffAt = new Date();
    const extracted = await extractLeakageSafeLeadFeatures(tx, companyId, leadId, cutoffAt);
    if (!extracted) {
      throw new ServiceError("LEAD_NOT_FOUND", "Lead unavailable for prediction.", 404);
    }
    const snapshot = await persistLeadFeatureSnapshot(tx, extracted, { now: cutoffAt });
    const activeModel = await getActiveModelVersion(tx, companyId, "lead_conversion");
    const latestDeterministic = await tx.aiLeadScore.findFirst({
      where: { companyId, leadId, scoringEngine: "DETERMINISTIC_V1" },
      orderBy: { scoredAt: "desc" },
    });
    return { extracted, snapshot, activeModel, latestDeterministic };
  });

  const active = ctxData.activeModel;
  const canCallMl =
    Boolean(active) &&
    active!.calibrationTier === "VALIDATED" &&
    Boolean(active!.artifactPath) &&
    Boolean(active!.artifactSha256) &&
    active!.modelFamily !== "FORECAST_BASELINE_V1";

  const pyPredict = canCallMl
    ? await callPythonMlPredict(
        {
          company_id: companyId,
          actor_user_id: ctx.userId,
          feature_schema_version: ctxData.extracted.featureSchemaVersion,
          model_version_id: active!.id,
          model_family: active!.modelFamily,
          artifact_key: active!.artifactPath,
          expected_sha256: active!.artifactSha256,
          schema_metadata: (active!.featureSchemaJson ?? {}) as Record<string, unknown>,
          items: [
            {
              lead_id: leadId,
              cutoff_at: ctxData.extracted.cutoffAt.toISOString(),
              features: ctxData.extracted.featuresJson,
              deterministic_fallback_score: ctxData.latestDeterministic?.totalScore ?? null,
            },
          ],
        },
        companyId,
        ctx.userId
      )
    : null;

  const predItem = pyPredict?.predictions[0];
  const isMlPredicted =
    Boolean(pyPredict?.verified_artifact) &&
    !pyPredict?.fallback_used &&
    predItem?.prediction_status === "ML_PREDICTED" &&
    typeof predItem.conversion_probability === "number";

  const prob = isMlPredicted ? predItem!.conversion_probability! : null;
  const priorityBand =
    prob === null
      ? "INSUFFICIENT_DATA"
      : prob >= 0.75
        ? "IMMEDIATE_ATTENTION"
        : prob >= 0.5
          ? "HIGH"
          : prob >= 0.25
            ? "MEDIUM"
            : "LOW";

  const fallbackReason = isMlPredicted
    ? null
    : predItem?.fallback_reason ?? pyPredict?.fallback_reason ?? "NO_ACTIVE_VALIDATED_MODEL";

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const prediction = await tx.aiLeadPrediction.create({
      data: {
        companyId,
        leadId,
        modelVersionId: isMlPredicted ? active!.id : null,
        featureSnapshotId: ctxData.snapshot.id,
        scoringEngine: isMlPredicted ? `ML_${active!.modelFamily}` : "ML_FALLBACK_DETERMINISTIC_V1",
        conversionProbability: prob,
        confidenceLow: isMlPredicted ? (predItem!.confidence_low ?? null) : null,
        confidenceHigh: isMlPredicted ? (predItem!.confidence_high ?? null) : null,
        calibrationTier: isMlPredicted ? "VALIDATED" : "INSUFFICIENT_DATA",
        priorityBand,
        attributionJson: (isMlPredicted ? predItem!.attribution : []) as Prisma.InputJsonValue,
        explanationSummary: isMlPredicted
          ? `Calibrated ML prediction (${active!.modelFamily} v${active!.versionNumber}).`
          : `Deterministic fallback active (${fallbackReason}).`,
        expiresAt: resolveMlRetentionExpiry(new Date(), DEFAULT_ML_SNAPSHOT_RETENTION_DAYS),
      },
    });

    return {
      prediction,
      deterministicFallback: ctxData.latestDeterministic,
      fallbackUsed: !isMlPredicted,
      fallbackReason,
    };
  });
}

export async function getTenantMlRegistrySummary(ctx: AuthContext, targetCompanyId?: string) {
  const companyId = assertCanQueryManagerInsights(ctx, targetCompanyId);
  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const versions = await listTenantModelVersions(tx, companyId);
    return { companyId, modelVersions: versions };
  });
}

/**
 * Authenticated tenant-scoped hybrid property search for CRM, property catalog, and lead copilot.
 * Enforces `properties:read`, cross-tenant isolation, SALES_REP assigned-lead check (when leadId passed),
 * and non-blocking query embedding preparation with FTS+structured fallback.
 */
export async function hybridSearchPropertiesForUser(
  ctx: AuthContext,
  input: HybridPropertySearchInput
) {
  requirePermission(ctx, "properties:read");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  const leadFilterOverride = input.leadId
    ? await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
        await assertCanAssistLead(tx, ctx, companyId, input.leadId!);
        return tx.lead.findFirst({
          where: { id: input.leadId!, companyId },
          select: {
            preferredLocation: true,
            preferredPropertyType: true,
            preferredBhk: true,
            budgetMin: true,
            budgetMax: true,
            intent: true,
          },
        });
      })
    : null;

  const effectiveLocation = input.location ?? leadFilterOverride?.preferredLocation ?? null;
  const effectiveType = input.propertyType ?? leadFilterOverride?.preferredPropertyType ?? null;
  const effectiveBhk = input.bhk ?? leadFilterOverride?.preferredBhk ?? null;
  const effectiveBudgetMin =
    input.budgetMin ?? (leadFilterOverride?.budgetMin ? Number(leadFilterOverride.budgetMin) : null);
  const effectiveBudgetMax =
    input.budgetMax ?? (leadFilterOverride?.budgetMax ? Number(leadFilterOverride.budgetMax) : null);
  const effectiveIntent = input.intent ?? leadFilterOverride?.intent ?? null;

  const queryForEmbed = [
    input.query ?? "",
    effectiveLocation ?? "",
    effectiveType ?? "",
    effectiveBhk ? `${effectiveBhk} BHK` : "",
  ]
    .filter(Boolean)
    .join(" ")
    .trim();

  const vecPrep = await tryPrepareQueryEmbedding({
    companyId,
    actorUserId: ctx.userId,
    isSuperAdmin: ctx.role === "SUPER_ADMIN",
    scopes: ["PROPERTY"],
    queryText: queryForEmbed,
  });

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return searchHybridProperties(tx, {
      companyId,
      query: input.query ?? null,
      queryEmbedding: vecPrep.embedding,
      leadId: input.leadId ?? null,
      propertyType: effectiveType,
      bhk: effectiveBhk,
      location: effectiveLocation,
      budgetMin: effectiveBudgetMin,
      budgetMax: effectiveBudgetMax,
      intent: effectiveIntent,
      limit: input.limit,
      weights: input.weights,
      fallbackReasonHint: vecPrep.fallbackReason,
    });
  });
}

export {
  activateVerifiedEmbeddingVersion,
  getTenantEmbeddingOverview,
  runTenantEmbeddingBackfillBatch,
};
export {
  generateTenantSalesForecast,
  getTenantSalesForecasts,
} from "@/server/ml/forecasting";
export { getTenantMlMonitoringSummary } from "@/server/ml/monitoring";
export {
  listAtRiskLeadPredictions,
  runTenantBatchLeadPredictions,
  runTenantFeatureSnapshotBackfill,
} from "@/server/ml/snapshot-batch";
