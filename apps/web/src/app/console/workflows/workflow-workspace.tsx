"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Cpu,
  Eye,
  FlaskConical,
  GitBranch,
  History,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/ui/form-field";
import {
  Panel,
  PanelContent,
  PanelDescription,
  PanelHeader,
  PanelTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DataTableContainer,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { cn, formatTimestamp } from "@/lib/utils";
import { WORKFLOW_RUN_STATUS_VALUES, WORKFLOW_STATUS_VALUES, WORKFLOW_TRIGGER_TYPES } from "@/lib/workflow-constants";
import { WorkflowDagCanvas } from "./workflow-dag-canvas";
import type {
  AutomationEventItem,
  DryRunTraceStep,
  WorkerHealthStatus,
  WorkflowActionDispatchItem,
  WorkflowApprovalItem,
  WorkflowBuilderCatalog,
  WorkflowEdgeInput,
  WorkflowListItem,
  WorkflowNodeInput,
  WorkflowOverviewMetrics,
  WorkflowPresetBlueprint,
  WorkflowRunDetail,
  WorkflowRunItem,
  WorkflowTriggerType,
} from "./workflow-types";

type WorkspaceTab = "workflows" | "builder" | "simulator" | "runs" | "monitoring";

interface WorkflowWorkspaceProps {
  companyId: string;
  isSuperAdmin: boolean;
  tenantOptions: Array<{ id: string; name: string; slug: string }>;
  initialMetrics: WorkflowOverviewMetrics;
  initialWorkflows: WorkflowListItem[];
  presets: WorkflowPresetBlueprint[];
  initialRuns: WorkflowRunItem[];
  initialApprovals: WorkflowApprovalItem[];
  initialEvents: AutomationEventItem[];
  initialDispatches: WorkflowActionDispatchItem[];
  initialWorkerHealth: WorkerHealthStatus;
  catalog: WorkflowBuilderCatalog;
}

function workflowStatusBadge(status: string) {
  switch (status) {
    case "ACTIVE":
      return <Badge variant="success">ACTIVE</Badge>;
    case "PAUSED":
      return <Badge variant="warning">PAUSED</Badge>;
    case "ARCHIVED":
      return <Badge variant="neutral">ARCHIVED</Badge>;
    default:
      return <Badge variant="info">DRAFT</Badge>;
  }
}

function runStatusBadge(status: string) {
  switch (status) {
    case "COMPLETED":
    case "SENT":
      return <Badge variant="success">{status}</Badge>;
    case "RUNNING":
    case "PENDING":
    case "PROCESSING":
      return <Badge variant="info">{status}</Badge>;
    case "WAITING":
    case "WAITING_APPROVAL":
      return <Badge variant="warning">{status}</Badge>;
    case "NEEDS_RECONCILIATION":
    case "UNKNOWN_RECONCILE":
    case "FAILED":
    case "EXPIRED":
      return <Badge variant="danger">{status}</Badge>;
    default:
      return <Badge variant="neutral">{status}</Badge>;
  }
}

function formatCountdown(expiresAt: string, nowMs: number): { label: string; urgent: boolean; expired: boolean } {
  const diffMs = new Date(expiresAt).getTime() - nowMs;
  if (diffMs <= 0) {
    return { label: "Expired", urgent: true, expired: true };
  }
  const totalSec = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return { label: `${days}d ${hours % 24}h left`, urgent: false, expired: false };
  }
  if (hours > 0) {
    return { label: `${hours}h ${mins}m left`, urgent: hours < 2, expired: false };
  }
  return { label: `${mins}m left`, urgent: true, expired: false };
}

