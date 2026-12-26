import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";

const {
  mockLeadFindFirst,
  mockCommLogCount,
  mockCommLogFindFirst,
  mockVoiceCallCount,
  mockFollowUpCount,
  mockInterestCount,
  mockActivityCount,
  mockSnapshotUpsert,
  mockSnapshotFindMany,
  mockSnapshotDeleteMany,
  mockPredictionFindMany,
  mockPredictionDeleteMany,
  mockForecastFindMany,
  mockForecastDeleteMany,
  mockPropertyEmbUpdateMany,
  mockCheckpointFindMany,
  mockCheckpointDeleteMany,
  mockMemoryDeleteMany,
  mockAuditCreate,
  mockModelFindFirst,
  mockModelCreate,
} = vi.hoisted(() => ({
  mockLeadFindFirst: vi.fn(),
  mockCommLogCount: vi.fn(),
  mockCommLogFindFirst: vi.fn(),
  mockVoiceCallCount: vi.fn(),
  mockFollowUpCount: vi.fn(),
  mockInterestCount: vi.fn(),
  mockActivityCount: vi.fn(),
  mockSnapshotUpsert: vi.fn(),
  mockSnapshotFindMany: vi.fn(),
  mockSnapshotDeleteMany: vi.fn(),
  mockPredictionFindMany: vi.fn(),
  mockPredictionDeleteMany: vi.fn(),
  mockForecastFindMany: vi.fn(),
  mockForecastDeleteMany: vi.fn(),
  mockPropertyEmbUpdateMany: vi.fn(),
  mockCheckpointFindMany: vi.fn(),
  mockCheckpointDeleteMany: vi.fn(),
  mockMemoryDeleteMany: vi.fn(),
  mockAuditCreate: vi.fn(),
  mockModelFindFirst: vi.fn(),
  mockModelCreate: vi.fn(),
}));

