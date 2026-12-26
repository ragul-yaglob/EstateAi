import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/server/security/rbac";

const {
  mockPredictionFindMany,
  mockPredictionCount,
  mockScoreFindMany,
  mockSnapshotFindMany,
  mockSnapshotCount,
  mockEmbeddingFindMany,
} = vi.hoisted(() => ({
  mockPredictionFindMany: vi.fn(),
  mockPredictionCount: vi.fn(),
  mockScoreFindMany: vi.fn(),
  mockSnapshotFindMany: vi.fn(),
  mockSnapshotCount: vi.fn(),
  mockEmbeddingFindMany: vi.fn(),
}));

vi.mock("@/server/db/prisma", () => ({
  runInTenantTransaction: (
    _companyId: string | null,
    _isSuperAdmin: boolean,
    callback: (tx: unknown) => Promise<unknown>
  ) =>
    callback({
      aiLeadPrediction: {
        findMany: mockPredictionFindMany,
        count: mockPredictionCount,
      },
      aiLeadScore: { findMany: mockScoreFindMany },
      aiLeadFeatureSnapshot: {
        findMany: mockSnapshotFindMany,
        count: mockSnapshotCount,
      },
      aiEmbeddingVersion: { findMany: mockEmbeddingFindMany },
    }),
}));

vi.mock("@/server/ml/model-registry", () => ({
  getActiveModelVersion: vi.fn().mockResolvedValue(null),
  listTenantModelVersions: vi.fn().mockResolvedValue([]),
}));

import { getTenantMlMonitoringSummary } from "@/server/ml/monitoring";

const companyId = "00000000-0000-0000-0000-0000000000aa";
const ownerContext: AuthContext = {
  userId: "00000000-0000-0000-0000-000000000001",
  companyId,
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "owner@alpha.test",
  fullName: "Tenant Owner",
  role: "COMPANY_OWNER",
  sessionId: "ml-monitoring-test",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPredictionFindMany.mockResolvedValue([]);
  mockPredictionCount
    .mockResolvedValueOnce(2050)
    .mockResolvedValueOnce(1500)
    .mockResolvedValueOnce(450)
    .mockResolvedValueOnce(200)
    .mockResolvedValueOnce(120);
  mockScoreFindMany.mockResolvedValue([]);
  mockSnapshotFindMany.mockResolvedValue([]);
  mockSnapshotCount.mockResolvedValueOnce(5000).mockResolvedValueOnce(2800);
  mockEmbeddingFindMany.mockResolvedValue([]);
});

describe("tenant ML monitoring totals", () => {
  it("uses exact database counts instead of the bounded analysis samples", async () => {
    const summary = await getTenantMlMonitoringSummary(ownerContext);

    expect(summary.predictions).toMatchObject({
      last30dTotal: 2050,
      last30dFallbackCount: 1500,
      last30dFallbackRate: 0.7317,
      last7dTotal: 450,
      last7dFallbackCount: 200,
      last7dFallbackRate: 0.4444,
      highDropOffCount30d: 120,
      analysisSampleCount: 0,
      analysisSampleLimit: 2000,
    });
    expect(summary.snapshots).toMatchObject({
      labeledCount: 5000,
      recent30dCount: 2800,
      labeledSampleCount: 0,
      recent30dSampleCount: 0,
    });
    expect(mockPredictionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 2000 })
    );
    expect(mockPredictionCount).toHaveBeenCalledTimes(5);
    expect(mockSnapshotCount).toHaveBeenCalledTimes(2);
  });
});