export function WorkflowWorkspace({
  companyId,
  isSuperAdmin,
  tenantOptions,
  initialMetrics,
  initialWorkflows,
  presets,
  initialRuns,
  initialApprovals,
  initialEvents,
  initialDispatches,
  initialWorkerHealth,
  catalog,
}: WorkflowWorkspaceProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<WorkspaceTab>("workflows");
  const [metrics, setMetrics] = React.useState<WorkflowOverviewMetrics>(initialMetrics);
  const [workflows, setWorkflows] = React.useState<WorkflowListItem[]>(initialWorkflows);
  const [runs, setRuns] = React.useState<WorkflowRunItem[]>(initialRuns);
  const [approvals, setApprovals] = React.useState<WorkflowApprovalItem[]>(initialApprovals);
  const [events, setEvents] = React.useState<AutomationEventItem[]>(initialEvents);
  const [dispatches, setDispatches] = React.useState<WorkflowActionDispatchItem[]>(initialDispatches);
  const [workerHealth, setWorkerHealth] = React.useState<WorkerHealthStatus>(initialWorkerHealth);

  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = React.useState<string | null>(null);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  // Directory filters
  const [searchTerm, setSearchTerm] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("");
  const [triggerFilter, setTriggerFilter] = React.useState<string>("");

  // Builder draft editor state
  const [selectedWorkflowId, setSelectedWorkflowId] = React.useState<string>(
    initialWorkflows[0]?.id ?? ""
  );
  const [draftName, setDraftName] = React.useState<string>(initialWorkflows[0]?.name ?? "");
  const [draftDescription, setDraftDescription] = React.useState<string>(
    initialWorkflows[0]?.description ?? ""
  );
  const [draftTriggerType, setDraftTriggerType] = React.useState<WorkflowTriggerType>(
    initialWorkflows[0]?.draftTriggerType ?? "lead.created"
  );
  const [draftTriggerConfig, setDraftTriggerConfig] = React.useState<Record<string, unknown>>(
    initialWorkflows[0]?.draftTriggerConfigJson ?? { eventType: "lead.created" }
  );
  const [draftNodes, setDraftNodes] = React.useState<WorkflowNodeInput[]>(
    initialWorkflows[0]?.draftNodesJson ?? []
  );
  const [draftEdges, setDraftEdges] = React.useState<WorkflowEdgeInput[]>(
    initialWorkflows[0]?.draftEdgesJson ?? []
  );
  const [builderDirty, setBuilderDirty] = React.useState(false);

  // Simulator state
  const [simWorkflowId, setSimWorkflowId] = React.useState<string>(
    initialWorkflows[0]?.id ?? ""
  );
  const [simLeadId, setSimLeadId] = React.useState<string>(catalog.sampleLeads[0]?.id ?? "");
  const [simResponded, setSimResponded] = React.useState(false);
  const [simVoiceAnswered, setSimVoiceAnswered] = React.useState(true);
  const [simVoiceQualified, setSimVoiceQualified] = React.useState(true);
  const [simPersistPreview, setSimPersistPreview] = React.useState(true);
  const [simResult, setSimResult] = React.useState<{
    runId: string | null;
    finalStatus: string;
    traces: DryRunTraceStep[];
  } | null>(null);

  // Runs / Approvals filters & detail modal
  const [runStatusFilter, setRunStatusFilter] = React.useState<string>("");
  const [includeDryRuns, setIncludeDryRuns] = React.useState<boolean>(true);
  const [approvalStatusFilter, setApprovalStatusFilter] = React.useState<string>("PENDING");
  const [dispatchStatusFilter, setDispatchStatusFilter] = React.useState<string>("");
  const [eventStatusFilter, setEventStatusFilter] = React.useState<string>("");

  // Dialogs
  const [createOpen, setCreateOpen] = React.useState(false);
  const [createName, setCreateName] = React.useState("");
  const [createDescription, setCreateDescription] = React.useState("");
  const [createPresetKey, setCreatePresetKey] = React.useState<string>("new-lead-multichannel");
  const [createTriggerType, setCreateTriggerType] =
    React.useState<WorkflowTriggerType>("lead.created");

  const [runDetail, setRunDetail] = React.useState<WorkflowRunDetail | null>(null);
  const [approvalModal, setApprovalModal] = React.useState<{
    approval: WorkflowApprovalItem;
    decision: "APPROVE" | "REJECT";
  } | null>(null);
  const [approvalNotes, setApprovalNotes] = React.useState("");

  const [reconcileModal, setReconcileModal] =
    React.useState<WorkflowActionDispatchItem | null>(null);
  const [reconcileResolution, setReconcileResolution] = React.useState<
    "CONFIRMED_SENT" | "CONFIRMED_NOT_SENT" | "PROVIDER_LOOKUP"
  >("CONFIRMED_NOT_SENT");
  const [reconcileNotes, setReconcileNotes] = React.useState("");

  const [archiveConfirm, setArchiveConfirm] = React.useState<WorkflowListItem | null>(null);

  // Live countdown ticker every 30s
  React.useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const scopedQuery = React.useCallback(
    (extra?: Record<string, string | undefined>) => {
      const sp = new URLSearchParams();
      if (isSuperAdmin && companyId) sp.set("companyId", companyId);
      if (extra) {
        for (const [k, v] of Object.entries(extra)) {
          if (v !== undefined && v !== "") sp.set(k, v);
        }
      }
      const qs = sp.toString();
      return qs ? `?${qs}` : "";
    },
    [companyId, isSuperAdmin]
  );

  const selectedWorkflow = React.useMemo(
    () => workflows.find((w) => w.id === selectedWorkflowId) ?? null,
    [selectedWorkflowId, workflows]
  );

  function loadWorkflowIntoBuilder(wf: WorkflowListItem) {
    setSelectedWorkflowId(wf.id);
    setDraftName(wf.name);
    setDraftDescription(wf.description ?? "");
    setDraftTriggerType(wf.draftTriggerType);
    setDraftTriggerConfig(wf.draftTriggerConfigJson ?? { eventType: wf.draftTriggerType });
    setDraftNodes(wf.draftNodesJson ?? []);
    setDraftEdges(wf.draftEdgesJson ?? []);
    setBuilderDirty(false);
    setSimWorkflowId(wf.id);
    setActiveTab("builder");
  }

  async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      const msg = json?.error?.message ?? `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return json.data as T;
  }

  const refreshAll = React.useCallback(async () => {
    setBusyAction("refresh");
    setBannerError(null);
    try {
      const [wfRes, runsRes, appRes, evtRes, healthRes] = await Promise.all([
        apiJson<{
          items: WorkflowListItem[];
          metrics: WorkflowOverviewMetrics;
        }>(
          `/api/v1/workflows${scopedQuery({
            status: statusFilter || undefined,
            triggerType: triggerFilter || undefined,
            search: searchTerm.trim() || undefined,
          })}`
        ),
        apiJson<{ items: WorkflowRunItem[] }>(
          `/api/v1/workflows/runs${scopedQuery({
            status: runStatusFilter || undefined,
            includeDryRuns: includeDryRuns ? "true" : "false",
          })}`
        ),
        apiJson<{ items: WorkflowApprovalItem[] }>(
          `/api/v1/workflows/approvals${scopedQuery({
            status: approvalStatusFilter || undefined,
          })}`
        ),
        apiJson<{
          events: AutomationEventItem[];
          dispatches: WorkflowActionDispatchItem[];
        }>(
          `/api/v1/workflows/events${scopedQuery({
            eventStatus: eventStatusFilter || undefined,
            dispatchStatus: dispatchStatusFilter || undefined,
          })}`
        ),
        apiJson<{ health: WorkerHealthStatus }>(
          `/api/v1/workflows/worker-health${scopedQuery()}`
        ),
      ]);

      setWorkflows(wfRes.items);
      setMetrics(wfRes.metrics);
      setRuns(runsRes.items);
      setApprovals(appRes.items);
      setEvents(evtRes.events);
      setDispatches(evtRes.dispatches);
      setWorkerHealth(healthRes.health);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to refresh workflow console.");
    } finally {
      setBusyAction(null);
    }
  }, [
    approvalStatusFilter,
    dispatchStatusFilter,
    eventStatusFilter,
    includeDryRuns,
    runStatusFilter,
    scopedQuery,
    searchTerm,
    statusFilter,
    triggerFilter,
  ]);

  async function handleCreateWorkflow(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction("create");
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const payload = createPresetKey
        ? {
            ...(isSuperAdmin ? { companyId } : {}),
            name: createName.trim(),
            description: createDescription.trim() || undefined,
            presetKey: createPresetKey,
          }
        : {
            ...(isSuperAdmin ? { companyId } : {}),
            name: createName.trim(),
            description: createDescription.trim() || undefined,
            graph: {
              triggerType: createTriggerType,
              triggerConfig: { eventType: createTriggerType },
              nodes: [
                {
                  id: "trigger_root",
                  type: "TRIGGER",
                  label: `Trigger: ${createTriggerType}`,
                  position: { x: 80, y: 160 },
                  config: { eventType: createTriggerType },
                },
                {
                  id: "crm_note_initial",
                  type: "CRM_ADD_NOTE",
                  label: "Record Automation Note",
                  position: { x: 380, y: 160 },
                  config: { note: "Workflow triggered for {{fullName}}." },
                },
              ],
              edges: [
                {
                  id: "edge_init_1",
                  source: "trigger_root",
                  target: "crm_note_initial",
                  sourceHandle: "default",
                },
              ],
              viewport: { x: 0, y: 0, zoom: 1 },
            },
          };

      const data = await apiJson<{ workflow: WorkflowListItem }>("/api/v1/workflows", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setCreateOpen(false);
      setCreateName("");
      setCreateDescription("");
      await refreshAll();
      loadWorkflowIntoBuilder(data.workflow);
      setBannerSuccess(`Created draft workflow '${data.workflow.name}'.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to create workflow.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveDraft() {
    if (!selectedWorkflowId) return;
    setBusyAction("save");
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const data = await apiJson<{ workflow: WorkflowListItem }>(
        `/api/v1/workflows/${selectedWorkflowId}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            ...(isSuperAdmin ? { companyId } : {}),
            name: draftName.trim(),
            description: draftDescription.trim() || null,
            graph: {
              triggerType: draftTriggerType,
              triggerConfig: draftTriggerConfig,
              nodes: draftNodes,
              edges: draftEdges,
              viewport: { x: 0, y: 0, zoom: 1 },
            },
          }),
        }
      );
      setWorkflows((prev) => prev.map((w) => (w.id === data.workflow.id ? data.workflow : w)));
      setBuilderDirty(false);
      setBannerSuccess(
        `Saved draft changes for '${data.workflow.name}'. Published versions remain immutable until re-published.`
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to save draft.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStatusTransition(
    workflow: WorkflowListItem,
    nextStatus: "ACTIVE" | "PAUSED" | "ARCHIVED"
  ) {
    setBusyAction(`status:${workflow.id}`);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      if (nextStatus === "ACTIVE" && builderDirty && workflow.id === selectedWorkflowId) {
        await handleSaveDraft();
      }
      const data = await apiJson<{ workflow: WorkflowListItem }>(
        `/api/v1/workflows/${workflow.id}/status`,
        {
          method: "POST",
          body: JSON.stringify({
            ...(isSuperAdmin ? { companyId } : {}),
            status: nextStatus,
          }),
        }
      );
      await refreshAll();
      setBannerSuccess(
        nextStatus === "ACTIVE"
          ? `Published immutable snapshot v${data.workflow.latestVersion} for '${data.workflow.name}'.`
          : `Updated workflow '${data.workflow.name}' to ${nextStatus}.`
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to update workflow status.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRunDryRun() {
    const targetId = simWorkflowId || selectedWorkflowId;
    if (!targetId) return;
    setBusyAction("dryrun");
    setBannerError(null);
    try {
      if (builderDirty && targetId === selectedWorkflowId) {
        await handleSaveDraft();
      }
      const data = await apiJson<{
        runId: string | null;
        finalStatus: string;
        traces: DryRunTraceStep[];
      }>(`/api/v1/workflows/${targetId}/test`, {
        method: "POST",
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          ...(simLeadId ? { leadId: simLeadId } : {}),
          persistPreviewRun: simPersistPreview,
          simulatedSignals: {
            customerResponded: simResponded,
            voiceAnswered: simVoiceAnswered,
            voiceQualified: simVoiceQualified,
          },
        }),
      });
      setSimResult(data);
      await refreshAll();
      setBannerSuccess("Isolated dry-run completed with zero external provider calls or CRM writes.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to run workflow dry-run.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleOpenRunDetail(runId: string) {
    setBusyAction(`detail:${runId}`);
    setBannerError(null);
    try {
      const data = await apiJson<{ run: WorkflowRunDetail }>(
        `/api/v1/workflows/runs/${runId}${scopedQuery()}`
      );
      setRunDetail(data.run);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to load run details.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetryRun(runId: string) {
    setBusyAction(`retry:${runId}`);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await apiJson(`/api/v1/workflows/runs/${runId}/retry`, {
        method: "POST",
        body: JSON.stringify(isSuperAdmin ? { companyId } : {}),
      });
      await refreshAll();
      if (runDetail?.id === runId) {
        await handleOpenRunDetail(runId);
      }
      setBannerSuccess("Retried workflow run cleanly.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Retry blocked.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCancelRun(runId: string) {
    setBusyAction(`cancel:${runId}`);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await apiJson(`/api/v1/workflows/runs/${runId}/cancel`, {
        method: "POST",
        body: JSON.stringify(isSuperAdmin ? { companyId } : {}),
      });
      await refreshAll();
      if (runDetail?.id === runId) {
        await handleOpenRunDetail(runId);
      }
      setBannerSuccess("Workflow run cancelled.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to cancel run.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSubmitApprovalDecision() {
    if (!approvalModal) return;
    setBusyAction("approval");
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const endpoint =
        approvalModal.decision === "APPROVE"
          ? `/api/v1/workflows/approvals/${approvalModal.approval.id}/approve`
          : `/api/v1/workflows/approvals/${approvalModal.approval.id}/reject`;

      await apiJson(endpoint, {
        method: "POST",
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          notes: approvalNotes.trim() || undefined,
        }),
      });
      setApprovalModal(null);
      setApprovalNotes("");
      await refreshAll();
      setBannerSuccess(
        approvalModal.decision === "APPROVE"
          ? "Approval recorded. Execution-time compliance was revalidated automatically."
          : "Approval rejected and run halted cleanly."
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Approval decision failed.");
      await refreshAll();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSubmitReconcile() {
    if (!reconcileModal) return;
    setBusyAction("reconcile");
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await apiJson(`/api/v1/workflows/runs/${reconcileModal.runId}/reconcile`, {
        method: "POST",
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          dispatchId: reconcileModal.id,
          resolution: reconcileResolution,
          notes: reconcileNotes.trim(),
        }),
      });
      setReconcileModal(null);
      setReconcileNotes("");
      await refreshAll();
      setBannerSuccess("Dispatch reconciliation recorded and run lock resolved safely.");
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to reconcile dispatch.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleOperatorDispatchSweep() {
    setBusyAction("sweep");
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await apiJson<{
        approvals: { expiredCount: number };
        events: { claimedEvents: number; runsDispatched: number };
        runs: { dueAdvanced: number; crashedRecovered: number };
      }>("/api/v1/workflows/dispatch-due", {
        method: "POST",
        body: JSON.stringify(isSuperAdmin ? { companyId } : {}),
      });
      await refreshAll();
      setBannerSuccess(
        `Supervised sweep finished: ${res.approvals.expiredCount} approvals expired, ${res.events.claimedEvents} events claimed (${res.events.runsDispatched} runs dispatched), ${res.runs.dueAdvanced} delayed runs resumed.`
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to run supervised sweep.");
    } finally {
      setBusyAction(null);
    }
  }

  const tabs: Array<{ id: WorkspaceTab; label: string; badge?: number }> = [
    { id: "workflows", label: "Directory & Presets", badge: metrics.totalWorkflows },
    { id: "builder", label: "Visual DAG Builder" },
    { id: "simulator", label: "Dry-Run Simulator" },
    {
      id: "runs",
      label: "Runs & Approvals",
      badge: metrics.pendingApprovals > 0 ? metrics.pendingApprovals : undefined,
    },
    {
      id: "monitoring",
      label: "Reconciliation & Worker",
      badge:
        metrics.unknownReconcileCount + metrics.deadLetterEvents > 0
          ? metrics.unknownReconcileCount + metrics.deadLetterEvents
          : undefined,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumb="Automation & Channels"
        title="Unified Workflow Builder"
        description="Event-driven CRM, WhatsApp, Email, and AI Voice orchestration with immutable published versions, approval gates, and idempotent dispatch reconciliation."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Switch Tenant"
                value={companyId}
                onChange={(e) => router.push(`/console/workflows?companyId=${e.target.value}`)}
                className="w-48"
              >
                {tenantOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void refreshAll()}
              disabled={busyAction === "refresh"}
            >
              <RefreshCw
                className={cn("mr-1.5 h-3.5 w-3.5", busyAction === "refresh" && "animate-spin")}
              />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setCreatePresetKey("new-lead-multichannel");
                setCreateOpen(true);
              }}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              New Workflow
            </Button>
          </div>
        }
      />

      {/* Provider Simulation & Worker Operational Honesty Banner */}
      <div className="flex flex-col gap-2 rounded-md border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <span className="font-semibold">
              SIMULATED Providers Active (₹0 Cost Safeguard)
            </span>
            <span className="ml-1.5 text-amber-900">
              WhatsApp, Email, and AI Voice nodes execute only in SIMULATED mode with runtime
              compliance checks. Continuous Celery Worker/Beat scheduling is verified against Redis;
              ensure the Celery Worker &amp; Beat services are running for automatic background ticks,
              or use Supervised Dispatch in Reconciliation &amp; Worker for on-demand sweeps.
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {workerHealth.workerStatus === "HEALTHY" ? (
            <Badge variant="success">Worker Heartbeat Healthy</Badge>
          ) : (
            <Badge variant="warning">Worker: {workerHealth.workerStatus}</Badge>
          )}
        </div>
      </div>

      {bannerError && <ErrorBanner title="Operation Error" message={bannerError} />}
      {bannerSuccess && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{bannerSuccess}</span>
          </div>
          <button
            type="button"
            className="text-emerald-700 hover:underline"
            onClick={() => setBannerSuccess(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "inline-flex items-center gap-2 border-b-2 px-3.5 py-2 text-xs font-medium transition-colors",
              activeTab === tab.id
                ? "border-blue-700 text-blue-800"
                : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
            )}
          >
            <span>{tab.label}</span>
            {tab.badge !== undefined && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.2 text-[10px] font-semibold",
                  activeTab === tab.id
                    ? "bg-blue-100 text-blue-800"
                    : "bg-slate-100 text-slate-700"
                )}
              >
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: WORKFLOW DIRECTORY & PRESETS */}
      {activeTab === "workflows" && (
        <div className="space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Panel>
              <PanelContent className="p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Active Workflows
                </p>
                <div className="mt-1 flex items-baseline justify-between">
                  <span className="text-2xl font-semibold text-slate-900">
                    {metrics.activeWorkflows}
                  </span>
                  <span className="text-xs text-slate-500">of {metrics.totalWorkflows} total</span>
                </div>
              </PanelContent>
            </Panel>
            <Panel>
              <PanelContent className="p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Runs Active / Waiting
                </p>
                <div className="mt-1 flex items-baseline justify-between">
                  <span className="text-2xl font-semibold text-slate-900">
                    {metrics.runsRunning + metrics.runsWaiting}
                  </span>
                  <span className="text-xs text-slate-500">
                    {metrics.runsCompleted} completed
                  </span>
                </div>
              </PanelContent>
            </Panel>
            <Panel>
              <PanelContent className="p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Pending Approvals
                </p>
                <div className="mt-1 flex items-baseline justify-between">
                  <span className="text-2xl font-semibold text-amber-700">
                    {metrics.pendingApprovals}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab("runs")}
                    className="text-xs font-medium text-blue-700 hover:underline"
                  >
                    Review Queue
                  </button>
                </div>
              </PanelContent>
            </Panel>
            <Panel>
              <PanelContent className="p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Needs Reconcile / Failed
                </p>
                <div className="mt-1 flex items-baseline justify-between">
                  <span
                    className={cn(
                      "text-2xl font-semibold",
                      metrics.unknownReconcileCount + metrics.deadLetterEvents > 0
                        ? "text-red-700"
                        : "text-slate-900"
                    )}
                  >
                    {metrics.unknownReconcileCount + metrics.deadLetterEvents}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab("monitoring")}
                    className="text-xs font-medium text-blue-700 hover:underline"
                  >
                    Inspect Ledger
                  </button>
                </div>
              </PanelContent>
            </Panel>
          </div>

          {/* Search & Filter Bar */}
          <Panel>
            <PanelHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <PanelTitle>Tenant Workflows</PanelTitle>
                <PanelDescription>
                  Published workflows snapshot immutable versions; draft edits stay isolated until
                  you click Publish.
                </PanelDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-52">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <Input
                    placeholder="Search workflows…"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-8"
                  />
                </div>
                <Select
                  aria-label="Filter workflow status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-36"
                >
                  <option value="">All Statuses</option>
                  {WORKFLOW_STATUS_VALUES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label="Filter workflow trigger"
                  value={triggerFilter}
                  onChange={(e) => setTriggerFilter(e.target.value)}
                  className="w-48"
                >
                  <option value="">All Triggers</option>
                  {WORKFLOW_TRIGGER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
                <Button size="sm" variant="secondary" onClick={() => void refreshAll()}>
                  Apply
                </Button>
              </div>
            </PanelHeader>
            <PanelContent>
              {workflows.length === 0 ? (
                <EmptyState
                  icon={GitBranch}
                  title="No workflows configured yet"
                  description="Create a workflow from an enterprise real estate preset below or start a custom DAG from scratch."
                  action={
                    <Button
                      size="sm"
                      onClick={() => {
                        setCreatePresetKey("new-lead-multichannel");
                        setCreateOpen(true);
                      }}
                    >
                      Create First Workflow
                    </Button>
                  }
                />
              ) : (
                <DataTableContainer>
                  <Table>
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>Workflow</TableHeaderCell>
                        <TableHeaderCell>Trigger</TableHeaderCell>
                        <TableHeaderCell>Status</TableHeaderCell>
                        <TableHeaderCell>Immutable Version</TableHeaderCell>
                        <TableHeaderCell>Updated</TableHeaderCell>
                        <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {workflows.map((wf) => (
                        <TableRow key={wf.id}>
                          <TableCell>
                            <div className="font-medium text-slate-900">{wf.name}</div>
                            {wf.description && (
                              <div className="max-w-md truncate text-xs text-slate-500">
                                {wf.description}
                              </div>
                            )}
                          </TableCell>
                          <TableCell>
                            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-800">
                              {wf.draftTriggerType}
                            </code>
                          </TableCell>
                          <TableCell>{workflowStatusBadge(wf.status)}</TableCell>
                          <TableCell>
                            {wf.latestVersion > 0 ? (
                              <span className="text-xs font-medium text-slate-800">
                                v{wf.latestVersion} (Locked)
                              </span>
                            ) : (
                              <span className="text-xs text-slate-500">Unpublished</span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">
                            {formatTimestamp(wf.updatedAt)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => loadWorkflowIntoBuilder(wf)}
                              >
                                <GitBranch className="mr-1 h-3 w-3" />
                                Builder
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setSimWorkflowId(wf.id);
                                  setActiveTab("simulator");
                                }}
                              >
                                <FlaskConical className="mr-1 h-3 w-3" />
                                Dry-Run
                              </Button>
                              {wf.status !== "ACTIVE" ? (
                                <Button
                                  size="sm"
                                  onClick={() => void handleStatusTransition(wf, "ACTIVE")}
                                  disabled={busyAction === `status:${wf.id}`}
                                >
                                  <Play className="mr-1 h-3 w-3" />
                                  Publish
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => void handleStatusTransition(wf, "PAUSED")}
                                  disabled={busyAction === `status:${wf.id}`}
                                >
                                  <Pause className="mr-1 h-3 w-3" />
                                  Pause
                                </Button>
                              )}
                              {wf.status !== "ARCHIVED" && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => setArchiveConfirm(wf)}
                                  aria-label={`Archive ${wf.name}`}
                                >
                                  <Archive className="h-3 w-3 text-slate-600" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </DataTableContainer>
              )}
            </PanelContent>
          </Panel>

          {/* Preset Blueprints */}
          <Panel>
            <PanelHeader>
              <PanelTitle>Verified Real Estate Automation Presets</PanelTitle>
              <PanelDescription>
                Pre-wired multi-channel sequences aligned with EstateAI CRM, compliance gates, and
                property inventory matching.
              </PanelDescription>
            </PanelHeader>
            <PanelContent>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {presets.map((preset) => (
                  <div
                    key={preset.key}
                    className="flex flex-col justify-between rounded-md border border-slate-200 bg-slate-50/50 p-4"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant="info">{preset.triggerType}</Badge>
                        <span className="text-[11px] font-medium text-slate-500">
                          {preset.nodes.length} nodes · {preset.edges.length} edges
                        </span>
                      </div>
                      <h4 className="mt-2 text-sm font-semibold text-slate-900">{preset.name}</h4>
                      <p className="mt-1 text-xs text-slate-600">{preset.description}</p>
                    </div>
                    <div className="mt-4 flex justify-end">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setCreatePresetKey(preset.key);
                          setCreateName(preset.name);
                          setCreateDescription(preset.description);
                          setCreateOpen(true);
                        }}
                      >
                        <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                        Use Preset
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </PanelContent>
          </Panel>
        </div>
      )}

      {/* TAB 2: VISUAL DAG BUILDER */}
      {activeTab === "builder" && (
        <div className="space-y-4">
          {!selectedWorkflow ? (
            <EmptyState
              icon={GitBranch}
              title="Select or create a workflow to open the Visual DAG Builder"
              description="Choose an existing workflow from the Directory or create a new blank or preset workflow."
              action={
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  New Workflow
                </Button>
              }
            />
          ) : (
            <>
              <Panel>
                <PanelContent className="p-4">
                  <div className="flex flex-col gap-3">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <FormField label="Active Draft Workflow" htmlFor="builder-wf-select">
                        <Select
                          id="builder-wf-select"
                          value={selectedWorkflowId}
                          onChange={(e) => {
                            const found = workflows.find((w) => w.id === e.target.value);
                            if (found) loadWorkflowIntoBuilder(found);
                          }}
                        >
                          {workflows.map((wf) => (
                            <option key={wf.id} value={wf.id}>
                              {wf.name} ({wf.status})
                            </option>
                          ))}
                        </Select>
                      </FormField>
                      <FormField label="Workflow Name" htmlFor="builder-wf-name">
                        <Input
                          id="builder-wf-name"
                          value={draftName}
                          onChange={(e) => {
                            setDraftName(e.target.value);
                            setBuilderDirty(true);
                          }}
                        />
                      </FormField>
                      <FormField label="Description" htmlFor="builder-wf-desc">
                        <Input
                          id="builder-wf-desc"
                          value={draftDescription}
                          onChange={(e) => {
                            setDraftDescription(e.target.value);
                            setBuilderDirty(true);
                          }}
                        />
                      </FormField>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                      <p className="text-[11px] text-slate-500">
                        Immutable Version Pinning: In-flight runs continue using their original
                        snapshot even while you edit and publish new drafts.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {workflowStatusBadge(selectedWorkflow.status)}
                        <Badge variant="neutral">
                          Published v{selectedWorkflow.latestVersion}
                        </Badge>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleSaveDraft()}
                          disabled={busyAction === "save"}
                        >
                          <Save className="mr-1.5 h-3.5 w-3.5" />
                          {builderDirty ? "Save Draft *" : "Save Draft"}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setSimWorkflowId(selectedWorkflow.id);
                            setActiveTab("simulator");
                          }}
                        >
                          <FlaskConical className="mr-1.5 h-3.5 w-3.5" />
                          Test Dry-Run
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => void handleStatusTransition(selectedWorkflow, "ACTIVE")}
                          disabled={busyAction === `status:${selectedWorkflow.id}`}
                        >
                          <Play className="mr-1.5 h-3.5 w-3.5" />
                          Publish v{selectedWorkflow.latestVersion + 1}
                        </Button>
                        {selectedWorkflow.status === "ACTIVE" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleStatusTransition(selectedWorkflow, "PAUSED")}
                          >
                            <Pause className="mr-1.5 h-3.5 w-3.5" />
                            Pause
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </PanelContent>
              </Panel>

              <WorkflowDagCanvas
                triggerType={draftTriggerType}
                triggerConfig={draftTriggerConfig}
                nodes={draftNodes}
                edges={draftEdges}
                catalog={catalog}
                onChange={(next) => {
                  setDraftTriggerType(next.triggerType);
                  setDraftTriggerConfig(next.triggerConfig);
                  setDraftNodes(next.nodes);
                  setDraftEdges(next.edges);
                  setBuilderDirty(true);
                }}
              />
            </>
          )}
        </div>
      )}

      {/* TAB 3: DRY-RUN SIMULATOR */}
      {activeTab === "simulator" && (
        <div className="space-y-4">
          <Panel>
            <PanelHeader>
              <PanelTitle>Isolated Dry-Run Simulator</PanelTitle>
              <PanelDescription>
                Executes against your draft DAG using read-only CRM snapshots. Never calls external
                providers or modifies CRM leads.
              </PanelDescription>
            </PanelHeader>
            <PanelContent className="grid grid-cols-1 gap-4 md:grid-cols-3 md:items-end">
              <FormField label="Workflow to Simulate" htmlFor="sim-wf-select">
                <Select
                  id="sim-wf-select"
                  value={simWorkflowId}
                  onChange={(e) => setSimWorkflowId(e.target.value)}
                >
                  {workflows.map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      {wf.name} ({wf.status})
                    </option>
                  ))}
                </Select>
              </FormField>

              <FormField label="Target CRM Lead (Optional)" htmlFor="sim-lead-select">
                <Select
                  id="sim-lead-select"
                  value={simLeadId}
                  onChange={(e) => setSimLeadId(e.target.value)}
                >
                  <option value="">Synthetic Sample Lead Preview</option>
                  {catalog.sampleLeads.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.fullName} ({l.status}
                      {l.preferredLocation ? ` · ${l.preferredLocation}` : ""})
                    </option>
                  ))}
                </Select>
              </FormField>

              <Button
                className="w-full"
                onClick={() => void handleRunDryRun()}
                disabled={!simWorkflowId || busyAction === "dryrun"}
              >
                <FlaskConical className="mr-1.5 h-3.5 w-3.5" />
                {busyAction === "dryrun" ? "Simulating…" : "Run Isolated Dry-Run"}
              </Button>

              <div className="flex flex-wrap items-center gap-4 rounded border border-slate-200 bg-slate-50 px-3 py-2.5 md:col-span-3">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  Simulated Signals:
                </span>
                <label className="flex items-center gap-2 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={simResponded}
                    onChange={(e) => setSimResponded(e.target.checked)}
                  />
                  Customer Responded
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={simVoiceAnswered}
                    onChange={(e) => setSimVoiceAnswered(e.target.checked)}
                  />
                  AI Voice Call Answered
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={simVoiceQualified}
                    onChange={(e) => setSimVoiceQualified(e.target.checked)}
                  />
                  Lead Qualified During Call
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={simPersistPreview}
                    onChange={(e) => setSimPersistPreview(e.target.checked)}
                  />
                  Save preview log in Run History
                </label>
              </div>
            </PanelContent>
          </Panel>

          <Panel>
            <PanelHeader>
              <PanelTitle>Execution Trace & Simulated Dispatches</PanelTitle>
              <PanelDescription>
                {simResult?.runId
                  ? `Preview Run ID: ${simResult.runId}`
                  : "Execute a dry-run to inspect every branch decision, compliance check, and template render."}
              </PanelDescription>
            </PanelHeader>
            <PanelContent>
              {!simResult ? (
                <EmptyState
                  icon={FlaskConical}
                  title="No dry-run trace yet"
                  description="Select a workflow and click Run Isolated Dry-Run to trace steps without affecting CRM or messaging channels."
                />
              ) : (
                <div className="space-y-4">
                  <div className="rounded border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                    <strong>Dry-Run Summary:</strong> Status {simResult.finalStatus} ·{" "}
                    {simResult.traces.length} steps traced · Target Lead:{" "}
                    {catalog.sampleLeads.find((l) => l.id === simLeadId)?.fullName ??
                      "Synthetic Preview"}
                  </div>
                  <DataTableContainer>
                    <Table>
                      <TableHead>
                        <TableRow>
                          <TableHeaderCell>#</TableHeaderCell>
                          <TableHeaderCell>Step</TableHeaderCell>
                          <TableHeaderCell>Branch / Reason</TableHeaderCell>
                          <TableHeaderCell>Status</TableHeaderCell>
                          <TableHeaderCell>Simulated Output</TableHeaderCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {simResult.traces.map((t, idx) => {
                          const branchLabel =
                            typeof t.simulatedOutput?.simulatedBranch === "string"
                              ? t.simulatedOutput.simulatedBranch
                              : typeof t.simulatedOutput?.branch === "string"
                                ? t.simulatedOutput.branch
                                : null;
                          return (
                            <TableRow key={`${t.nodeId}-${idx}`}>
                              <TableCell className="text-xs text-slate-500">{idx + 1}</TableCell>
                              <TableCell>
                                <div className="text-xs font-semibold text-slate-900">
                                  {t.nodeLabel}
                                </div>
                                <div className="text-[11px] text-slate-500">{t.nodeType}</div>
                              </TableCell>
                              <TableCell>
                                {branchLabel ? (
                                  <Badge variant="info">{branchLabel}</Badge>
                                ) : t.complianceReason ? (
                                  <span className="text-[11px] text-amber-800">
                                    {t.complianceReason}
                                  </span>
                                ) : (
                                  <span className="text-xs text-slate-400">—</span>
                                )}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant={
                                    t.status.includes("SKIPPED") || t.status.includes("BLOCK")
                                      ? "warning"
                                      : "success"
                                  }
                                >
                                  {t.status}
                                </Badge>
                              </TableCell>
                              <TableCell>
                                <pre className="max-w-md overflow-x-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-1.5 text-[10px] text-slate-700">
                                  {JSON.stringify(t.simulatedOutput, null, 2)}
                                </pre>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </DataTableContainer>
                </div>
              )}
            </PanelContent>
          </Panel>
        </div>
      )}

      {/* TAB 4: RUNS & HUMAN APPROVAL QUEUE */}
      {activeTab === "runs" && (
        <div className="space-y-5">
          {/* Human Approval Queue */}
          <Panel>
            <PanelHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <PanelTitle>Human Approval Queue</PanelTitle>
                <PanelDescription>
                  Communication steps gated for human review. Approvals expire automatically;
                  runtime compliance is revalidated after approval before dispatch.
                </PanelDescription>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  aria-label="Filter approval status"
                  value={approvalStatusFilter}
                  onChange={(e) => setApprovalStatusFilter(e.target.value)}
                  className="w-40"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="APPROVED">APPROVED</option>
                  <option value="REJECTED">REJECTED</option>
                  <option value="EXPIRED">EXPIRED</option>
                  <option value="">All Statuses</option>
                </Select>
                <Button size="sm" variant="secondary" onClick={() => void refreshAll()}>
                  Filter
                </Button>
              </div>
            </PanelHeader>
            <PanelContent>
              {approvals.length === 0 ? (
                <EmptyState
                  icon={ShieldCheck}
                  title="No matching workflow approval requests"
                  description="When an AI-drafted or gated communication step pauses for review, it appears here with its expiration timer."
                />
              ) : (
                <DataTableContainer>
                  <Table>
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>Workflow / Lead</TableHeaderCell>
                        <TableHeaderCell>Channel &amp; Action</TableHeaderCell>
                        <TableHeaderCell>Draft Preview</TableHeaderCell>
                        <TableHeaderCell>Status / Expiration</TableHeaderCell>
                        <TableHeaderCell className="text-right">Decision</TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {approvals.map((app) => {
                        const countdown = formatCountdown(app.expiresAt, nowMs);
                        return (
                          <TableRow key={app.id}>
                            <TableCell>
                              <div className="text-xs font-semibold text-slate-900">
                                {app.run?.workflow?.name ?? "Workflow Run"}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Lead: {app.lead?.fullName ?? "Unlinked"}
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge variant="info">{app.channel ?? "CRM"}</Badge>
                              <div className="mt-1 text-[11px] text-slate-600">
                                {app.actionType}
                              </div>
                            </TableCell>
                            <TableCell>
                              <pre className="max-w-xs overflow-x-auto whitespace-pre-wrap rounded bg-slate-50 p-1.5 text-[10px] text-slate-700">
                                {JSON.stringify(app.draftedPayloadJson, null, 2)}
                              </pre>
                            </TableCell>
                            <TableCell>
                              <div className="space-y-1">
                                {runStatusBadge(app.status)}
                                {app.status === "PENDING" && (
                                  <div
                                    className={cn(
                                      "flex items-center gap-1 text-[11px] font-medium",
                                      countdown.urgent ? "text-red-700" : "text-slate-600"
                                    )}
                                  >
                                    <Clock className="h-3 w-3" />
                                    <span>{countdown.label}</span>
                                  </div>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              {app.status === "PENDING" ? (
                                <div className="inline-flex gap-1.5">
                                  <Button
                                    size="sm"
                                    onClick={() => {
                                      setApprovalModal({ approval: app, decision: "APPROVE" });
                                      setApprovalNotes("");
                                    }}
                                  >
                                    <CheckCircle2 className="mr-1 h-3 w-3" />
                                    Approve
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="danger"
                                    onClick={() => {
                                      setApprovalModal({ approval: app, decision: "REJECT" });
                                      setApprovalNotes("");
                                    }}
                                  >
                                    <XCircle className="mr-1 h-3 w-3" />
                                    Reject
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-xs text-slate-500">
                                  {app.decidedAt ? formatTimestamp(app.decidedAt) : "Closed"}
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </DataTableContainer>
              )}
            </PanelContent>
          </Panel>

          {/* Execution History Table */}
          <Panel>
            <PanelHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <PanelTitle>Workflow Execution History</PanelTitle>
                <PanelDescription>
                  Each run pins an immutable WorkflowVersion snapshot at start. Inspect step logs,
                  approvals, and dispatches.
                </PanelDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={includeDryRuns}
                    onChange={(e) => setIncludeDryRuns(e.target.checked)}
                  />
                  Include Dry-Runs
                </label>
                <Select
                  aria-label="Filter run status"
                  value={runStatusFilter}
                  onChange={(e) => setRunStatusFilter(e.target.value)}
                  className="w-44"
                >
                  <option value="">All Run Statuses</option>
                  {WORKFLOW_RUN_STATUS_VALUES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
                <Button size="sm" variant="secondary" onClick={() => void refreshAll()}>
                  Apply
                </Button>
              </div>
            </PanelHeader>
            <PanelContent>
              {runs.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="No workflow runs recorded yet"
                  description="Publish a workflow or execute an isolated dry-run to see execution history."
                />
              ) : (
                <DataTableContainer>
                  <Table>
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>Workflow &amp; Version</TableHeaderCell>
                        <TableHeaderCell>Lead</TableHeaderCell>
                        <TableHeaderCell>Status</TableHeaderCell>
                        <TableHeaderCell>Steps</TableHeaderCell>
                        <TableHeaderCell>Started</TableHeaderCell>
                        <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {runs.map((run) => (
                        <TableRow key={run.id}>
                          <TableCell>
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-slate-900">
                                {run.workflow?.name ?? run.workflowId}
                              </span>
                              {run.isDryRun && <Badge variant="info">DRY RUN</Badge>}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Pinned v{run.workflowVersion?.version ?? "?"} · {run.id.slice(0, 8)}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs text-slate-700">
                            {run.lead?.fullName ?? "Synthetic / None"}
                          </TableCell>
                          <TableCell>
                            {runStatusBadge(run.status)}
                            {run.errorMessage && (
                              <div className="mt-1 max-w-xs truncate text-[10px] text-red-700">
                                {run.errorMessage}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-slate-700">
                            {run.stepsExecuted} / {run.maxSteps}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">
                            {formatTimestamp(run.startedAt)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex gap-1.5">
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => void handleOpenRunDetail(run.id)}
                              >
                                <Eye className="mr-1 h-3 w-3" />
                                Inspect
                              </Button>
                              {(run.status === "FAILED" || run.status === "NEEDS_RECONCILIATION") && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => void handleRetryRun(run.id)}
                                  disabled={busyAction === `retry:${run.id}`}
                                >
                                  <RotateCcw className="mr-1 h-3 w-3" />
                                  Retry
                                </Button>
                              )}
                              {["PENDING", "RUNNING", "WAITING", "WAITING_APPROVAL"].includes(
                                run.status
                              ) && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => void handleCancelRun(run.id)}
                                  disabled={busyAction === `cancel:${run.id}`}
                                >
                                  Cancel
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </DataTableContainer>
              )}
            </PanelContent>
          </Panel>
        </div>
      )}

      {/* TAB 5: RECONCILIATION, DEAD-LETTER & WORKER HEALTH */}
      {activeTab === "monitoring" && (
        <div className="space-y-5">
          {/* Worker Health & Supervised Sweep */}
          <Panel>
            <PanelHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <PanelTitle>Celery Worker, Beat Schedule &amp; Redis Health</PanelTitle>
                <PanelDescription>
                  Celery Worker/Beat 30s scheduling, Redis distributed locking, and heartbeat
                  monitoring are verified. Live status below reflects whether Worker/Beat processes
                  are currently running; use the supervised operator sweep below for on-demand
                  approval expirations, due delays, and outbox processing.
                </PanelDescription>
              </div>
              <Button
                size="sm"
                onClick={() => void handleOperatorDispatchSweep()}
                disabled={busyAction === "sweep"}
              >
                <Cpu className="mr-1.5 h-3.5 w-3.5" />
                {busyAction === "sweep" ? "Running Sweep…" : "Run Supervised Dispatch Sweep"}
              </Button>
            </PanelHeader>
            <PanelContent>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div className="rounded border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">
                    Worker State
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <Activity className="h-4 w-4 text-slate-600" />
                    <span className="text-sm font-semibold text-slate-900">
                      {workerHealth.workerStatus}
                    </span>
                  </div>
                </div>
                <div className="rounded border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">
                    Redis Connection
                  </div>
                  <div className="mt-1">
                    {workerHealth.redisConnected ? (
                      <Badge variant="success">CONNECTED</Badge>
                    ) : (
                      <Badge variant="danger">DISCONNECTED</Badge>
                    )}
                  </div>
                </div>
                <div className="rounded border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">
                    Last Beat Heartbeat
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">
                    {workerHealth.heartbeat?.timestamp
                      ? formatTimestamp(workerHealth.heartbeat.timestamp)
                      : "No active beat heartbeat"}
                  </div>
                </div>
                <div className="rounded border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">
                    Queue Backlog &amp; Stale Locks
                  </div>
                  <div className="mt-1 text-xs font-semibold text-slate-900">
                    {workerHealth.queues.pendingEvents} pending ·{" "}
                    {workerHealth.queues.abandonedEvents} abandoned ·{" "}
                    {workerHealth.queues.overdueWaitingRuns} due runs
                  </div>
                </div>
              </div>
            </PanelContent>
          </Panel>

          {/* Two-Phase Action Dispatch & UNKNOWN_RECONCILE Ledger */}
          <Panel>
            <PanelHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <PanelTitle>Action Dispatch Intent Ledger &amp; Reconciliation</PanelTitle>
                <PanelDescription>
                  Dispatches in UNKNOWN_RECONCILE block blind retries to guarantee idempotent
                  external safety until explicitly reconciled.
                </PanelDescription>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  aria-label="Filter dispatch status"
                  value={dispatchStatusFilter}
                  onChange={(e) => setDispatchStatusFilter(e.target.value)}
                  className="w-48"
                >
                  <option value="">All Dispatches</option>
                  <option value="UNKNOWN_RECONCILE">UNKNOWN_RECONCILE</option>
                  <option value="SENT">SENT</option>
                  <option value="FAILED">FAILED</option>
                  <option value="INTENT_RECORDED">INTENT_RECORDED</option>
                </Select>
                <Button size="sm" variant="secondary" onClick={() => void refreshAll()}>
                  Filter
                </Button>
              </div>
            </PanelHeader>
            <PanelContent>
              {dispatches.length === 0 ? (
                <EmptyState
                  icon={Layers}
                  title="No action dispatch intents recorded"
                  description="Two-phase dispatch intents appear here before any WhatsApp, Email, or Voice call step is executed."
                />
              ) : (
                <DataTableContainer>
                  <Table>
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>Workflow / Run</TableHeaderCell>
                        <TableHeaderCell>Channel &amp; Mode</TableHeaderCell>
                        <TableHeaderCell>Idempotency Key</TableHeaderCell>
                        <TableHeaderCell>Status</TableHeaderCell>
                        <TableHeaderCell className="text-right">Reconciliation</TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {dispatches.map((d) => (
                        <TableRow key={d.id}>
                          <TableCell>
                            <div className="text-xs font-semibold text-slate-900">
                              {d.run?.workflow?.name ?? d.runId.slice(0, 8)}
                            </div>
                            <div className="text-[11px] text-slate-500">{d.actionType}</div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="neutral">{d.channel}</Badge>
                            <span className="ml-1.5 text-[11px] text-slate-600">
                              {d.providerMode}
                            </span>
                          </TableCell>
                          <TableCell>
                            <code className="block max-w-xs truncate rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700">
                              {d.providerIdempotencyKey}
                            </code>
                          </TableCell>
                          <TableCell>
                            {runStatusBadge(d.dispatchStatus)}
                            {d.reconciliationNotes && (
                              <div className="mt-1 max-w-xs truncate text-[10px] text-slate-600">
                                {d.reconciliationNotes}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {d.dispatchStatus === "UNKNOWN_RECONCILE" ? (
                              <Button
                                size="sm"
                                variant="danger"
                                onClick={() => {
                                  setReconcileModal(d);
                                  setReconcileResolution("CONFIRMED_NOT_SENT");
                                  setReconcileNotes("");
                                }}
                              >
                                <ShieldCheck className="mr-1 h-3 w-3" />
                                Reconcile
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => void handleOpenRunDetail(d.runId)}
                              >
                                View Run
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </DataTableContainer>
              )}
            </PanelContent>
          </Panel>

          {/* Outbox / Dead-Letter Events */}
          <Panel>
            <PanelHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <PanelTitle>Transactional Outbox &amp; Dead-Letter Events</PanelTitle>
                <PanelDescription>
                  Events persisted atomically inside CRM and channel database transactions.
                </PanelDescription>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  aria-label="Filter outbox event status"
                  value={eventStatusFilter}
                  onChange={(e) => setEventStatusFilter(e.target.value)}
                  className="w-40"
                >
                  <option value="">All Events</option>
                  <option value="PENDING">PENDING</option>
                  <option value="PROCESSING">PROCESSING</option>
                  <option value="COMPLETED">COMPLETED</option>
                  <option value="FAILED">FAILED (Dead-Letter)</option>
                </Select>
                <Button size="sm" variant="secondary" onClick={() => void refreshAll()}>
                  Filter
                </Button>
              </div>
            </PanelHeader>
            <PanelContent>
              {events.length === 0 ? (
                <EmptyState
                  icon={Activity}
                  title="No automation outbox events"
                  description="CRM and channel domain events appear here automatically."
                />
              ) : (
                <DataTableContainer>
                  <Table>
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>Event Type</TableHeaderCell>
                        <TableHeaderCell>Aggregate</TableHeaderCell>
                        <TableHeaderCell>Status</TableHeaderCell>
                        <TableHeaderCell>Attempts</TableHeaderCell>
                        <TableHeaderCell>Last Error</TableHeaderCell>
                        <TableHeaderCell>Created</TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {events.map((evt) => (
                        <TableRow key={evt.id}>
                          <TableCell>
                            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-800">
                              {evt.eventType}
                            </code>
                          </TableCell>
                          <TableCell className="text-xs text-slate-700">
                            {evt.aggregateType} · {evt.aggregateId.slice(0, 8)}
                          </TableCell>
                          <TableCell>{runStatusBadge(evt.status)}</TableCell>
                          <TableCell className="text-xs text-slate-700">
                            {evt.attempts} / {evt.maxAttempts}
                          </TableCell>
                          <TableCell className="max-w-xs truncate text-xs text-red-700">
                            {evt.lastError ?? "—"}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">
                            {formatTimestamp(evt.createdAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </DataTableContainer>
              )}
            </PanelContent>
          </Panel>
        </div>
      )}

      {/* CREATE WORKFLOW DIALOG */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create New Automation Workflow</DialogTitle>
            <DialogDescription>
              Start from an enterprise real estate preset or create a clean blank DAG draft.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreateWorkflow(e)} className="space-y-3">
            <FormField label="Workflow Name" htmlFor="create-wf-name">
              <Input
                id="create-wf-name"
                required
                minLength={2}
                placeholder="e.g., VIP Buyer Multi-Channel Qualification"
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
              />
            </FormField>
            <FormField label="Starting Blueprint" htmlFor="create-wf-preset">
              <Select
                id="create-wf-preset"
                value={createPresetKey}
                onChange={(e) => setCreatePresetKey(e.target.value)}
              >
                <option value="">Blank Custom DAG</option>
                {presets.map((p) => (
                  <option key={p.key} value={p.key}>
                    Preset: {p.name}
                  </option>
                ))}
              </Select>
            </FormField>
            {!createPresetKey && (
              <FormField label="Initial Trigger Event" htmlFor="create-wf-trigger">
                <Select
                  id="create-wf-trigger"
                  value={createTriggerType}
                  onChange={(e) => setCreateTriggerType(e.target.value as WorkflowTriggerType)}
                >
                  {WORKFLOW_TRIGGER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
            <FormField label="Description (Optional)" htmlFor="create-wf-desc">
              <Input
                id="create-wf-desc"
                placeholder="Brief operational purpose for your team"
                value={createDescription}
                onChange={(e) => setCreateDescription(e.target.value)}
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busyAction === "create"}>
                {busyAction === "create" ? "Creating…" : "Create Draft Workflow"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* APPROVAL DECISION MODAL */}
      <Dialog open={Boolean(approvalModal)} onOpenChange={(o) => !o && setApprovalModal(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {approvalModal?.decision === "APPROVE"
                ? "Approve & Execute Workflow Step"
                : "Reject Pending Communication"}
            </DialogTitle>
            <DialogDescription>
              {approvalModal?.decision === "APPROVE"
                ? "Approval revalidates lead consent, opt-out, suppression, DND, working hours, and daily limits immediately before executing in SIMULATED mode."
                : "Rejecting cleanly halts this branch and logs your decision in audit logs."}
            </DialogDescription>
          </DialogHeader>
          {approvalModal && (
            <div className="space-y-3">
              <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-xs">
                <div>
                  <strong>Lead:</strong> {approvalModal.approval.lead?.fullName ?? "N/A"}
                </div>
                <div>
                  <strong>Action:</strong> {approvalModal.approval.actionType} (
                  {approvalModal.approval.channel ?? "CRM"})
                </div>
              </div>
              <FormField label="Reviewer Notes (Optional)" htmlFor="approval-notes-input">
                <Input
                  id="approval-notes-input"
                  placeholder="Optional compliance or review note"
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                />
              </FormField>
            </div>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setApprovalModal(null)}>
              Cancel
            </Button>
            <Button
              variant={approvalModal?.decision === "REJECT" ? "danger" : "primary"}
              onClick={() => void handleSubmitApprovalDecision()}
              disabled={busyAction === "approval"}
            >
              {busyAction === "approval"
                ? "Submitting…"
                : approvalModal?.decision === "APPROVE"
                  ? "Confirm Approve"
                  : "Confirm Reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* RECONCILIATION MODAL */}
      <Dialog open={Boolean(reconcileModal)} onOpenChange={(o) => !o && setReconcileModal(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reconcile Uncertain Dispatch (UNKNOWN_RECONCILE)</DialogTitle>
            <DialogDescription>
              Verify whether the external provider received the request before retrying or advancing
              the workflow run.
            </DialogDescription>
          </DialogHeader>
          {reconcileModal && (
            <div className="space-y-3">
              <div className="rounded border border-red-200 bg-red-50 p-2.5 text-xs text-red-900">
                <div>
                  <strong>Idempotency Key:</strong>{" "}
                  <code>{reconcileModal.providerIdempotencyKey}</code>
                </div>
                <div>
                  <strong>Channel:</strong> {reconcileModal.channel} ({reconcileModal.providerMode})
                </div>
              </div>
              <FormField label="Resolution Outcome" htmlFor="reconcile-resolution">
                <Select
                  id="reconcile-resolution"
                  value={reconcileResolution}
                  onChange={(e) =>
                    setReconcileResolution(
                      e.target.value as
                        | "CONFIRMED_SENT"
                        | "CONFIRMED_NOT_SENT"
                        | "PROVIDER_LOOKUP"
                    )
                  }
                >
                  <option value="CONFIRMED_NOT_SENT">
                    CONFIRMED_NOT_SENT (Safe to retry / reset dispatch)
                  </option>
                  <option value="CONFIRMED_SENT">
                    CONFIRMED_SENT (Mark delivered &amp; advance without resending)
                  </option>
                  <option value="PROVIDER_LOOKUP">
                    PROVIDER_LOOKUP (Query adapter by idempotency key)
                  </option>
                </Select>
              </FormField>
              <FormField label="Audit Justification Notes (Min 3 chars)" htmlFor="reconcile-notes">
                <Input
                  id="reconcile-notes"
                  required
                  minLength={3}
                  placeholder="Describe provider confirmation or reconciliation evidence"
                  value={reconcileNotes}
                  onChange={(e) => setReconcileNotes(e.target.value)}
                />
              </FormField>
            </div>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setReconcileModal(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => void handleSubmitReconcile()}
              disabled={busyAction === "reconcile" || reconcileNotes.trim().length < 3}
            >
              {busyAction === "reconcile" ? "Reconciling…" : "Confirm Reconciliation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* RUN DETAIL MODAL */}
      <Dialog open={Boolean(runDetail)} onOpenChange={(o) => !o && setRunDetail(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="h-4 w-4 text-slate-600" />
              <span>Run Execution Trace</span>
              {runDetail && runStatusBadge(runDetail.status)}
            </DialogTitle>
            <DialogDescription>
              {runDetail
                ? `Run ${runDetail.id} · Pinned Immutable Version v${runDetail.workflowVersion?.version ?? "?"}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {runDetail && (
            <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
              <div className="grid grid-cols-2 gap-2 rounded border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-4">
                <div>
                  <span className="text-slate-500">Lead:</span>{" "}
                  <strong className="text-slate-900">
                    {runDetail.lead?.fullName ?? "None"}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Steps:</span>{" "}
                  <strong className="text-slate-900">
                    {runDetail.stepsExecuted} / {runDetail.maxSteps}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Retries:</span>{" "}
                  <strong className="text-slate-900">{runDetail.retryCount}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Dry Run:</span>{" "}
                  <strong className="text-slate-900">{runDetail.isDryRun ? "Yes" : "No"}</strong>
                </div>
              </div>

              <div>
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase text-slate-700">
                  <Layers className="h-3.5 w-3.5" />
                  Step Execution Logs ({runDetail.stepLogs.length})
                </h4>
                {runDetail.stepLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No step logs recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {runDetail.stepLogs.map((log) => (
                      <div key={log.id} className="rounded border border-slate-200 p-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-slate-900">{log.nodeLabel}</span>
                            <span className="ml-2 text-[11px] text-slate-500">{log.nodeType}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {log.complianceReason && (
                              <Badge variant="warning">{log.complianceReason}</Badge>
                            )}
                            {runStatusBadge(log.status)}
                          </div>
                        </div>
                        {log.errorMessage && (
                          <p className="mt-1 text-[11px] text-red-700">{log.errorMessage}</p>
                        )}
                        <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap rounded bg-slate-50 p-1.5 text-[10px] text-slate-700">
                          {JSON.stringify(log.outputJson, null, 2)}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setRunDetail(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ARCHIVE CONFIRM DIALOG */}
      <Dialog open={Boolean(archiveConfirm)} onOpenChange={(o) => !o && setArchiveConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              Archive Workflow
            </DialogTitle>
            <DialogDescription>
              Archiving disables future runs for &ldquo;{archiveConfirm?.name}&rdquo; while
              preserving all immutable published versions, approval logs, and execution history.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setArchiveConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                if (!archiveConfirm) return;
                const target = archiveConfirm;
                setArchiveConfirm(null);
                await handleStatusTransition(target, "ARCHIVED");
              }}
            >
              Confirm Archive
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