vi.mock("@/server/db/prisma", async () => {
  const actual = await vi.importActual<typeof import("@/server/db/prisma")>("@/server/db/prisma");
  const mockTx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    lead: { findFirst: mockLeadFindFirst },
    communicationLog: { count: mockCommLogCount, findFirst: mockCommLogFindFirst },
    voiceCallLog: { count: mockVoiceCallCount },
    followUp: { count: mockFollowUpCount },
    leadPropertyInterest: { count: mockInterestCount },
    leadActivity: { count: mockActivityCount },
    aiLeadFeatureSnapshot: {
      upsert: mockSnapshotUpsert,
      findMany: mockSnapshotFindMany,
      deleteMany: mockSnapshotDeleteMany,
    },
    aiLeadPrediction: {
      findMany: mockPredictionFindMany,
      deleteMany: mockPredictionDeleteMany,
    },
    aiSalesForecast: {
      findMany: mockForecastFindMany,
      deleteMany: mockForecastDeleteMany,
    },
    aiPropertyEmbedding: {
      updateMany: mockPropertyEmbUpdateMany,
    },
    aiConversationCheckpoint: {
      findMany: mockCheckpointFindMany,
      deleteMany: mockCheckpointDeleteMany,
    },
    aiLeadMemory: {
      deleteMany: mockMemoryDeleteMany,
    },
    aiModelVersion: {
      findFirst: mockModelFindFirst,
      create: mockModelCreate,
    },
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

import {
  bucketBudgetMidpoint,
  buildFeatureSnapshotPayload,
  extractLeakageSafeLeadFeatures,
  FEATURE_SCHEMA_VERSION,
  isFeatureSnapshotFreshForLead,
  persistLeadFeatureSnapshot,
  resolveMlRetentionExpiry,
} from "@/server/ml/features";
import {
  computeContentHash,
  computeEmbeddingCoverage,
  sanitizePropertyEmbeddingText,
  syncPropertyEmbeddingAvailability,
} from "@/server/ml/embedding-registry";
import {
  evaluateModelPromotionEligibility,
  registerModelVersionMetadata,
  validateSafeArtifactStoragePath,
} from "@/server/ml/model-registry";
import {
  handleLeadOptOutMemoryLifecycle,
  purgeExpiredMlRecords,
} from "@/server/ai-agents/memory-lifecycle";
import { prisma } from "@/server/db/prisma";

const COMPANY_A = "00000000-0000-0000-0000-0000000000aa";
const LEAD_A = "00000000-0000-0000-0000-000000000101";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Stage 9 Phase 1 — Leakage-Safe Feature Snapshot Foundation", () => {
  it("marks predictions stale when their source lead changes after the feature cutoff", () => {
    const leadUpdatedAt = new Date("2026-12-24T10:00:00.000Z");
    expect(
      isFeatureSnapshotFreshForLead(new Date("2026-12-24T09:59:59.999Z"), leadUpdatedAt)
    ).toBe(false);
    expect(isFeatureSnapshotFreshForLead(leadUpdatedAt, leadUpdatedAt)).toBe(true);
    expect(isFeatureSnapshotFreshForLead(null, leadUpdatedAt)).toBe(false);
  });

  it("returns null when a lead belongs to another company or was created after cutoffAt", async () => {
    const cutoff = new Date("2026-12-10T10:00:00Z");
    mockLeadFindFirst.mockResolvedValueOnce({
      id: LEAD_A,
      companyId: COMPANY_A,
      createdAt: new Date("2026-12-12T10:00:00Z"),
      source: "WEBSITE",
      intent: "BUY",
      priority: "MEDIUM",
      preferredPropertyType: "APARTMENT",
      preferredBhk: 3,
      budgetMin: 6000000,
      budgetMax: 9000000,
      preferredLocation: "OMR",
      purchaseTimeline: "3 months",
      whatsappOptIn: true,
      emailOptIn: true,
      voiceOptIn: false,
    });

    const res = await extractLeakageSafeLeadFeatures(prisma, COMPANY_A, LEAD_A, cutoff);
    expect(res).toBeNull();
    expect(mockCommLogCount).not.toHaveBeenCalled();
  });

  it("queries child tables with strict cutoffAt upper bounds and zero PII fields", async () => {
    const cutoff = new Date("2026-12-15T12:00:00Z");
    const createdAt = new Date("2026-12-01T12:00:00Z");

    mockLeadFindFirst.mockResolvedValueOnce({
      id: LEAD_A,
      companyId: COMPANY_A,
      createdAt,
      source: "WHATSAPP",
      intent: "BUY",
      priority: "HIGH",
      preferredPropertyType: "VILLA",
      preferredBhk: 4,
      budgetMin: 12000000,
      budgetMax: 16000000,
      preferredLocation: "ECR Chennai",
      purchaseTimeline: "Immediate",
      whatsappOptIn: true,
      emailOptIn: false,
      voiceOptIn: false,
    });

    mockCommLogCount
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1);
    mockVoiceCallCount
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1);
    mockFollowUpCount
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1);
    mockInterestCount.mockResolvedValueOnce(2);
    mockActivityCount.mockResolvedValueOnce(6);
    mockCommLogFindFirst.mockResolvedValueOnce({
      createdAt: new Date("2026-12-13T12:00:00Z"),
    });

    const snap = await extractLeakageSafeLeadFeatures(prisma, COMPANY_A, LEAD_A, cutoff);
    expect(snap).not.toBeNull();
    expect(snap!.featureSchemaVersion).toBe(FEATURE_SCHEMA_VERSION);
    expect(snap!.leadAgeDays).toBe(14);
    expect(snap!.budgetMidpointBucket).toBe("1CR_TO_2CR");
    expect(snap!.daysSinceLastInbound).toBe(2);
    expect(snap!.outboundMessages7d).toBe(3);
    expect(snap!.inboundReplies7d).toBe(2);
    expect(snap!.followupsOverdueAtCutoff).toBe(1);

    // Ensure lead query never selected live mutable status or PII columns
    const selectArg = mockLeadFindFirst.mock.calls[0][0].select;
    expect(selectArg.status).toBeUndefined();
    expect(selectArg.convertedAt).toBeUndefined();
    expect(selectArg.email).toBeUndefined();
    expect(selectArg.phone).toBeUndefined();
    expect(selectArg.fullName).toBeUndefined();
    expect(selectArg.notes).toBeUndefined();

    // Verify temporal cutoff bounds on child counts
    for (const call of mockCommLogCount.mock.calls) {
      const w = call[0].where;
      expect(w.companyId).toBe(COMPANY_A);
      expect(w.createdAt.lte).toEqual(cutoff);
    }
    for (const call of mockFollowUpCount.mock.calls) {
      const w = call[0].where;
      expect(w.companyId).toBe(COMPANY_A);
      expect(w.createdAt.lte).toEqual(cutoff);
    }

    // Verify snapshot featuresJson contains zero PII keys
    expect(Object.keys(snap!.featuresJson)).not.toContain("email");
    expect(Object.keys(snap!.featuresJson)).not.toContain("phone");
    expect(Object.keys(snap!.featuresJson)).not.toContain("fullName");
  });

  it("buckets budgets coarsely and clamps retention expiry between 30 and 365 days", () => {
    expect(bucketBudgetMidpoint(null, null)).toBe("UNSPECIFIED");
    expect(bucketBudgetMidpoint(1_500_000, 2_000_000)).toBe("UNDER_25L");
    expect(bucketBudgetMidpoint(3_000_000, 4_500_000)).toBe("25L_TO_50L");
    expect(bucketBudgetMidpoint(7_000_000, 9_000_000)).toBe("50L_TO_1CR");
    expect(bucketBudgetMidpoint(25_000_000, 30_000_000)).toBe("OVER_2CR");

    const now = new Date("2026-12-01T00:00:00Z");
    const minExp = resolveMlRetentionExpiry(now, 5);
    const maxExp = resolveMlRetentionExpiry(now, 999);
    expect(Math.round((minExp.getTime() - now.getTime()) / 86_400_000)).toBe(30);
    expect(Math.round((maxExp.getTime() - now.getTime()) / 86_400_000)).toBe(365);

    const built = buildFeatureSnapshotPayload({
      companyId: COMPANY_A,
      leadId: LEAD_A,
      cutoffAt: now,
      leadCreatedAt: now,
      source: "MANUAL",
      intent: "RENT",
      priority: "LOW",
      preferredPropertyType: null,
      preferredBhk: null,
      budgetMin: null,
      budgetMax: null,
      hasPreferredLocation: false,
      hasPurchaseTimeline: false,
      whatsappOptIn: true,
      emailOptIn: true,
      voiceOptIn: false,
      outboundMessages7d: -4,
      inboundReplies7d: 0,
      inboundReplies30d: 0,
      emailOpens30d: 0,
      emailClicks30d: 0,
      voiceCallsAnswered30d: 0,
      voiceCallsMissed30d: 0,
      voiceQualifiedCalls30d: 0,
      followupsCompleted30d: 0,
      followupsOverdueAtCutoff: 0,
      propertyInterestsCount: 0,
      activitiesCount30d: 0,
      daysSinceLastInbound: null,
      siteVisitActivityCount: 0,
    });
    expect(built.outboundMessages7d).toBe(0);
    expect(built.budgetMidpointBucket).toBe("UNSPECIFIED");

    mockSnapshotUpsert.mockResolvedValueOnce({ id: "snap-1" });
    return expect(persistLeadFeatureSnapshot(prisma, built, { now })).resolves.toEqual({
      id: "snap-1",
    });
  });
});

