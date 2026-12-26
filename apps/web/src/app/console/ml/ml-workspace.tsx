"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Cpu,
  Database,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent as PanelBody, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ErrorBanner } from "@/components/patterns/error-banner";
import type {
  AtRiskPredictionRow,
  EmbeddingVersionRow,
  ForecastPayload,
  HybridSearchItem,
  MlMonitoringPayload,
  MlTabKey,
  ModelVersionRow,
} from "./ml-types";

interface MlWorkspaceProps {
  companyId: string;
  companyName: string;
  role: string;
  canManage: boolean;
  canInsights: boolean;
  isSuperAdmin: boolean;
}

function fmtPct(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(1)}%`;
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return v.toFixed(digits);
}

function tierBadgeVariant(tier: string): "success" | "warning" | "neutral" | "danger" {
  if (tier === "VALIDATED" || tier === "ACTIVE" || tier === "READY") return "success";
  if (tier === "PRELIMINARY" || tier === "BUILDING" || tier === "CANDIDATE") return "warning";
  if (tier === "REJECTED" || tier === "HIGH_SHIFT") return "danger";
  return "neutral";
}

export function MlWorkspace({
  companyId,
  companyName,
  canManage,
  canInsights,
  isSuperAdmin,
}: MlWorkspaceProps) {
  const defaultTab: MlTabKey = canInsights ? "overview" : "embeddings";
  const [activeTab, setActiveTab] = React.useState<MlTabKey>(defaultTab);
  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);

  const [monitoring, setMonitoring] = React.useState<MlMonitoringPayload | null>(null);
  const [models, setModels] = React.useState<ModelVersionRow[]>([]);
  const [propVersions, setPropVersions] = React.useState<EmbeddingVersionRow[]>([]);
  const [kbVersions, setKbVersions] = React.useState<EmbeddingVersionRow[]>([]);
  const [forecasts, setForecasts] = React.useState<ForecastPayload | null>(null);
  const [atRisk, setAtRisk] = React.useState<AtRiskPredictionRow[]>([]);
  const [loadingTab, setLoadingTab] = React.useState<string | null>(null);

  // Hybrid search state
  const [searchQuery, setSearchQuery] = React.useState("");
  const [searchType, setSearchType] = React.useState("");
  const [searchItems, setSearchItems] = React.useState<HybridSearchItem[]>([]);
  const [searchDiag, setSearchDiag] = React.useState<{
    searchMode: string;
    latencyMs: number;
    vectorUsed: boolean;
    activeEmbeddingVersionTag: string | null;
    fallbackReason: string | null;
  } | null>(null);

  // Backfill state
  const [bfScope, setBfScope] = React.useState<"PROPERTY" | "KNOWLEDGE_CHUNK">("PROPERTY");
  const [bfTag, setBfTag] = React.useState("2026-12-v1");
  const [bfBatch, setBfBatch] = React.useState("25");

  const qs =
    isSuperAdmin && companyId
      ? `?companyId=${encodeURIComponent(companyId)}`
      : "";

  const loadTabData = React.useCallback(
    async (tab: MlTabKey) => {
      setLoadingTab(tab);
      setError(null);
      try {
        if (tab === "overview" && canInsights) {
          const res = await fetch(`/api/v1/ml/monitoring${qs}`);
          const json = await res.json();
          if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load monitoring summary.");
          setMonitoring(json.data);
        } else if (tab === "models" && canInsights) {
          const res = await fetch(`/api/v1/ml/models${qs}`);
          const json = await res.json();
          if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load model registry.");
          setModels(json.data.modelVersions ?? []);
        } else if (tab === "embeddings") {
          if (canManage) {
            const [pRes, kRes] = await Promise.all([
              fetch(`/api/v1/ml/embeddings/versions${qs ? `${qs}&scope=PROPERTY` : "?scope=PROPERTY"}`),
              fetch(
                `/api/v1/ml/embeddings/versions${qs ? `${qs}&scope=KNOWLEDGE_CHUNK` : "?scope=KNOWLEDGE_CHUNK"}`
              ),
            ]);
            if (pRes.ok) {
              const pJson = await pRes.json();
              setPropVersions(pJson.data.versions ?? []);
            }
            if (kRes.ok) {
              const kJson = await kRes.json();
              setKbVersions(kJson.data.versions ?? []);
            }
          }
        } else if (tab === "forecasts" && canInsights) {
          const res = await fetch(`/api/v1/ml/forecasts${qs}`);
          const json = await res.json();
          if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load sales forecasts.");
          setForecasts(json.data);
        } else if (tab === "monitoring") {
          const calls: Promise<Response>[] = [
            fetch(`/api/v1/ml/predictions/at-risk${qs ? `${qs}&limit=25` : "?limit=25"}`),
          ];
          if (canInsights) calls.push(fetch(`/api/v1/ml/monitoring${qs}`));
          const [riskRes, monRes] = await Promise.all(calls);
          const riskJson = await riskRes.json();
          if (!riskRes.ok) throw new Error(riskJson?.error?.message ?? "Failed to load at-risk leads.");
          setAtRisk(riskJson.data.items ?? []);
          if (monRes && monRes.ok) {
            const monJson = await monRes.json();
            setMonitoring(monJson.data);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load data.");
      } finally {
        setLoadingTab(null);
      }
    },
    [canInsights, canManage, qs]
  );

  React.useEffect(() => {
    void loadTabData(activeTab);
    tabRefs.current[activeTab]?.scrollIntoView({
      inline: "nearest",
      block: "nearest",
      behavior: "smooth",
    });
  }, [activeTab, loadTabData]);

  async function runPost(actionKey: string, url: string, body: Record<string, unknown>, onDone: (data: unknown) => void) {
    setBusyAction(actionKey);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, ...(isSuperAdmin ? { companyId } : {}) }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Operation failed.");
      onDone(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Operation failed.");
    } finally {
      setBusyAction(null);
    }
  }

  const tabs: Array<{ key: MlTabKey; label: string; icon: React.ComponentType<{ className?: string }>; visible: boolean }> = [
    { key: "overview", label: "Overview & Health", icon: Activity, visible: canInsights },
    { key: "models", label: "Model Registry", icon: Cpu, visible: canInsights },
    { key: "embeddings", label: "Hybrid Search & Embeddings", icon: Search, visible: true },
    { key: "forecasts", label: "Sales Forecasts", icon: TrendingUp, visible: canInsights },
    { key: "monitoring", label: "Drop-Off Risk & Monitoring", icon: ShieldAlert, visible: true },
  ];

  const maxHist = Math.max(1, ...(monitoring?.predictions.distribution.map((d) => d.count) ?? [1]));

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="Automation & Channels / ML Intelligence"
        title="ML Intelligence & Forecasting"
        description={`Tenant-isolated CPU ML registry, hybrid pgvector search, honest sales forecasts, and drift monitoring for ${companyName}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void loadTabData(activeTab)}
              loading={loadingTab === activeTab}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} />}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {notice}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 pb-px" role="tablist" aria-label="ML workspace sections">
        {tabs
          .filter((t) => t.visible)
          .map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                ref={(el) => {
                  tabRefs.current[tab.key] = el;
                }}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors ${
                  selected
                    ? "border-blue-700 text-blue-700"
                    : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
      </div>

      {/* TAB 1: OVERVIEW & HEALTH */}
      {activeTab === "overview" && canInsights && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Panel>
              <PanelBody className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Active ML Model</p>
                <p className="text-lg font-semibold text-slate-900">
                  {monitoring?.modelHealth.activeVersion
                    ? `v${monitoring.modelHealth.activeVersion.versionNumber}`
                    : "Fallback Only"}
                </p>
                <Badge variant={monitoring?.modelHealth.hasActiveModel ? "success" : "neutral"}>
                  {monitoring?.modelHealth.activeVersion?.calibrationTier ?? "DETERMINISTIC_V1"}
                </Badge>
              </PanelBody>
            </Panel>
            <Panel>
              <PanelBody className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">7d Fallback Rate</p>
                <p className="text-lg font-semibold text-slate-900">
                  {fmtPct(monitoring?.predictions.last7dFallbackRate)}
                </p>
                <p className="text-[11px] text-slate-500">
                  {monitoring?.predictions.last7dFallbackCount ?? 0} / {monitoring?.predictions.last7dTotal ?? 0} predictions
                </p>
              </PanelBody>
            </Panel>
            <Panel>
              <PanelBody className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Labeled Snapshots</p>
                <p className="text-lg font-semibold text-slate-900">
                  {monitoring?.snapshots.labeledCount ?? 0}
                </p>
                <p className="text-[11px] text-slate-500">
                  {monitoring?.snapshots.recent30dCount ?? 0} created in 30d
                </p>
              </PanelBody>
            </Panel>
            <Panel>
              <PanelBody className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Property Vectors</p>
                <p className="text-lg font-semibold text-slate-900">
                  {monitoring?.embeddings.property.activeVersion?.completedCount ?? 0} /{" "}
                  {monitoring?.embeddings.property.eligibleCount ?? 0}
                </p>
                <Badge variant={monitoring?.embeddings.property.activeVersion ? "success" : "neutral"}>
                  {monitoring?.embeddings.property.activeVersion?.versionTag ?? "No active version"}
                </Badge>
              </PanelBody>
            </Panel>
          </div>

          {monitoring && monitoring.alerts.length > 0 && (
            <Panel>
              <PanelHeader>
                <PanelTitle>Health & Drift Alerts</PanelTitle>
              </PanelHeader>
              <PanelBody className="space-y-2">
                {monitoring.alerts.map((a) => (
                  <div
                    key={a.code}
                    className={`flex items-start gap-2.5 rounded border px-3 py-2 text-xs ${
                      a.severity === "WARNING"
                        ? "border-amber-200 bg-amber-50 text-amber-900"
                        : "border-slate-200 bg-slate-50 text-slate-700"
                    }`}
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <div>
                      <span className="font-semibold">{a.code}: </span>
                      <span>{a.message}</span>
                    </div>
                  </div>
                ))}
              </PanelBody>
            </Panel>
          )}

          {canManage && (
            <Panel>
              <PanelHeader>
                <PanelTitle>Batch Operations (Bounded & Tenant-Scoped)</PanelTitle>
              </PanelHeader>
              <PanelBody className="flex flex-wrap gap-3">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={busyAction === "snap"}
                  onClick={() =>
                    void runPost("snap", "/api/v1/ml/snapshots/backfill", { batchSize: 50, mode: "ALL" }, (data) => {
                      const d = data as { processedCount: number; remainingCount: number };
                      setNotice(`Extracted ${d.processedCount} point-in-time snapshots (${d.remainingCount} remaining).`);
                      void loadTabData("overview");
                    })
                  }
                >
                  <Database className="h-3.5 w-3.5" aria-hidden="true" />
                  Refresh Feature Snapshots (Max 50)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={busyAction === "batch-pred"}
                  onClick={() =>
                    void runPost("batch-pred", "/api/v1/ml/predictions/batch", { batchSize: 25 }, (data) => {
                      const d = data as { predictedCount: number; fallbackCount: number };
                      setNotice(`Scored ${d.predictedCount} leads (${d.fallbackCount} using DETERMINISTIC_V1 fallback).`);
                      void loadTabData("overview");
                    })
                  }
                >
                  <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                  Run Batch Drop-Off & Predictions (Max 25)
                </Button>
              </PanelBody>
            </Panel>
          )}
        </div>
      )}

      {/* TAB 2: MODEL REGISTRY */}
      {activeTab === "models" && canInsights && (
        <Panel>
          <PanelHeader className="flex flex-wrap items-center justify-between gap-3">
            <PanelTitle>Model Registry (lead_conversion)</PanelTitle>
            {canManage && (
              <Button
                type="button"
                size="sm"
                loading={busyAction === "train"}
                onClick={() =>
                  void runPost("train", "/api/v1/ml/models/train", { modelName: "lead_conversion" }, (data) => {
                    const d = data as { outcome?: string };
                    setNotice(`Training completed with outcome: ${d.outcome ?? "recorded"}.`);
                    void loadTabData("models");
                  })
                }
              >
                Train Candidate Model
              </Button>
            )}
          </PanelHeader>
          <PanelBody className="overflow-x-auto">
            {models.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No ML model candidates trained yet. Refresh labeled snapshots first; DETERMINISTIC_V1 remains active.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Version</th>
                    <th className="py-2 pr-3">Family</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Tier</th>
                    <th className="py-2 pr-3">Samples</th>
                    <th className="py-2 pr-3">Holdout</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {models.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900">v{m.versionNumber}</td>
                      <td className="py-2.5 pr-3 text-slate-700">{m.modelFamily}</td>
                      <td className="py-2.5 pr-3">
                        <Badge variant={tierBadgeVariant(m.isActive ? "ACTIVE" : m.status)}>
                          {m.isActive ? "ACTIVE" : m.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3">{m.calibrationTier}</td>
                      <td className="py-2.5 pr-3">
                        {m.trainingSampleCount} (+{m.positiveSampleCount} / -{m.negativeSampleCount})
                      </td>
                      <td className="py-2.5 pr-3">{m.holdoutSampleCount}</td>
                      <td className="py-2.5 text-right">
                        {canManage && !m.isActive && m.status === "VALIDATED" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            loading={busyAction === `promote-${m.id}`}
                            onClick={() =>
                              void runPost(
                                `promote-${m.id}`,
                                `/api/v1/ml/models/${m.id}/promote`,
                                {},
                                () => {
                                  setNotice(`Model v${m.versionNumber} promoted.`);
                                  void loadTabData("models");
                                }
                              )
                            }
                          >
                            Promote
                          </Button>
                        )}
                        {canManage && m.isActive && (
                          <Button
                            type="button"
                            size="sm"
                            variant="danger"
                            loading={busyAction === `rb-${m.id}`}
                            onClick={() =>
                              void runPost(
                                `rb-${m.id}`,
                                `/api/v1/ml/models/${m.id}/rollback`,
                                {},
                                () => {
                                  setNotice(`Model v${m.versionNumber} rolled back.`);
                                  void loadTabData("models");
                                }
                              )
                            }
                          >
                            Rollback
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PanelBody>
        </Panel>
      )}

      {/* TAB 3: HYBRID SEARCH & EMBEDDINGS */}
      {activeTab === "embeddings" && (
        <div className="space-y-6">
          <Panel>
            <PanelHeader>
              <PanelTitle>Hybrid Property Search Playground</PanelTitle>
            </PanelHeader>
            <PanelBody className="space-y-4">
              <form
                className="flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runPost(
                    "search",
                    "/api/v1/ml/properties/search",
                    {
                      query: searchQuery || undefined,
                      propertyType: searchType || undefined,
                      limit: 10,
                    },
                    (data) => {
                      const d = data as {
                        items: HybridSearchItem[];
                        diagnostics: typeof searchDiag;
                      };
                      setSearchItems(d.items ?? []);
                      setSearchDiag(d.diagnostics);
                    }
                  );
                }}
              >
                <Input
                  className="min-w-[220px] flex-1"
                  placeholder="Search e.g. quiet seaside villa near ECR..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <Select
                  className="w-40"
                  aria-label="Property type filter"
                  value={searchType}
                  onChange={(e) => setSearchType(e.target.value)}
                >
                  <option value="">All Types</option>
                  <option value="APARTMENT">Apartment</option>
                  <option value="VILLA">Villa</option>
                  <option value="PLOT">Plot</option>
                  <option value="COMMERCIAL">Commercial</option>
                  <option value="PENTHOUSE">Penthouse</option>
                </Select>
                <Button type="submit" size="sm" loading={busyAction === "search"}>
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  Search
                </Button>
              </form>

              {searchDiag && (
                <div className="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                  <Badge variant={searchDiag.vectorUsed ? "success" : "neutral"}>
                    {searchDiag.searchMode}
                  </Badge>
                  <span>Latency: {searchDiag.latencyMs} ms</span>
                  {searchDiag.activeEmbeddingVersionTag && (
                    <span>Version: {searchDiag.activeEmbeddingVersionTag}</span>
                  )}
                  {searchDiag.fallbackReason && (
                    <span className="text-amber-700">Fallback: {searchDiag.fallbackReason}</span>
                  )}
                </div>
              )}

              {searchDiag && searchItems.length === 0 && (
                <p className="py-3 text-center text-xs text-slate-500">
                  No matching AVAILABLE properties found for this query.
                </p>
              )}

              {searchItems.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Property</th>
                        <th className="py-2 pr-3">Type</th>
                        <th className="py-2 pr-3">Hybrid</th>
                        <th className="py-2 pr-3">Semantic</th>
                        <th className="py-2 pr-3">FTS</th>
                        <th className="py-2 pr-3">Structured</th>
                        <th className="py-2">Behavioral</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {searchItems.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2.5 pr-3">
                            <p className="font-semibold text-slate-900">{item.title}</p>
                            <p className="text-[11px] text-slate-500">{item.location}</p>
                          </td>
                          <td className="py-2.5 pr-3">
                            {item.propertyType} {item.bhk ? `${item.bhk} BHK` : ""}
                          </td>
                          <td className="py-2.5 pr-3 font-mono font-semibold text-blue-700">
                            {fmtNum(item.hybridScore, 3)}
                          </td>
                          <td className="py-2.5 pr-3 font-mono">{fmtNum(item.scoreBreakdown.semanticScore, 3)}</td>
                          <td className="py-2.5 pr-3 font-mono">{fmtNum(item.scoreBreakdown.ftsKeywordScore, 3)}</td>
                          <td className="py-2.5 pr-3 font-mono">{fmtNum(item.scoreBreakdown.structuredFitScore, 3)}</td>
                          <td className="py-2.5 font-mono">{fmtNum(item.scoreBreakdown.behavioralScore, 3)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </PanelBody>
          </Panel>

          {canManage && (
            <Panel>
              <PanelHeader>
                <PanelTitle>Dual-Version Embedding Backfill</PanelTitle>
              </PanelHeader>
              <PanelBody className="space-y-4">
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Scope</label>
                    <Select
                      value={bfScope}
                      onChange={(e) => setBfScope(e.target.value as "PROPERTY" | "KNOWLEDGE_CHUNK")}
                    >
                      <option value="PROPERTY">PROPERTY</option>
                      <option value="KNOWLEDGE_CHUNK">KNOWLEDGE_CHUNK</option>
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Version Tag</label>
                    <Input value={bfTag} onChange={(e) => setBfTag(e.target.value)} className="w-40" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">Batch Size</label>
                    <Input
                      type="number"
                      min={1}
                      max={50}
                      value={bfBatch}
                      onChange={(e) => setBfBatch(e.target.value)}
                      className="w-24"
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    loading={busyAction === "bf"}
                    onClick={() =>
                      void runPost(
                        "bf",
                        "/api/v1/ml/embeddings/backfill",
                        {
                          scope: bfScope,
                          versionTag: bfTag,
                          batchSize: Number(bfBatch) || 25,
                          allowDownload: false,
                        },
                        (data) => {
                          const d = data as { embeddedCount: number; remainingCount: number; status: string };
                          setNotice(`Backfill batch finished: ${d.embeddedCount} embedded, ${d.remainingCount} remaining (${d.status}).`);
                          void loadTabData("embeddings");
                        }
                      )
                    }
                  >
                    Run Backfill Batch
                  </Button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Scope</th>
                        <th className="py-2 pr-3">Tag</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Progress</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {[...propVersions, ...kbVersions].length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-4 text-center text-slate-500">
                            No embedding versions registered yet.
                          </td>
                        </tr>
                      ) : (
                        [...propVersions, ...kbVersions].map((v) => (
                          <tr key={v.id}>
                            <td className="py-2 pr-3 font-medium">{v.scope}</td>
                            <td className="py-2 pr-3 font-mono">{v.versionTag}</td>
                            <td className="py-2 pr-3">
                              <Badge variant={tierBadgeVariant(v.isActive ? "ACTIVE" : v.status)}>
                                {v.isActive ? "ACTIVE" : v.status}
                              </Badge>
                            </td>
                            <td className="py-2 pr-3">
                              {v.completedCount} / {v.expectedCount}
                            </td>
                            <td className="py-2 text-right">
                              {!v.isActive && v.status === "READY" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  loading={busyAction === `act-${v.id}`}
                                  onClick={() =>
                                    void runPost(
                                      `act-${v.id}`,
                                      `/api/v1/ml/embeddings/versions/${v.id}/activate`,
                                      {},
                                      () => {
                                        setNotice(`Embedding version ${v.versionTag} is now ACTIVE.`);
                                        void loadTabData("embeddings");
                                      }
                                    )
                                  }
                                >
                                  Activate
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </PanelBody>
            </Panel>
          )}
        </div>
      )}

      {/* TAB 4: SALES FORECASTS */}
      {activeTab === "forecasts" && canInsights && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              Baseline conversion projections with Wilson 95% confidence bounds. Minimum{" "}
              <span className="font-semibold">{forecasts?.totals.minResolvedRequired ?? 30}</span> resolved leads required.
            </p>
            <Button
              type="button"
              size="sm"
              loading={busyAction === "gen-fc"}
              onClick={() =>
                void runPost(
                  "gen-fc",
                  "/api/v1/ml/forecasts/generate",
                  { horizons: [7, 30, 90] },
                  (data) => {
                    setForecasts(data as ForecastPayload);
                    setNotice("Generated 7/30/90-day baseline forecasts.");
                  }
                )
              }
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              Generate Forecasts
            </Button>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {[7, 30, 90].map((h) => {
              const row = forecasts?.forecasts.find((f) => f.horizonDays === h);
              return (
                <Panel key={h}>
                  <PanelHeader className="flex items-center justify-between">
                    <PanelTitle>{h}-Day Forecast</PanelTitle>
                    <Badge variant={tierBadgeVariant(row?.calibrationTier ?? "INSUFFICIENT_DATA")}>
                      {row?.calibrationTier ?? "INSUFFICIENT_DATA"}
                    </Badge>
                  </PanelHeader>
                  <PanelBody className="space-y-2">
                    <p className="text-2xl font-semibold text-slate-900">
                      {row?.predictedConversions !== null && row?.predictedConversions !== undefined
                        ? fmtNum(row.predictedConversions, 1)
                        : "—"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {row?.lowerBound !== null && row?.lowerBound !== undefined
                        ? `95% CI: ${fmtNum(row.lowerBound, 1)} – ${fmtNum(row.upperBound, 1)} conversions`
                        : "Insufficient resolved lead history"}
                    </p>
                    {row?.summary && <p className="text-[11px] text-slate-600">{row.summary}</p>}
                  </PanelBody>
                </Panel>
              );
            })}
          </div>

          <Panel>
            <PanelHeader>
              <PanelTitle>Source Performance Breakdown</PanelTitle>
            </PanelHeader>
            <PanelBody className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Source</th>
                    <th className="py-2 pr-3">Total</th>
                    <th className="py-2 pr-3">Resolved</th>
                    <th className="py-2 pr-3">Converted</th>
                    <th className="py-2 pr-3">Active</th>
                    <th className="py-2">Conv. Rate (95% CI)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(forecasts?.sourceBreakdown ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-500">
                        No leads found for source analysis.
                      </td>
                    </tr>
                  ) : (
                    (forecasts?.sourceBreakdown ?? []).map((s) => (
                      <tr key={s.source}>
                        <td className="py-2 pr-3 font-medium text-slate-900">{s.source}</td>
                        <td className="py-2 pr-3">{s.totalLeads}</td>
                        <td className="py-2 pr-3">{s.resolvedLeads}</td>
                        <td className="py-2 pr-3">{s.convertedLeads}</td>
                        <td className="py-2 pr-3">{s.activeLeads}</td>
                        <td className="py-2 font-mono">
                          {s.conversionRate !== null
                            ? `${fmtPct(s.conversionRate)} (${fmtPct(s.ciLow)}–${fmtPct(s.ciHigh)})`
                            : "—"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </PanelBody>
          </Panel>
        </div>
      )}

      {/* TAB 5: DROP-OFF RISK & MONITORING */}
      {activeTab === "monitoring" && (
        <div className="space-y-6">
          {canInsights && monitoring && (
            <div className="grid gap-6 lg:grid-cols-2">
              <Panel>
                <PanelHeader>
                  <PanelTitle>Prediction Distribution (30d)</PanelTitle>
                </PanelHeader>
                <PanelBody className="space-y-2.5">
                  <p className="text-[11px] text-slate-500">
                    Distribution and engine comparisons use up to {monitoring.predictions.analysisSampleLimit.toLocaleString()} recent prediction rows. Window totals and fallback rates are exact.
                  </p>
                  {monitoring.predictions.distribution.map((b) => (
                    <div key={b.bucket} className="space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>{b.bucket}</span>
                        <span className="font-mono font-semibold">{b.count}</span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded bg-slate-100">
                        <div
                          className="h-full rounded bg-blue-700"
                          style={{ width: `${Math.round((b.count / maxHist) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </PanelBody>
              </Panel>

              <Panel>
                <PanelHeader>
                  <PanelTitle>Feature Drift (PSI) & Engine Comparison</PanelTitle>
                </PanelHeader>
                <PanelBody className="space-y-3 text-xs">
                  {monitoring.driftIndicators.map((d) => (
                    <div key={d.featureName} className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <div>
                        <p className="font-mono font-medium text-slate-900">{d.featureName}</p>
                        <p className="text-[11px] text-slate-500">
                          Baseline: {d.baselineCount} | Current: {d.currentCount}
                        </p>
                      </div>
                      <div className="text-right">
                        <Badge variant={tierBadgeVariant(d.status)}>{d.status}</Badge>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                          PSI: {d.psi !== null ? fmtNum(d.psi, 3) : "—"}
                        </p>
                      </div>
                    </div>
                  ))}
                  <div className="rounded bg-slate-50 p-3 text-[11px] text-slate-700">
                    <p className="font-semibold text-slate-900">ML_CONVERSION_V1 vs DETERMINISTIC_V1</p>
                    <p className="mt-1">
                      Paired leads: {monitoring.engineComparison.pairedLeadCount} | ML Mean:{" "}
                      {fmtPct(monitoring.engineComparison.meanMlProbability)} | Det Mean:{" "}
                      {fmtPct(monitoring.engineComparison.meanDeterministicNormalized)} | MAD:{" "}
                      {fmtNum(monitoring.engineComparison.meanAbsoluteDifference, 3)}
                    </p>
                  </div>
                </PanelBody>
              </Panel>
            </div>
          )}

          <Panel>
            <PanelHeader>
              <PanelTitle>Leads Ranked by Drop-Off Risk</PanelTitle>
            </PanelHeader>
            <PanelBody className="overflow-x-auto">
              {atRisk.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No scored leads yet. Run predictions from Lead Detail or Batch Operations.
                </p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Lead</th>
                      <th className="py-2 pr-3">Stage</th>
                      <th className="py-2 pr-3">Drop-Off Risk</th>
                      <th className="py-2 pr-3">ML Prob</th>
                      <th className="py-2 pr-3">Engine</th>
                      <th className="py-2">Assigned</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {atRisk.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-3">
                          <Link
                            href={
                              isSuperAdmin
                                ? `/console/crm/leads/${row.leadId}?companyId=${companyId}`
                                : `/console/crm/leads/${row.leadId}`
                            }
                            className="font-semibold text-blue-700 hover:underline"
                          >
                            {row.lead.fullName}
                          </Link>
                        </td>
                        <td className="py-2 pr-3">{row.lead.status}</td>
                        <td className="py-2 pr-3">
                          <Badge
                            variant={
                              (row.dropOffRiskScore ?? 0) >= 0.7
                                ? "danger"
                                : (row.dropOffRiskScore ?? 0) >= 0.45
                                  ? "warning"
                                  : "success"
                            }
                          >
                            {fmtPct(row.dropOffRiskScore)}
                          </Badge>
                        </td>
                        <td className="py-2 pr-3 font-mono">{fmtPct(row.conversionProbability)}</td>
                        <td className="py-2 pr-3 text-[11px] text-slate-600">{row.scoringEngine}</td>
                        <td className="py-2 text-slate-600">{row.lead.assignedToUser?.fullName ?? "Unassigned"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </PanelBody>
          </Panel>
        </div>
      )}
    </div>
  );
}
