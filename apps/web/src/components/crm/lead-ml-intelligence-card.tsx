"use client";

import * as React from "react";
import { BrainCircuit, RefreshCw } from "lucide-react";
import { Panel, PanelContent as PanelBody, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface PredictionPayload {
  prediction: {
    id: string;
    scoringEngine: string;
    conversionProbability: number | null;
    confidenceLow: number | null;
    confidenceHigh: number | null;
    calibrationTier: string;
    priorityBand: string;
    dropOffRiskScore: number | null;
    explanationSummary: string | null;
    attributionJson: unknown;
    predictedAt: string;
  };
  deterministicFallback: {
    scoringEngine: string;
    totalScore: number;
    temperature: string;
  } | null;
  fallbackUsed: boolean;
  fallbackReason: string | null;
}

export function LeadMlIntelligenceCard({
  leadId,
  companyId,
  isSuperAdmin,
}: {
  leadId: string;
  companyId: string;
  isSuperAdmin: boolean;
}) {
  const [data, setData] = React.useState<PredictionPayload | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function runPredict() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/ml/leads/${leadId}/predict`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSuperAdmin ? { companyId } : {}),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message ?? "Unable to compute ML prediction.");
      }
      setData(json.data as PredictionPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Prediction failed.");
    } finally {
      setLoading(false);
    }
  }

  const pred = data?.prediction;
  const attrs = Array.isArray(pred?.attributionJson)
    ? (pred.attributionJson as Array<{ feature?: string; contribution?: number }>).slice(0, 5)
    : [];

  return (
    <Panel>
      <PanelHeader className="flex items-center justify-between gap-2">
        <PanelTitle className="flex items-center gap-1.5 text-xs">
          <BrainCircuit className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
          ML Conversion Intelligence
        </PanelTitle>
        <Button type="button" size="sm" variant="secondary" loading={loading} onClick={() => void runPredict()}>
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          Predict
        </Button>
      </PanelHeader>
      <PanelBody className="space-y-2.5 text-xs">
        {error && <p className="text-[11px] text-rose-700">{error}</p>}
        {!pred && !error && (
          <p className="text-[11px] text-slate-500">
            Click Predict to evaluate <strong>ML_CONVERSION_V1</strong> separately from Stage 8{" "}
            <strong>DETERMINISTIC_V1</strong> scoring.
          </p>
        )}
        {pred && (
          <>
            <div className="flex items-center justify-between">
              <span className="text-slate-600">ML Probability</span>
              <span className="font-mono font-semibold text-slate-900">
                {typeof pred.conversionProbability === "number"
                  ? `${(pred.conversionProbability * 100).toFixed(1)}%`
                  : "INSUFFICIENT_DATA"}
              </span>
            </div>
            {typeof pred.confidenceLow === "number" && typeof pred.confidenceHigh === "number" && (
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>Confidence Band</span>
                <span className="font-mono">
                  {(pred.confidenceLow * 100).toFixed(1)}% – {(pred.confidenceHigh * 100).toFixed(1)}%
                </span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={pred.calibrationTier === "VALIDATED" ? "success" : "neutral"}>
                Tier: {pred.calibrationTier}
              </Badge>
              {pred.priorityBand !== pred.calibrationTier && (
                <Badge variant="neutral">Priority: {pred.priorityBand}</Badge>
              )}
              {typeof pred.dropOffRiskScore === "number" && (
                <Badge
                  variant={
                    pred.dropOffRiskScore >= 0.7
                      ? "danger"
                      : pred.dropOffRiskScore >= 0.45
                        ? "warning"
                        : "success"
                  }
                >
                  Drop-off {(pred.dropOffRiskScore * 100).toFixed(0)}%
                </Badge>
              )}
            </div>
            {pred.explanationSummary && (
              <p className="text-[11px] text-slate-600">{pred.explanationSummary}</p>
            )}
            {attrs.length > 0 && (
              <div className="space-y-1 border-t border-slate-100 pt-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Top Attribution Factors
                </p>
                {attrs.map((a, idx) => (
                  <div key={`${a.feature ?? idx}`} className="flex justify-between text-[11px]">
                    <span className="font-mono text-slate-700">{a.feature ?? "feature"}</span>
                    <span className="font-mono text-slate-600">
                      {typeof a.contribution === "number" ? a.contribution.toFixed(3) : "—"}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {data?.deterministicFallback && (
              <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-700">
                <span className="font-semibold">DETERMINISTIC_V1 (separate): </span>
                <span>
                  {data.deterministicFallback.totalScore}/100 ({data.deterministicFallback.temperature})
                </span>
                {data.fallbackUsed && data.fallbackReason && (
                  <p className="mt-0.5 text-amber-700">Fallback active: {data.fallbackReason}</p>
                )}
              </div>
            )}
          </>
        )}
      </PanelBody>
    </Panel>
  );
}