describe("Stage 9 Phase 1 — Embedding Registry & Property Availability Deactivation", () => {
  it("computes SHA-256 hashes, coverage, redacts PII, and deactivates non-AVAILABLE property vectors", async () => {
    const text = sanitizePropertyEmbeddingText({
      title: "Sea Breeze Villa — call meera@example.com or +91 98400 12345",
      location: "Adyar, Chennai",
      propertyType: "VILLA",
      bhk: 4,
      price: 18500000,
      status: "AVAILABLE",
    });
    expect(text).not.toContain("meera@example.com");
    expect(text).not.toContain("98400 12345");
    expect(computeContentHash(text)).toMatch(/^[a-f0-9]{64}$/);

    expect(
      computeEmbeddingCoverage({ expectedCount: 10, completedCount: 10, failedCount: 0 })
    ).toMatchObject({ coverageRatio: 1, isComplete: true });
    expect(
      computeEmbeddingCoverage({ expectedCount: 10, completedCount: 8, failedCount: 1 })
    ).toMatchObject({ coverageRatio: 0.8, isComplete: false });

    const skippedAvail = await syncPropertyEmbeddingAvailability(
      prisma,
      COMPANY_A,
      "prop-1",
      "AVAILABLE"
    );
    expect(skippedAvail.deactivatedCount).toBe(0);
    expect(mockPropertyEmbUpdateMany).not.toHaveBeenCalled();

    mockPropertyEmbUpdateMany.mockResolvedValueOnce({ count: 2 });
    const deactivatedSold = await syncPropertyEmbeddingAvailability(
      prisma,
      COMPANY_A,
      "prop-1",
      "SOLD"
    );
    expect(deactivatedSold.deactivatedCount).toBe(2);
    expect(mockPropertyEmbUpdateMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, propertyId: "prop-1", isActive: true },
      data: { isActive: false },
    });
  });
});

