import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { signInternalServiceRequest } from "@/server/security/crypto";

const AI_SERVICE_URL = getServerEnv().AI_SERVICE_URL ?? "http://127.0.0.1:8000";

export const mlSplitCountsSchema = z.object({
  total: z.number(),
  positive: z.number(),
  negative: z.number(),
});

export const mlValidationSummarySchema = z.object({
  tier: z.enum(["TIER_0", "TIER_1", "TIER_2"]),
  outcome: z.enum([
    "INSUFFICIENT_DATA",
    "REJECTED_INSUFFICIENT_EVIDENCE",
    "REJECTED_VALIDATION",
    "PRELIMINARY_CANDIDATE",
    "VALIDATED",
  ]),
  eligible_for_promotion: z.boolean(),
  total_samples: mlSplitCountsSchema,
  train_split: mlSplitCountsSchema.nullable().optional(),
  calibration_split: mlSplitCountsSchema.nullable().optional(),
  holdout_split: mlSplitCountsSchema.nullable().optional(),
  roc_auc: z.number().nullable().optional(),
  roc_auc_ci_low: z.number().nullable().optional(),
  roc_auc_ci_high: z.number().nullable().optional(),
  pr_auc: z.number().nullable().optional(),
  pr_auc_ci_low: z.number().nullable().optional(),
  pr_auc_ci_high: z.number().nullable().optional(),
  holdout_prevalence: z.number().nullable().optional(),
  pr_auc_normalized_gain: z.number().nullable().optional(),
  brier_score: z.number().nullable().optional(),
  deterministic_brier_score: z.number().nullable().optional(),
  active_model_brier_score: z.number().nullable().optional(),
  ece: z.number().nullable().optional(),
  lift_top_20: z.number().nullable().optional(),
  n_bootstrap: z.number().default(1000),
  rejection_reasons: z.array(z.string()).default([]),
});

export const mlTrainResponseSchema = z.object({
  ok: z.boolean().default(true),
  company_id: z.string(),
  model_name: z.string(),
  model_family: z.enum(["SKLEARN_LINEAR_JSON_V1", "LIGHTGBM_TEXT_V1"]).nullable().optional(),
  outcome: z.enum([
    "INSUFFICIENT_DATA",
    "REJECTED_INSUFFICIENT_EVIDENCE",
    "REJECTED_VALIDATION",
    "PRELIMINARY_CANDIDATE",
    "VALIDATED",
  ]),
  eligible_for_promotion: z.boolean(),
  feature_schema_version: z.string().default("FEAT_V1"),
  artifact_key: z.string().nullable().optional(),
  artifact_sha256: z.string().nullable().optional(),
  artifact_size_bytes: z.number().nullable().optional(),
  schema_metadata: z.record(z.unknown()).default({}),
  validation: mlValidationSummarySchema,
  training_time_ms: z.number().default(0),
  fallback_used: z.boolean().default(false),
  fallback_reason: z.string().nullable().optional(),
});

export const mlVerifyArtifactResponseSchema = z.object({
  ok: z.boolean().default(true),
  verified: z.boolean(),
  model_family: z.enum(["SKLEARN_LINEAR_JSON_V1", "LIGHTGBM_TEXT_V1"]),
  artifact_key: z.string(),
  actual_sha256: z.string().nullable().optional(),
  size_bytes: z.number().nullable().optional(),
  failure_reason: z.string().nullable().optional(),
});

export const mlPredictResponseSchema = z.object({
  ok: z.boolean().default(true),
  company_id: z.string(),
  verified_artifact: z.boolean(),
  fallback_used: z.boolean(),
  fallback_reason: z.string().nullable().optional(),
  latency_ms: z.number().default(0),
  predictions: z.array(
    z.object({
      lead_id: z.string(),
      conversion_probability: z.number().nullable().optional(),
      confidence: z.number().nullable().optional(),
      confidence_low: z.number().nullable().optional(),
      confidence_high: z.number().nullable().optional(),
      model_version_id: z.string().nullable().optional(),
      feature_schema_version: z.string(),
      prediction_timestamp: z.string(),
      prediction_status: z.enum(["ML_PREDICTED", "FALLBACK_DETERMINISTIC"]),
      fallback_reason: z.string().nullable().optional(),
      attribution: z
        .array(
          z.object({
            feature: z.string(),
            contribution: z.number(),
            direction: z.enum(["INCREASES_PROBABILITY", "DECREASES_PROBABILITY", "NEUTRAL"]),
          })
        )
        .default([]),
    })
  ),
});

