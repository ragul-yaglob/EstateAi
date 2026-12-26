import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError, type AuthContext } from "@/server/security/rbac";

const {
  mockModelFindFirst,
  mockModelCreate,
  mockModelUpdateMany,
  mockModelUpdate,
  mockSnapshotFindMany,
  mockSnapshotUpsert,
  mockScoreFindMany,
  mockScoreFindFirst,
  mockPredictionCreate,
  mockLeadFindFirst,
  mockAuditCreate,
  mockCommLogCount,
  mockCommLogFindFirst,
  mockVoiceCallCount,
  mockFollowUpCount,
  mockInterestCount,
  mockActivityCount,
} = vi.hoisted(() => ({
  mockModelFindFirst: vi.fn(),
  mockModelCreate: vi.fn(),
  mockModelUpdateMany: vi.fn(),
  mockModelUpdate: vi.fn(),
  mockSnapshotFindMany: vi.fn(),
  mockSnapshotUpsert: vi.fn(),
  mockScoreFindMany: vi.fn(),
  mockScoreFindFirst: vi.fn(),
  mockPredictionCreate: vi.fn(),
  mockLeadFindFirst: vi.fn(),
  mockAuditCreate: vi.fn(),
  mockCommLogCount: vi.fn(),
  mockCommLogFindFirst: vi.fn(),
  mockVoiceCallCount: vi.fn(),
  mockFollowUpCount: vi.fn(),
  mockInterestCount: vi.fn(),
  mockActivityCount: vi.fn(),
}));

const { mockCallTrain, mockCallVerify, mockCallPredict } = vi.hoisted(() => ({
  mockCallTrain: vi.fn(),
  mockCallVerify: vi.fn(),
  mockCallPredict: vi.fn(),
}));

vi.mock("@/server/db/prisma", async () => {
  const actual = await vi.importActual<typeof import("@/server/db/prisma")>("@/server/db/prisma");
  const mockTx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    aiModelVersion: {
      findFirst: mockModelFindFirst,
      create: mockModelCreate,
      updateMany: mockModelUpdateMany,
      update: mockModelUpdate,
    },
    aiLeadFeatureSnapshot: {
      findMany: mockSnapshotFindMany,
      upsert: mockSnapshotUpsert,
    },
    aiLeadScore: {
      findMany: mockScoreFindMany,
      findFirst: mockScoreFindFirst,
    },
    aiLeadPrediction: {
      create: mockPredictionCreate,
    },
    lead: {
      findFirst: mockLeadFindFirst,
    },
    communicationLog: { count: mockCommLogCount, findFirst: mockCommLogFindFirst },
    voiceCallLog: { count: mockVoiceCallCount },
    followUp: { count: mockFollowUpCount },
    leadPropertyInterest: { count: mockInterestCount },
    leadActivity: { count: mockActivityCount },
    auditLog: {
      create: mockAuditCreate,
    },
  };
  const fakeClient = {
    ...mockTx,
    $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
  } as unknown as PrismaClient;

  return {
    ...actual,
    prisma: fakeClient,
    runInTenantTransaction: (
      companyId: string | null,
      isSuperAdmin: boolean,
      fn: (tx: unknown) => Promise<unknown>
    ) => actual.runInTenantTransaction(companyId, isSuperAdmin, fn as never, fakeClient),
  };
});

vi.mock("@/server/ml/python-ml-client", async () => {
  const actual = await vi.importActual<typeof import("@/server/ml/python-ml-client")>(
    "@/server/ml/python-ml-client"
  );
  return {
    ...actual,
    callPythonMlTrain: mockCallTrain,
    callPythonVerifyArtifact: mockCallVerify,
    callPythonMlPredict: mockCallPredict,
  };
});

import { ServiceError } from "@/server/http/api-response";
import {
  activateValidatedModelVersion,
  rollbackValidatedModelVersion,
} from "@/server/ml/model-registry";
import {
  predictLeadConversionWithFallback,
  promoteTenantModelVersion,
  rollbackTenantModelVersion,
  trainTenantLeadConversionModel,
} from "@/server/ml/ml.service";
import { prisma } from "@/server/db/prisma";

