"use client";

import * as React from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { formatTimestamp } from "@/lib/utils";

interface WorkerState {
  status: "HEALTHY" | "IDLE" | "STALE" | "OFFLINE";
  heartbeat: {
    workerId?: string;
    timestamp?: string;
    pid?: number;
  } | null;
}

interface ReliabilityOverview {
  companyId: string | null;
  scope: "TENANT" | "PLATFORM";
  overallStatus: "HEALTHY" | "DEGRADED" | "CRITICAL";
  checkedAt: string;
  dependencies: {
    database: { connected: boolean; latencyMs: number };
    aiService: { reachable: boolean; status: string };
    redis: { connected: boolean };
  };
  workers: {
    workflow: WorkerState;
    mlTrain: WorkerState;
    mlEmbed: WorkerState;
    mlPredict: WorkerState;
  };
  queues: {
    pendingEvents: number;
    abandonedEvents: number;
    failedEvents: number;
    waitingRuns: number;
    overdueWaitingRuns: number;
    pendingApprovals: number;
    overdueApprovals: number;
    needsReconciliationRuns: number;
  };
  runtimeMetrics: {
    failedAgentRuns24h: number;
    waitingApprovalAgentRuns: number;
    staleRunningAiRuns: number;
    mlFallbackCount7d: number;
    failedComms24h: number;
  };
}

function workerBadgeVariant(status: "HEALTHY" | "IDLE" | "STALE" | "OFFLINE") {
  if (status === "HEALTHY") return "success" as const;
  if (status === "IDLE") return "neutral" as const;
  if (status === "STALE") return "warning" as const;
  return "danger" as const;
}

