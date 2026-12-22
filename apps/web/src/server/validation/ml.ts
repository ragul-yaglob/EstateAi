import { z } from "zod";
import { PropertyType } from "@prisma/client";

export const HYBRID_WEIGHT_DEFAULTS = {
  semantic: 0.35,
  ftsKeyword: 0.2,
  structuredFit: 0.3,
  behavioral: 0.15,
} as const;

export const hybridRankingWeightsSchema = z
  .object({
    semantic: z.number().min(0).max(1).default(HYBRID_WEIGHT_DEFAULTS.semantic),
    ftsKeyword: z.number().min(0).max(1).default(HYBRID_WEIGHT_DEFAULTS.ftsKeyword),
    structuredFit: z.number().min(0).max(1).default(HYBRID_WEIGHT_DEFAULTS.structuredFit),
    behavioral: z.number().min(0).max(1).default(HYBRID_WEIGHT_DEFAULTS.behavioral),
  })
  .refine(
    (w) => w.semantic + w.ftsKeyword + w.structuredFit + w.behavioral > 0,
    "At least one ranking weight must be greater than zero."
  );

export const hybridPropertySearchSchema = z.object({
  companyId: z.string().uuid().optional(),
  query: z.string().trim().max(400).optional(),
  leadId: z.string().uuid().optional(),
  propertyType: z.nativeEnum(PropertyType).optional(),
  bhk: z.coerce.number().int().min(1).max(20).optional(),
  location: z.string().trim().max(160).optional(),
  budgetMin: z.coerce.number().min(0).max(10_000_000_000).optional(),
  budgetMax: z.coerce.number().min(0).max(10_000_000_000).optional(),
  intent: z.enum(["BUY", "RENT", "INVEST"]).optional(),
  limit: z.coerce.number().int().min(1).max(25).default(10),
  weights: hybridRankingWeightsSchema.optional(),
});

export type HybridPropertySearchInput = z.infer<typeof hybridPropertySearchSchema>;

export const embeddingBackfillSchema = z.object({
  companyId: z.string().uuid().optional(),
  scope: z.enum(["PROPERTY", "KNOWLEDGE_CHUNK"]),
  modelName: z.string().trim().min(2).max(120).default("BAAI/bge-small-en-v1.5"),
  versionTag: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, "Invalid embedding versionTag format."),
  batchSize: z.coerce.number().int().min(1).max(50).default(25),
  allowDownload: z.boolean().default(false),
});

export type EmbeddingBackfillInput = z.infer<typeof embeddingBackfillSchema>;

export const activateEmbeddingVersionSchema = z.object({
  companyId: z.string().uuid().optional(),
});

export const trainModelRequestSchema = z.object({
  companyId: z.string().uuid().optional(),
  modelName: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .default("lead_conversion"),
});

export const modelLifecycleActionSchema = z.object({
  companyId: z.string().uuid().optional(),
  notes: z.string().trim().max(400).optional(),
});

export const leadPredictSchema = z.object({
  companyId: z.string().uuid().optional(),
});

export const forecastHorizonSchema = z.union([z.literal(7), z.literal(30), z.literal(90)]);

export const forecastListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  horizonDays: z.coerce
    .number()
    .int()
    .refine((v) => v === 7 || v === 30 || v === 90, "horizonDays must be 7, 30, or 90.")
    .optional(),
});

export const generateForecastSchema = z.object({
  companyId: z.string().uuid().optional(),
  horizons: z
    .array(z.coerce.number().int().refine((v) => v === 7 || v === 30 || v === 90))
    .min(1)
    .max(3)
    .default([7, 30, 90]),
});

export const monitoringQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
});

export const atRiskPredictionsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  minRisk: z.coerce.number().min(0).max(1).default(0),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const snapshotBackfillSchema = z.object({
  companyId: z.string().uuid().optional(),
  batchSize: z.coerce.number().int().min(1).max(100).default(50),
  mode: z.enum(["ALL", "RESOLVED_ONLY", "ACTIVE_ONLY"]).default("ALL"),
  labelHorizonDays: z.coerce.number().int().min(7).max(180).default(30),
  offset: z.coerce.number().int().min(0).max(50000).default(0),
});

export const batchPredictSchema = z.object({
  companyId: z.string().uuid().optional(),
  batchSize: z.coerce.number().int().min(1).max(100).default(25),
  onlyStaleHours: z.coerce.number().int().min(0).max(720).default(0),
});

export type GenerateForecastInput = z.infer<typeof generateForecastSchema>;
export type AtRiskPredictionsQuery = z.infer<typeof atRiskPredictionsQuerySchema>;
export type SnapshotBackfillInput = z.infer<typeof snapshotBackfillSchema>;
export type BatchPredictInput = z.infer<typeof batchPredictSchema>;