describe("Stage 9 Phase 1 — Model Registry Thresholds & Artifact Integrity Rules", () => {
  it("classifies insufficient data, preliminary vs validated tiers, and refuses AUC-only promotion", async () => {
    const insufficient = evaluateModelPromotionEligibility({
      trainingSampleCount: 40,
      positiveSampleCount: 10,
      negativeSampleCount: 30,
      validationSampleCount: 10,
      holdoutSampleCount: 10,
      holdoutPositiveCount: 4,
      holdoutNegativeCount: 6,
      rocAuc: 0.91,
      prAuc: 0.72,
      brierScore: 0.14,
    });
    expect(insufficient.calibrationTier).toBe("INSUFFICIENT_DATA");
    expect(insufficient.eligibleForPromotion).toBe(false);
    expect(insufficient.recommendedStatus).toBe("INSUFFICIENT_DATA");

    const preliminary = evaluateModelPromotionEligibility({
      trainingSampleCount: 60,
      positiveSampleCount: 12,
      negativeSampleCount: 48,
      validationSampleCount: 20,
      validationPositiveCount: 6,
      validationNegativeCount: 14,
      holdoutSampleCount: 18,
      holdoutPositiveCount: 7,
      holdoutNegativeCount: 11,
      rocAuc: 0.88,
      prAuc: 0.65,
      brierScore: 0.15,
    });
    expect(preliminary.calibrationTier).toBe("PRELIMINARY");
    expect(preliminary.eligibleForPromotion).toBe(false);

    // High ROC-AUC without Brier score must be rejected (no AUC-only promotion)
    const missingBrier = evaluateModelPromotionEligibility({
      trainingSampleCount: 200,
      positiveSampleCount: 50,
      negativeSampleCount: 150,
      validationSampleCount: 50,
      validationPositiveCount: 15,
      validationNegativeCount: 35,
      holdoutSampleCount: 100,
      holdoutPositiveCount: 25,
      holdoutNegativeCount: 75,
      rocAuc: 0.93,
      prAuc: 0.6,
      brierScore: null,
    });
    expect(missingBrier.eligibleForPromotion).toBe(false);
    expect(missingBrier.recommendedStatus).toBe("REJECTED");

    // High prevalence base rate (> 0.90) caps requiredPrAuc cleanly <= 0.95
    const highBaseRate = evaluateModelPromotionEligibility({
      trainingSampleCount: 300,
      positiveSampleCount: 260,
      negativeSampleCount: 40,
      validationSampleCount: 80,
      validationPositiveCount: 70,
      validationNegativeCount: 10,
      holdoutSampleCount: 200,
      holdoutPositiveCount: 175,
      holdoutNegativeCount: 25,
      rocAuc: 0.84,
      prAuc: 0.93,
      brierScore: 0.08,
    });
    expect(highBaseRate.requiredPrAuc!).toBeLessThanOrEqual(0.95);
    expect(highBaseRate.calibrationTier).toBe("VALIDATED");
    expect(highBaseRate.eligibleForPromotion).toBe(true);

    // Artifact path traversal & invalid SHA-256 rejection
    expect(validateSafeArtifactStoragePath("../../etc/passwd")).toBe(false);
    expect(validateSafeArtifactStoragePath("C:\\models\\m.json")).toBe(false);
    expect(validateSafeArtifactStoragePath("tenant-a/lead_conversion_v1.json")).toBe(true);

    mockModelFindFirst.mockResolvedValueOnce(null);
    await expect(
      registerModelVersionMetadata(prisma, {
        companyId: COMPANY_A,
        modelFamily: "SKLEARN_LINEAR_JSON_V1",
        artifactPath: "../bad.json",
        metrics: {
          trainingSampleCount: 10,
          positiveSampleCount: 5,
          negativeSampleCount: 5,
          validationSampleCount: 2,
          holdoutSampleCount: 2,
          holdoutPositiveCount: 1,
          holdoutNegativeCount: 1,
        },
      })
    ).rejects.toMatchObject({
      code: "INVALID_ARTIFACT_PATH",
      statusCode: 422,
    });

    mockModelFindFirst.mockResolvedValueOnce({ versionNumber: 2 });
    mockModelCreate.mockResolvedValueOnce({ id: "mv-3", versionNumber: 3, isActive: false });
    const reg = await registerModelVersionMetadata(prisma, {
      companyId: COMPANY_A,
      modelFamily: "SKLEARN_LINEAR_JSON_V1",
      artifactPath: "company-aa/model_v3.json",
      artifactSha256: "a".repeat(64),
      artifactSizeBytes: 2048,
      metrics: {
        trainingSampleCount: 120,
        positiveSampleCount: 40,
        negativeSampleCount: 80,
        validationSampleCount: 30,
        validationPositiveCount: 10,
        validationNegativeCount: 20,
        holdoutSampleCount: 60,
        holdoutPositiveCount: 20,
        holdoutNegativeCount: 40,
        rocAuc: 0.85,
        prAuc: 0.62,
        brierScore: 0.13,
      },
    });
    expect(reg.versionNumber).toBe(3);
    expect(reg.isActive).toBe(false);
  });
});