export const mlEmbedResponseSchema = z.object({
  ok: z.boolean().default(true),
  company_id: z.string(),
  model_name: z.string(),
  version_tag: z.string(),
  dimension: z.number().default(384),
  available: z.boolean(),
  model_files_verified: z.boolean().default(false),
  model_files_sha256: z.record(z.string()).default({}),
  vectors: z
    .array(
      z.object({
        item_id: z.string(),
        content_hash: z.string(),
        sanitized_char_count: z.number(),
        embedding: z.array(z.number()).nullable().optional(),
      })
    )
    .default([]),
  latency_ms: z.number().default(0),
  fallback_reason: z.string().nullable().optional(),
});

async function signedMlRequest<TSchema extends z.ZodTypeAny>(params: {
  method: "GET" | "POST";
  path: string;
  companyId: string;
  actorUserId: string;
  payload?: Record<string, unknown>;
  schema: TSchema;
  timeoutMs: number;
}): Promise<{ ok: true; data: z.output<TSchema> } | { ok: false; error: string }> {
  const env = getServerEnv();
  if (env.AI_FALLBACK_MODE === "deterministic" || env.AI_SERVICE_URL === "disabled") {
    return { ok: false, error: "AI_CLOUD_DETERMINISTIC_FALLBACK" };
  }

  const body = params.method === "GET" ? "" : JSON.stringify(params.payload ?? {});
  const { timestamp, signature } = signInternalServiceRequest(params.companyId, body);
  try {
    const res = await fetch(`${AI_SERVICE_URL.replace(/\/$/, "")}${params.path}`, {
      method: params.method,
      headers: {
        ...(params.method === "POST" ? { "Content-Type": "application/json" } : {}),
        "X-Company-Id": params.companyId,
        "X-Actor-User-Id": params.actorUserId,
        "X-Service-Timestamp": timestamp,
        "X-Service-Signature": signature,
      },
      ...(params.method === "POST" ? { body } : {}),
      signal: AbortSignal.timeout(params.timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, error: `ML_SERVICE_HTTP_${res.status}` };
    }
    const json = await res.json();
    const parsed = params.schema.safeParse(json);
    if (!parsed.success) {
      return { ok: false, error: "ML_SERVICE_INVALID_SCHEMA" };
    }
    return { ok: true, data: parsed.data };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `ML_SERVICE_UNREACHABLE: ${err.name}` : "ML_SERVICE_UNREACHABLE",
    };
  }
}

export async function callPythonMlTrain(
  payload: Record<string, unknown>,
  companyId: string,
  actorUserId: string
) {
  return signedMlRequest({
    method: "POST",
    path: "/api/v1/ml/train",
    companyId,
    actorUserId,
    payload,
    schema: mlTrainResponseSchema,
    timeoutMs: 65_000,
  });
}

export async function callPythonVerifyArtifact(
  payload: {
    company_id: string;
    actor_user_id: string;
    model_family: "SKLEARN_LINEAR_JSON_V1" | "LIGHTGBM_TEXT_V1";
    artifact_key: string;
    expected_sha256: string;
  }
) {
  return signedMlRequest({
    method: "POST",
    path: "/api/v1/ml/verify-artifact",
    companyId: payload.company_id,
    actorUserId: payload.actor_user_id,
    payload,
    schema: mlVerifyArtifactResponseSchema,
    timeoutMs: 5_000,
  });
}

export async function callPythonMlPredict(
  payload: Record<string, unknown>,
  companyId: string,
  actorUserId: string
): Promise<z.output<typeof mlPredictResponseSchema>> {
  const res = await signedMlRequest({
    method: "POST",
    path: "/api/v1/ml/predict",
    companyId,
    actorUserId,
    payload,
    schema: mlPredictResponseSchema,
    timeoutMs: 8_000,
  });

  if (res.ok) {
    return res.data;
  }

  const items = Array.isArray(payload.items) ? (payload.items as Array<{ lead_id: string }>) : [];
  const nowIso = new Date().toISOString();
  return {
    ok: true,
    company_id: companyId,
    verified_artifact: false,
    fallback_used: true,
    fallback_reason: res.error,
    latency_ms: 0,
    predictions: items.map((item) => ({
      lead_id: item.lead_id,
      conversion_probability: null,
      confidence: null,
      confidence_low: null,
      confidence_high: null,
      model_version_id: (payload.model_version_id as string | null) ?? null,
      feature_schema_version: String(payload.feature_schema_version ?? "FEAT_V1"),
      prediction_timestamp: nowIso,
      prediction_status: "FALLBACK_DETERMINISTIC",
      fallback_reason: res.error,
      attribution: [],
    })),
  };
}

export async function callPythonMlEmbed(
  payload: Record<string, unknown>,
  companyId: string,
  actorUserId: string
) {
  return signedMlRequest({
    method: "POST",
    path: "/api/v1/ml/embeddings",
    companyId,
    actorUserId,
    payload,
    schema: mlEmbedResponseSchema,
    timeoutMs: 15_000,
  });
}
