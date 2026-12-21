"use client";

import * as React from "react";
import { Eye, Filter, History, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { formatTimestamp } from "@/lib/utils";
import type { AgentRunDetailData, AgentRunListItem } from "./ai-agents-types";

interface ExecutionHistoryTabProps {
  initialRuns: AgentRunListItem[];
  initialTotal: number;
  companyId: string;
  isSuperAdmin: boolean;
  onError: (msg: string) => void;
}

function statusVariant(status: string) {
  if (status === "COMPLETED") return "success" as const;
  if (status === "WAITING_APPROVAL") return "warning" as const;
  if (status === "ESCALATED") return "info" as const;
  if (status === "FAILED") return "danger" as const;
  return "neutral" as const;
}

function outcomeVariant(outcome: string) {
  if (outcome === "EXECUTED") return "success" as const;
  if (outcome === "QUEUED_APPROVAL") return "warning" as const;
  if (outcome === "BLOCKED_COMPLIANCE" || outcome === "BLOCKED_RBAC" || outcome === "REJECTED") {
    return "danger" as const;
  }
  return "neutral" as const;
}

export function ExecutionHistoryTab({
  initialRuns,
  initialTotal,
  companyId,
  isSuperAdmin,
  onError,
}: ExecutionHistoryTabProps) {
  const [runs, setRuns] = React.useState<AgentRunListItem[]>(initialRuns);
  const [total, setTotal] = React.useState<number>(initialTotal);
  const [loading, setLoading] = React.useState(false);

  const [filters, setFilters] = React.useState({
    agentType: "",
    status: "",
    from: "",
    to: "",
    page: 1,
  });

  const [detailRun, setDetailRun] = React.useState<AgentRunDetailData | null>(null);
  const [loadingDetail, setLoadingDetail] = React.useState(false);

  React.useEffect(() => {
    setRuns(initialRuns);
    setTotal(initialTotal);
  }, [initialRuns, initialTotal]);

  async function fetchRuns(nextFilters = filters) {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (isSuperAdmin) qs.set("companyId", companyId);
      if (nextFilters.agentType) qs.set("agentType", nextFilters.agentType);
      if (nextFilters.status) qs.set("status", nextFilters.status);
      if (nextFilters.from) qs.set("from", nextFilters.from);
      if (nextFilters.to) qs.set("to", nextFilters.to);
      qs.set("page", String(nextFilters.page));
      qs.set("pageSize", "20");

      const res = await fetch(`/api/v1/ai-agents/runs?${qs.toString()}`);
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Failed to load AI execution history.");
        return;
      }
      setRuns(payload.data.items ?? []);
      setTotal(payload.data.total ?? 0);
    } catch {
      onError("Network error loading AI execution history.");
    } finally {
      setLoading(false);
    }
  }

  async function openRunDetail(runId: string) {
    setLoadingDetail(true);
    try {
      const qs = isSuperAdmin ? `?companyId=${companyId}` : "";
      const res = await fetch(`/api/v1/ai-agents/runs/${runId}${qs}`);
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Failed to load execution trace.");
        return;
      }
      setDetailRun(payload.data.run);
    } catch {
      onError("Network error loading run detail trace.");
    } finally {
      setLoadingDetail(false);
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-md border border-slate-200 bg-white p-3">
        <div className="min-w-[170px] flex-1">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Agent Type
          </label>
          <Select
            value={filters.agentType}
            onChange={(e) => setFilters((f) => ({ ...f, agentType: e.target.value, page: 1 }))}
          >
            <option value="">All Agents</option>
            <option value="CUSTOMER_CONVERSATION">CUSTOMER_CONVERSATION</option>
            <option value="LEAD_QUALIFICATION">LEAD_QUALIFICATION</option>
            <option value="PROPERTY_RECOMMENDATION">PROPERTY_RECOMMENDATION</option>
            <option value="FOLLOW_UP">FOLLOW_UP</option>
            <option value="APPOINTMENT">APPOINTMENT</option>
            <option value="LEAD_SCORING">LEAD_SCORING</option>
            <option value="SALES_INTELLIGENCE">SALES_INTELLIGENCE</option>
            <option value="MANAGER_ASSISTANT">MANAGER_ASSISTANT</option>
          </Select>
        </div>

        <div className="min-w-[150px] flex-1">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Status
          </label>
          <Select
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value, page: 1 }))}
          >
            <option value="">All Statuses</option>
            <option value="COMPLETED">COMPLETED</option>
            <option value="WAITING_APPROVAL">WAITING_APPROVAL</option>
            <option value="ESCALATED">ESCALATED</option>
            <option value="RUNNING">RUNNING</option>
            <option value="FAILED">FAILED</option>
          </Select>
        </div>

        <div className="min-w-[140px]">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            From Date
          </label>
          <Input
            type="date"
            value={filters.from}
            onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value, page: 1 }))}
          />
        </div>

        <div className="min-w-[140px]">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            To Date
          </label>
          <Input
            type="date"
            value={filters.to}
            onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value, page: 1 }))}
          />
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => fetchRuns(filters)}
          >
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            Apply
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              const reset = { agentType: "", status: "", from: "", to: "", page: 1 };
              setFilters(reset);
              void fetchRuns(reset);
            }}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </Button>
        </div>
      </div>

      <DataTableContainer>
        {runs.length === 0 ? (
          <EmptyState
            icon={History}
            title="No AI agent executions recorded"
            description="Agent runs from CRM Copilot, workflows, scoring, or Manager Assistant appear here with sanitized traces."
          />
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Timestamp</TableHeaderCell>
                <TableHeaderCell>Agent</TableHeaderCell>
                <TableHeaderCell>Lead / Channel</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Mode & Latency</TableHeaderCell>
                <TableHeaderCell>Idempotency Key</TableHeaderCell>
                <TableHeaderCell>Tools</TableHeaderCell>
                <TableHeaderCell className="text-right">Trace</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {runs.map((run) => (
                <TableRow key={run.id}>
                  <TableCell className="whitespace-nowrap text-xs text-slate-600">
                    {formatTimestamp(run.createdAt)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-[11px] font-medium text-slate-900">
                    {run.agentType}
                    {run.workflowRunId && (
                      <div className="text-[10px] text-slate-500">
                        WF: {run.workflowRunId.slice(0, 8)}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <div className="text-xs font-medium text-slate-900">
                      {run.lead?.fullName ?? "Company Scope"}
                    </div>
                    {run.channel && (
                      <div className="text-[11px] text-slate-500">{run.channel}</div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Badge variant={statusVariant(run.status)}>{run.status}</Badge>
                    {run.errorMessage && (
                      <p className="mt-1 max-w-[180px] truncate text-[11px] text-red-700">
                        {run.errorMessage}
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs">
                    <Badge variant={run.executionMode === "OLLAMA" ? "info" : "neutral"}>
                      {run.executionMode}
                    </Badge>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                      {run.latencyMs !== null ? `${run.latencyMs} ms` : "—"}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-[11px] text-slate-600">
                    <span title={run.idempotencyKey}>
                      {run.idempotencyKey.length > 26
                        ? `${run.idempotencyKey.slice(0, 26)}...`
                        : run.idempotencyKey}
                    </span>
                    {run.idempotencyKey.startsWith("wf:") && (
                      <div className="text-[10px] text-sky-700">workflow-step-idempotent</div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono tabular-nums">
                    {run._count.toolCalls}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={loadingDetail}
                      onClick={() => openRunDetail(run.id)}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Inspect
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DataTableContainer>

      <div className="flex items-center justify-between text-xs text-slate-600">
        <span>Showing {runs.length} of {total} runs</span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={filters.page <= 1 || loading}
            onClick={() => {
              const next = { ...filters, page: filters.page - 1 };
              setFilters(next);
              void fetchRuns(next);
            }}
          >
            Previous
          </Button>
          <span className="font-mono">Page {filters.page}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={runs.length < 20 || filters.page * 20 >= total || loading}
            onClick={() => {
              const next = { ...filters, page: filters.page + 1 };
              setFilters(next);
              void fetchRuns(next);
            }}
          >
            Next
          </Button>
        </div>
      </div>

      <Dialog open={Boolean(detailRun)} onOpenChange={(open) => !open && setDetailRun(null)}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Execution Trace — {detailRun?.agentType}</DialogTitle>
            <DialogDescription>
              Run ID: {detailRun?.id} · Idempotency Key: {detailRun?.idempotencyKey}
            </DialogDescription>
          </DialogHeader>

          {detailRun && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap gap-2">
                <Badge variant={statusVariant(detailRun.status)}>{detailRun.status}</Badge>
                <Badge variant="neutral">{detailRun.executionMode}</Badge>
                {detailRun.modelUsed && <Badge variant="info">{detailRun.modelUsed}</Badge>}
                {detailRun.latencyMs !== null && (
                  <Badge variant="neutral">{detailRun.latencyMs} ms</Badge>
                )}
              </div>

              {detailRun.errorMessage && (
                <div className="rounded border border-red-200 bg-red-50 p-3 text-red-800">
                  <span className="font-semibold">Failure Reason: </span>
                  {detailRun.errorMessage}
                </div>
              )}

              <div>
                <h4 className="mb-1.5 font-semibold uppercase tracking-wider text-slate-500">
                  Tool Call Audit Trail ({detailRun.toolCalls.length})
                </h4>
                {detailRun.toolCalls.length === 0 ? (
                  <p className="rounded border border-slate-200 bg-slate-50 p-3 text-slate-500">
                    No tool calls invoked during this run.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {detailRun.toolCalls.map((tc) => (
                      <div key={tc.id} className="rounded border border-slate-200 bg-slate-50 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {tc.toolName}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[11px] text-slate-500">
                              RBAC: {tc.permissionChecked}
                            </span>
                            <Badge variant={outcomeVariant(tc.outcome)}>{tc.outcome}</Badge>
                          </div>
                        </div>
                        {tc.workflowApproval && (
                          <div className="mt-1 text-[11px] text-slate-600">
                            Approval: <span className="font-semibold">{tc.workflowApproval.status}</span>{" "}
                            (expires {formatTimestamp(tc.workflowApproval.expiresAt)})
                          </div>
                        )}
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <div>
                            <div className="text-[10px] font-semibold uppercase text-slate-500">
                              Redacted Arguments
                            </div>
                            <pre className="mt-1 max-h-28 overflow-auto rounded bg-white p-2 font-mono text-[11px] text-slate-700">
                              {JSON.stringify(tc.argumentsJson, null, 2)}
                            </pre>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold uppercase text-slate-500">
                              Result Snapshot
                            </div>
                            <pre className="mt-1 max-h-28 overflow-auto rounded bg-white p-2 font-mono text-[11px] text-slate-700">
                              {JSON.stringify(tc.resultJson, null, 2)}
                            </pre>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <h4 className="mb-1 font-semibold uppercase tracking-wider text-slate-500">
                    Sanitized Input Snapshot
                  </h4>
                  <pre className="max-h-48 overflow-auto rounded border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-700">
                    {JSON.stringify(detailRun.inputSnapshotJson, null, 2)}
                  </pre>
                </div>
                <div>
                  <h4 className="mb-1 font-semibold uppercase tracking-wider text-slate-500">
                    Sanitized Output Snapshot
                  </h4>
                  <pre className="max-h-48 overflow-auto rounded border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-700">
                    {JSON.stringify(detailRun.outputJson, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