export function OperationsWorkspace({
  companyId,
  isSuperAdmin,
  initialOverview,
}: {
  companyId: string | null;
  isSuperAdmin: boolean;
  initialOverview: ReliabilityOverview;
}) {
  const [overview, setOverview] = React.useState<ReliabilityOverview>(initialOverview);
  const [loading, setLoading] = React.useState(false);
  const [recovering, setRecovering] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (isSuperAdmin && companyId) qs.set("companyId", companyId);
      const res = await fetch(`/api/v1/operations/reliability?${qs.toString()}`, {
        cache: "no-store",
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        throw new Error(payload?.error?.message ?? "Failed to refresh reliability overview.");
      }
      setOverview(payload.data.overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to refresh reliability overview.");
    } finally {
      setLoading(false);
    }
  }, [companyId, isSuperAdmin]);

  async function runRecovery(
    action:
      | "EXPIRE_OVERDUE_APPROVALS"
      | "RECOVER_ABANDONED_EVENTS"
      | "RECOVER_STALE_AI_RUNS"
      | "RUN_ALL_SAFE_RECOVERY"
  ) {
    if (!companyId) {
      setError("Select a specific tenant workspace before running tenant-scoped recovery.");
      return;
    }
    setRecovering(action);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/operations/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          action,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        throw new Error(payload?.error?.message ?? "Recovery execution failed.");
      }
      const r = payload.data.recovery;
      setNotice(
        `Recovery (${r.action}) completed: ${r.expiredApprovals} overdue approvals expired, ${r.requeuedEvents} abandoned events requeued, ${r.recoveredAiRuns} stale AI runs recovered.`
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recovery execution failed.");
    } finally {
      setRecovering(null);
    }
  }

  const workerRows: Array<{ label: string; queue: string; state: WorkerState }> = [
    { label: "Workflow Worker", queue: "workflows", state: overview.workers.workflow },
    { label: "ML Training Worker", queue: "ml_train", state: overview.workers.mlTrain },
    { label: "ML Embedding Worker", queue: "ml_embed", state: overview.workers.mlEmbed },
    { label: "ML Prediction Worker", queue: "ml_predict", state: overview.workers.mlPredict },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="Administration"
        title="System Reliability & Observability"
        description={`Scope: ${overview.scope} · Last checked ${formatTimestamp(overview.checkedAt)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={
                overview.overallStatus === "HEALTHY"
                  ? "success"
                  : overview.overallStatus === "DEGRADED"
                    ? "warning"
                    : "danger"
              }
            >
              {overview.overallStatus}
            </Badge>
            <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={loading}>
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Refresh
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner title="Reliability Error" message={error} />}

      {notice && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {notice}
          </span>
          <button
            type="button"
            className="text-xs font-medium text-emerald-700 hover:underline"
            onClick={() => setNotice(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Core Dependencies */}
      <div className="grid gap-4 md:grid-cols-3">
        <Panel>
          <PanelHeader>
            <PanelTitle className="flex items-center gap-2 text-sm">
              <Database className="h-4 w-4 text-blue-600" />
              PostgreSQL Database
            </PanelTitle>
          </PanelHeader>
          <PanelContent className="space-y-1 text-xs">
            <Badge variant={overview.dependencies.database.connected ? "success" : "danger"}>
              {overview.dependencies.database.connected ? "CONNECTED" : "UNAVAILABLE"}
            </Badge>
            <p className="text-slate-600">Query latency: {overview.dependencies.database.latencyMs} ms</p>
          </PanelContent>
        </Panel>

        <Panel>
          <PanelHeader>
            <PanelTitle className="flex items-center gap-2 text-sm">
              <Cpu className="h-4 w-4 text-violet-600" />
              Python FastAPI AI Service
            </PanelTitle>
          </PanelHeader>
          <PanelContent className="space-y-1 text-xs">
            <Badge variant={overview.dependencies.aiService.reachable ? "success" : "warning"}>
              {overview.dependencies.aiService.status.toUpperCase()}
            </Badge>
            <p className="text-slate-600">
              {overview.dependencies.aiService.reachable
                ? "AI/ML runtime reachable"
                : "Offline (deterministic fallbacks active)"}
            </p>
          </PanelContent>
        </Panel>

        <Panel>
          <PanelHeader>
            <PanelTitle className="flex items-center gap-2 text-sm">
              <Server className="h-4 w-4 text-emerald-600" />
              Redis Broker
            </PanelTitle>
          </PanelHeader>
          <PanelContent className="space-y-1 text-xs">
            <Badge variant={overview.dependencies.redis.connected ? "success" : "warning"}>
              {overview.dependencies.redis.connected ? "CONNECTED" : "OFFLINE"}
            </Badge>
            <p className="text-slate-600">Celery broker & heartbeat store</p>
          </PanelContent>
        </Panel>
      </div>

      {/* Isolated Worker Heartbeats */}
      <Panel>
        <PanelHeader>
          <PanelTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4 text-slate-600" />
            Isolated Celery Worker Queues
          </PanelTitle>
        </PanelHeader>
        <PanelContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {workerRows.map((w) => (
              <div key={w.queue} className="rounded-lg border border-slate-200 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{w.label}</span>
                  <Badge variant={workerBadgeVariant(w.state.status)}>{w.state.status}</Badge>
                </div>
                <p className="mt-1 font-mono text-[11px] text-slate-500">Queue: {w.queue}</p>
                <p className="mt-1 text-slate-500">
                  {w.state.heartbeat?.timestamp
                    ? `Heartbeat: ${formatTimestamp(w.state.heartbeat.timestamp)}`
                    : w.state.status === "IDLE"
                      ? "Idle (no ML task in last 90s)"
                      : "Unavailable / offline"}
                </p>
              </div>
            ))}
          </div>
        </PanelContent>
      </Panel>

      {/* Queue Backlog & Runtime Error Telemetry */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader>
            <PanelTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Workflow & Event Backlog
            </PanelTitle>
          </PanelHeader>
          <PanelContent className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div className="rounded border border-slate-200 p-2.5">
              <p className="text-slate-500">Pending Events</p>
              <p className="mt-1 text-lg font-semibold text-slate-900">
                {overview.queues.pendingEvents}
              </p>
            </div>
            <div className="rounded border border-slate-200 p-2.5">
              <p className="text-slate-500">Abandoned Leases</p>
              <p className="mt-1 text-lg font-semibold text-amber-700">
                {overview.queues.abandonedEvents}
              </p>
            </div>
            <div className="rounded border border-slate-200 p-2.5">
              <p className="text-slate-500">Overdue Approvals</p>
              <p className="mt-1 text-lg font-semibold text-amber-700">
                {overview.queues.overdueApprovals}
              </p>
            </div>
            <div className="rounded border border-slate-200 p-2.5">
              <p className="text-slate-500">Needs Reconcile</p>
              <p className="mt-1 text-lg font-semibold text-red-700">
                {overview.queues.needsReconciliationRuns}
              </p>
            </div>
          </PanelContent>
        </Panel>

        <Panel>
          <PanelHeader>
            <PanelTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="h-4 w-4 text-blue-600" />
              AI, ML & Channel Reliability
            </PanelTitle>
          </PanelHeader>
          <PanelContent className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div className="rounded border border-slate-200 p-2.5">
              <p className="text-slate-500">Failed AI Runs (24h)</p>
              <p className="mt-1 text-lg font-semibold text-slate-900">
                {overview.runtimeMetrics.failedAgentRuns24h}
              </p>
            </div>
            <div className="rounded border border-slate-200 p-2.5">
              <p className="text-slate-500">Stale AI Runs</p>
              <p className="mt-1 text-lg font-semibold text-amber-700">
                {overview.runtimeMetrics.staleRunningAiRuns}
              </p>
            </div>
            <div className="rounded border border-slate-200 p-2.5">
              <p className="text-slate-500">ML Fallbacks (7d)</p>
              <p className="mt-1 text-lg font-semibold text-slate-900">
                {overview.runtimeMetrics.mlFallbackCount7d}
              </p>
            </div>
            <div className="rounded border border-slate-200 p-2.5">
              <p className="text-slate-500">Failed Comms (24h)</p>
              <p className="mt-1 text-lg font-semibold text-red-700">
                {overview.runtimeMetrics.failedComms24h}
              </p>
            </div>
          </PanelContent>
        </Panel>
      </div>

      {/* Safe Tenant Recovery Controls */}
      <Panel>
        <PanelHeader>
          <PanelTitle className="flex items-center gap-2 text-base">
            <RotateCcw className="h-4 w-4 text-slate-600" />
            Safe Idempotent Recovery Controls
          </PanelTitle>
        </PanelHeader>
        <PanelContent className="space-y-3">
          <p className="text-xs text-slate-600">
            Recovery actions operate strictly within the selected tenant, preserve{" "}
            <code>UNKNOWN_RECONCILE</code> safety locks, never resend external messages, and write
            an immutable audit log entry.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!companyId || Boolean(recovering)}
              onClick={() => void runRecovery("EXPIRE_OVERDUE_APPROVALS")}
            >
              Expire Overdue Approvals
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!companyId || Boolean(recovering)}
              onClick={() => void runRecovery("RECOVER_ABANDONED_EVENTS")}
            >
              Requeue Abandoned Events
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!companyId || Boolean(recovering)}
              onClick={() => void runRecovery("RECOVER_STALE_AI_RUNS")}
            >
              Recover Stale AI Runs
            </Button>
            <Button
              size="sm"
              disabled={!companyId || Boolean(recovering)}
              onClick={() => void runRecovery("RUN_ALL_SAFE_RECOVERY")}
            >
              Run All Safe Recovery
            </Button>
          </div>
        </PanelContent>
      </Panel>
    </div>
  );
}