describe("Stage 9 Phase 1 — Opt-Out ML Erasure & Batch Retention Sweep", () => {
  it("erases ML predictions and feature snapshots on lead full opt-out and batches expired retention rows", async () => {
    mockCheckpointFindMany.mockResolvedValueOnce([
      { id: "cp-1", channel: "WHATSAPP", threadId: "t-1" },
    ]);
    mockCheckpointDeleteMany.mockResolvedValueOnce({ count: 1 });
    mockMemoryDeleteMany.mockResolvedValueOnce({ count: 2 });
    mockPredictionDeleteMany.mockResolvedValueOnce({ count: 3 });
    mockSnapshotDeleteMany.mockResolvedValueOnce({ count: 4 });
    mockAuditCreate.mockResolvedValueOnce({ id: "aud-9" });

    const eraseRes = await handleLeadOptOutMemoryLifecycle(prisma, {
      companyId: COMPANY_A,
      leadId: LEAD_A,
      fullOptOutOrErasure: true,
    });
    expect(eraseRes.deletedCheckpoints).toBe(1);
    expect(eraseRes.deletedMemories).toBe(2);
    expect(eraseRes.deletedMlPredictions).toBe(3);
    expect(eraseRes.deletedMlSnapshots).toBe(4);
    expect(mockPredictionDeleteMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, leadId: LEAD_A },
    });
    expect(mockSnapshotDeleteMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY_A, leadId: LEAD_A },
    });

    mockPredictionFindMany.mockResolvedValueOnce([{ id: "p-1" }, { id: "p-2" }]);
    mockPredictionDeleteMany.mockResolvedValueOnce({ count: 2 });
    mockSnapshotFindMany.mockResolvedValueOnce([{ id: "s-1" }]);
    mockSnapshotDeleteMany.mockResolvedValueOnce({ count: 1 });
    mockForecastFindMany.mockResolvedValueOnce([]);

    const purge = await purgeExpiredMlRecords(50, COMPANY_A);
    expect(purge).toEqual({
      expiredPredictions: 2,
      expiredFeatureSnapshots: 1,
      expiredSalesForecasts: 0,
    });
    expect(mockPredictionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: COMPANY_A }),
        take: 50,
      })
    );
  });
});
