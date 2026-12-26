import { describe, expect, it, vi } from "vitest";
import {
  computeForecastProjection,
  wilsonScoreInterval,
} from "@/server/ml/forecasting";
import {
  computeLatestSignalAtByLead,
  isFeatureSnapshotFreshForLead,
} from "@/server/ml/features";
import { computePsi } from "@/server/ml/monitoring";
import { computeDropOffRiskScore } from "@/server/ml/snapshot-batch";
import {
  atRiskPredictionsQuerySchema,
  batchPredictSchema,
  generateForecastSchema,
  snapshotBackfillSchema,
} from "@/server/validation/ml";

describe("Stage 9 Phase 4 — Forecasting, Drift PSI, Drop-Off Risk & Validation", () => {
  it("computes bounded Wilson confidence intervals safely including zero denominator", () => {
    expect(wilsonScoreInterval(0, 0)).toEqual({ rate: null, low: null, high: null });

    const ci = wilsonScoreInterval(25, 100);
    expect(ci.rate).toBeCloseTo(0.25, 3);
    expect(ci.low).toBeGreaterThanOrEqual(0);
    expect(ci.low!).toBeLessThan(0.25);
    expect(ci.high).toBeGreaterThan(0.25);
    expect(ci.high).toBeLessThanOrEqual(1);
  });

  it("enforces honest INSUFFICIENT_DATA below 30 resolved leads and scales valid horizons", () => {
    const low = computeForecastProjection({
      horizonDays: 30,
      resolvedCount: 12,
      convertedCount: 4,
      activePipelineCount: 40,
    });
    expect(low.calibrationTier).toBe("INSUFFICIENT_DATA");
    expect(low.predictedConversions).toBeNull();
    expect(low.lowerBound).toBeNull();
    expect(low.upperBound).toBeNull();

    const prelim = computeForecastProjection({
      horizonDays: 30,
      resolvedCount: 50,
      convertedCount: 15,
      activePipelineCount: 100,
    });
    expect(prelim.calibrationTier).toBe("PRELIMINARY");
    expect(prelim.predictedConversions).not.toBeNull();
    expect(prelim.lowerBound!).toBeLessThanOrEqual(prelim.predictedConversions!);
    expect(prelim.upperBound!).toBeGreaterThanOrEqual(prelim.predictedConversions!);

    const cal90 = computeForecastProjection({
      horizonDays: 90,
      resolvedCount: 150,
      convertedCount: 45,
      activePipelineCount: 100,
    });
    expect(cal90.calibrationTier).toBe("VALIDATED");
    expect(cal90.predictedConversions!).toBeGreaterThan(prelim.predictedConversions!);
  });

  it("computes PSI drift cleanly for insufficient, stable, and shifted distributions", () => {
    const small = computePsi("lead_source", { WHATSAPP: 5 }, { WHATSAPP: 5 });
    expect(small.status).toBe("INSUFFICIENT_DATA");
    expect(small.psi).toBeNull();

    const stable = computePsi(
      "lead_source",
      { WHATSAPP: 50, EMAIL: 30, WEBSITE: 20 },
      { WHATSAPP: 48, EMAIL: 32, WEBSITE: 20 }
    );
    expect(stable.status).toBe("STABLE");
    expect(stable.psi!).toBeLessThan(0.1);

    const shifted = computePsi(
      "lead_source",
      { WHATSAPP: 80, EMAIL: 15, WEBSITE: 5 },
      { WHATSAPP: 10, EMAIL: 20, WEBSITE: 70 }
    );
    expect(shifted.status).toBe("HIGH_SHIFT");
    expect(shifted.psi!).toBeGreaterThanOrEqual(0.25);
  });

  it("computes bounded drop-off risk scores reflecting recency and overdue follow-ups", () => {
    const lowRisk = computeDropOffRiskScore({
      daysSinceLastInbound: 1,
      followupsOverdueAtCutoff: 0,
      inboundReplies7d: 3,
      siteVisitActivityCount: 1,
      voiceCallsMissed30d: 0,
    });
    const highRisk = computeDropOffRiskScore({
      daysSinceLastInbound: 30,
      followupsOverdueAtCutoff: 3,
      inboundReplies7d: 0,
      siteVisitActivityCount: 0,
      voiceCallsMissed30d: 2,
    });
    expect(lowRisk).toBeGreaterThanOrEqual(0.02);
    expect(highRisk).toBeLessThanOrEqual(0.98);
    expect(highRisk).toBeGreaterThan(lowRisk);
  });

  it("validates Phase 4 Zod bounds for horizons, pagination, and batch limits", () => {
    expect(generateForecastSchema.parse({ horizons: [30, 90] }).horizons).toEqual([30, 90]);
    expect(() => generateForecastSchema.parse({ horizons: [45] })).toThrow();
    expect(() => snapshotBackfillSchema.parse({ batchSize: 101 })).toThrow();
    expect(() => batchPredictSchema.parse({ batchSize: 150 })).toThrow();
    expect(atRiskPredictionsQuerySchema.parse({ page: "2", limit: "25" })).toEqual({
      minRisk: 0,
      page: 2,
      limit: 25,
    });
  });

  it("invalidates snapshot freshness when event-derived signals arrive after cutoffAt", async () => {
    const tLead = new Date("2026-12-20T09:00:00Z");
    const tCutoff = new Date("2026-12-20T10:00:00Z");
    const tInbound = new Date("2026-12-20T11:30:00Z");
    const tOverdue = new Date("2026-12-20T12:00:00Z");

    const mockTx = {
      communicationLog: {
        groupBy: vi.fn().mockResolvedValue([
          { leadId: "lead-1", _max: { createdAt: tInbound, openedAt: null, clickedAt: null } },
        ]),
      },
      voiceCallLog: { groupBy: vi.fn().mockResolvedValue([]) },
      followUp: {
        groupBy: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ leadId: "lead-2", _max: { dueAt: tOverdue } }]),
      },
      leadPropertyInterest: { groupBy: vi.fn().mockResolvedValue([]) },
      leadActivity: { groupBy: vi.fn().mockResolvedValue([]) },
    };

    const latestByLead = await computeLatestSignalAtByLead(
      mockTx as never,
      "comp-1",
      [
        { id: "lead-1", updatedAt: tLead },
        { id: "lead-2", updatedAt: tLead },
        { id: "lead-3", updatedAt: tLead },
      ],
      new Date("2026-12-20T12:15:00Z")
    );

    expect(isFeatureSnapshotFreshForLead(tCutoff, latestByLead.get("lead-1")!)).toBe(false);
    expect(isFeatureSnapshotFreshForLead(tCutoff, latestByLead.get("lead-2")!)).toBe(false);
    expect(isFeatureSnapshotFreshForLead(tCutoff, latestByLead.get("lead-3")!)).toBe(true);
  });
});