const COMPANY_A = "11111111-1111-4111-8111-1111111111aa";
const COMPANY_B = "22222222-2222-4222-8222-2222222222bb";

const ownerCtx: AuthContext = {
  userId: "u-owner",
  companyId: COMPANY_A,
  companyName: "Alpha Realty",
  companySlug: "alpha-realty",
  email: "owner@alpha.test",
  fullName: "Owner",
  role: "COMPANY_OWNER",
  sessionId: "sess-1",
};

const repCtx: AuthContext = {
  ...ownerCtx,
  userId: "u-rep-1",
  role: "SALES_REP",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Stage 9 Phase 2 — Trusted Model Registry Activation & Rollback", () => {
  it("forbids promoting Tier 1 PRELIMINARY or REJECTED candidates", async () => {
    mockModelFindFirst.mockResolvedValueOnce({
      id: "mv-tier1",
      companyId: COMPANY_A,
      modelName: "lead_conversion",
      calibrationTier: "PRELIMINARY",
      status: "CANDIDATE",
      artifactPath: `${COMPANY_A}/t1.json`,
      artifactSha256: "a".repeat(64),
    });

    await expect(
      activateValidatedModelVersion(prisma, {
        companyId: COMPANY_A,
        modelVersionId: "mv-tier1",
        actorUserId: ownerCtx.userId,
      })
    ).rejects.toMatchObject({
      code: "MODEL_NOT_ELIGIBLE_FOR_PROMOTION",
      statusCode: 409,
    });

    expect(mockModelUpdate).not.toHaveBeenCalled();
  });

  it("blocks promotion when Python artifact SHA-256 verification fails", async () => {
    mockModelFindFirst.mockResolvedValueOnce({
      id: "mv-t2",
      companyId: COMPANY_A,
      modelName: "lead_conversion",
      modelFamily: "LIGHTGBM_TEXT_V1",
      calibrationTier: "VALIDATED",
      status: "CANDIDATE",
      artifactPath: `${COMPANY_A}/t2.txt`,
      artifactSha256: "b".repeat(64),
    });
    mockCallVerify.mockResolvedValueOnce({
      ok: true,
      data: {
        ok: true,
        verified: false,
        model_family: "LIGHTGBM_TEXT_V1",
        artifact_key: `${COMPANY_A}/t2.txt`,
        failure_reason: "ARTIFACT_HASH_MISMATCH",
      },
    });

    await expect(
      promoteTenantModelVersion(ownerCtx, "mv-t2")
    ).rejects.toThrowError(/Artifact integrity check failed/);
  });

  it("atomically promotes VALIDATED model and rolls back safely", async () => {
    mockModelFindFirst
      .mockResolvedValueOnce({
        id: "mv-v2",
        companyId: COMPANY_A,
        modelName: "lead_conversion",
        modelFamily: "LIGHTGBM_TEXT_V1",
        calibrationTier: "VALIDATED",
        status: "CANDIDATE",
        artifactPath: `${COMPANY_A}/t2.txt`,
        artifactSha256: "c".repeat(64),
      })
      .mockResolvedValueOnce({
        id: "mv-v2",
        companyId: COMPANY_A,
        modelName: "lead_conversion",
        modelFamily: "LIGHTGBM_TEXT_V1",
        calibrationTier: "VALIDATED",
        status: "CANDIDATE",
        artifactPath: `${COMPANY_A}/t2.txt`,
        artifactSha256: "c".repeat(64),
      });
    mockCallVerify.mockResolvedValueOnce({
      ok: true,
      data: {
        ok: true,
        verified: true,
        model_family: "LIGHTGBM_TEXT_V1",
        artifact_key: `${COMPANY_A}/t2.txt`,
      },
    });
    mockModelUpdateMany.mockResolvedValueOnce({ count: 1 });
    mockModelUpdate.mockResolvedValueOnce({
      id: "mv-v2",
      modelName: "lead_conversion",
      versionNumber: 2,
      modelFamily: "LIGHTGBM_TEXT_V1",
      status: "ACTIVE",
      isActive: true,
    });
    mockAuditCreate.mockResolvedValueOnce({ id: "aud-1" });

    const promoted = await promoteTenantModelVersion(ownerCtx, "mv-v2");
    expect(promoted.status).toBe("ACTIVE");
    expect(mockModelUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: COMPANY_A, isActive: true }),
        data: expect.objectContaining({ isActive: false, status: "ROLLED_BACK" }),
      })
    );

    // Rollback to v1
    mockModelFindFirst
      .mockResolvedValueOnce({
        id: "mv-v1",
        companyId: COMPANY_A,
        modelName: "lead_conversion",
        modelFamily: "LIGHTGBM_TEXT_V1",
        calibrationTier: "VALIDATED",
        status: "ROLLED_BACK",
        artifactPath: `${COMPANY_A}/t1.txt`,
        artifactSha256: "d".repeat(64),
      })
      .mockResolvedValueOnce({
        id: "mv-v1",
        companyId: COMPANY_A,
        modelName: "lead_conversion",
        modelFamily: "LIGHTGBM_TEXT_V1",
        calibrationTier: "VALIDATED",
        status: "ROLLED_BACK",
        artifactPath: `${COMPANY_A}/t1.txt`,
        artifactSha256: "d".repeat(64),
      });
    mockCallVerify.mockResolvedValueOnce({
      ok: true,
      data: {
        ok: true,
        verified: true,
        model_family: "LIGHTGBM_TEXT_V1",
        artifact_key: `${COMPANY_A}/t1.txt`,
      },
    });
    mockModelUpdateMany.mockResolvedValueOnce({ count: 1 });
    mockModelUpdate.mockResolvedValueOnce({
      id: "mv-v1",
      modelName: "lead_conversion",
      versionNumber: 1,
      status: "ACTIVE",
      isActive: true,
    });
    mockAuditCreate.mockResolvedValueOnce({ id: "aud-2" });

    const rolled = await rollbackTenantModelVersion(ownerCtx, "mv-v1");
    expect(rolled.status).toBe("ACTIVE");
    expect(rollbackValidatedModelVersion).toBeDefined();
  });
});

describe("Stage 9 Phase 2 — RBAC, Tenant Scoping & Prediction Fallback", () => {
  it("blocks SALES_REP from training and prevents cross-tenant training", async () => {
    await expect(trainTenantLeadConversionModel(repCtx)).rejects.toThrowError(AuthorizationError);
    await expect(
      trainTenantLeadConversionModel(ownerCtx, { companyId: COMPANY_B })
    ).rejects.toThrowError(AuthorizationError);
  });

  it("predicts via verified active model or falls back deterministically without mutating ai_lead_scores", async () => {
    // 1. Lead auth + temporal feature extraction mocks
    mockLeadFindFirst
      .mockResolvedValueOnce({ id: "lead-1", companyId: COMPANY_A, assignedToUserId: repCtx.userId })
      .mockResolvedValueOnce({
        id: "lead-1",
        companyId: COMPANY_A,
        createdAt: new Date("2026-12-01T00:00:00Z"),
        source: "WEBSITE",
        intent: "BUY",
        priority: "HIGH",
        preferredPropertyType: "APARTMENT",
        preferredBhk: 3,
        budgetMin: 8000000,
        budgetMax: 12000000,
        preferredLocation: "OMR",
        purchaseTimeline: "Immediate",
        whatsappOptIn: true,
        emailOptIn: true,
        voiceOptIn: false,
      });
    mockCommLogCount.mockResolvedValue(2);
    mockVoiceCallCount.mockResolvedValue(0);
    mockFollowUpCount.mockResolvedValue(1);
    mockInterestCount.mockResolvedValue(1);
    mockActivityCount.mockResolvedValue(3);
    mockCommLogFindFirst.mockResolvedValueOnce({ createdAt: new Date("2026-12-10T00:00:00Z") });
    mockSnapshotUpsert.mockResolvedValueOnce({ id: "snap-1" });

    // No active model -> deterministic fallback cleanly recorded in ai_lead_predictions
    mockModelFindFirst.mockResolvedValueOnce(null);
    mockScoreFindFirst.mockResolvedValueOnce({ id: "det-1", totalScore: 78, scoringEngine: "DETERMINISTIC_V1" });
    mockPredictionCreate.mockResolvedValueOnce({
      id: "pred-fb",
      conversionProbability: null,
      calibrationTier: "INSUFFICIENT_DATA",
      priorityBand: "INSUFFICIENT_DATA",
      scoringEngine: "ML_FALLBACK_DETERMINISTIC_V1",
    });

    const fbRes = await predictLeadConversionWithFallback(repCtx, "lead-1");
    expect(fbRes.fallbackUsed).toBe(true);
    expect(fbRes.fallbackReason).toBe("NO_ACTIVE_VALIDATED_MODEL");
    expect(fbRes.prediction.conversionProbability).toBeNull();
    expect(fbRes.deterministicFallback?.totalScore).toBe(78);

    // 2. Unassigned lead rejected for SALES_REP
    mockLeadFindFirst.mockResolvedValueOnce(null);
    await expect(predictLeadConversionWithFallback(repCtx, "lead-other")).rejects.toThrowError(
      ServiceError
    );

    // 3. Verified active LightGBM model succeeds via Python ML
    mockLeadFindFirst
      .mockResolvedValueOnce({ id: "lead-1", companyId: COMPANY_A, assignedToUserId: repCtx.userId })
      .mockResolvedValueOnce({
        id: "lead-1",
        companyId: COMPANY_A,
        createdAt: new Date("2026-12-01T00:00:00Z"),
        source: "WEBSITE",
        intent: "BUY",
        priority: "HIGH",
        preferredPropertyType: "APARTMENT",
        preferredBhk: 3,
        budgetMin: 8000000,
        budgetMax: 12000000,
        preferredLocation: "OMR",
        purchaseTimeline: "Immediate",
        whatsappOptIn: true,
        emailOptIn: true,
        voiceOptIn: false,
      });
    mockCommLogCount.mockResolvedValue(2);
    mockVoiceCallCount.mockResolvedValue(0);
    mockFollowUpCount.mockResolvedValue(1);
    mockInterestCount.mockResolvedValue(1);
    mockActivityCount.mockResolvedValue(3);
    mockCommLogFindFirst.mockResolvedValueOnce({ createdAt: new Date("2026-12-10T00:00:00Z") });
    mockSnapshotUpsert.mockResolvedValueOnce({ id: "snap-2" });
    mockModelFindFirst.mockResolvedValueOnce({
      id: "mv-active",
      companyId: COMPANY_A,
      versionNumber: 2,
      modelFamily: "LIGHTGBM_TEXT_V1",
      calibrationTier: "VALIDATED",
      artifactPath: `${COMPANY_A}/t2.txt`,
      artifactSha256: "e".repeat(64),
      featureSchemaJson: { platt_coef: 1.0, platt_intercept: 0.0 },
    });
    mockScoreFindFirst.mockResolvedValueOnce({ id: "det-1", totalScore: 78, scoringEngine: "DETERMINISTIC_V1" });
    mockCallPredict.mockResolvedValueOnce({
      ok: true,
      company_id: COMPANY_A,
      verified_artifact: true,
      fallback_used: false,
      latency_ms: 1.8,
      predictions: [
        {
          lead_id: "lead-1",
          conversion_probability: 0.81,
          confidence: 0.94,
          confidence_low: 0.75,
          confidence_high: 0.87,
          model_version_id: "mv-active",
          feature_schema_version: "FEAT_V1",
          prediction_timestamp: new Date().toISOString(),
          prediction_status: "ML_PREDICTED",
          attribution: [
            { feature: "inbound_replies_7d", contribution: 0.42, direction: "INCREASES_PROBABILITY" },
          ],
        },
      ],
    });
    mockPredictionCreate.mockResolvedValueOnce({
      id: "pred-ml",
      conversionProbability: 0.81,
      calibrationTier: "VALIDATED",
      priorityBand: "IMMEDIATE_ATTENTION",
      scoringEngine: "ML_LIGHTGBM_TEXT_V1",
    });

    const mlRes = await predictLeadConversionWithFallback(repCtx, "lead-1");
    expect(mlRes.fallbackUsed).toBe(false);
    expect(mlRes.prediction.conversionProbability).toBe(0.81);
    expect(mlRes.prediction.priorityBand).toBe("IMMEDIATE_ATTENTION");
  });
});
