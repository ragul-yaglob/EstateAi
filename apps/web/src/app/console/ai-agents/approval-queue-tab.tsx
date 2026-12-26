"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2, Clock, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/ui/form-field";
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
import { formatTimestamp } from "@/lib/utils";
import type { AiApprovalQueueItem } from "./ai-agents-types";

interface ApprovalQueueTabProps {
  initialApprovals: AiApprovalQueueItem[];
  canManageWorkflowApprovals: boolean;
  companyId: string;
  isSuperAdmin: boolean;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export function ApprovalQueueTab({
  initialApprovals,
  canManageWorkflowApprovals,
  companyId,
  isSuperAdmin,
  onError,
  onSuccess,
}: ApprovalQueueTabProps) {
  const [approvals, setApprovals] = React.useState<AiApprovalQueueItem[]>(initialApprovals);
  const [loading, setLoading] = React.useState(false);
  const [decisionModal, setDecisionModal] = React.useState<{
    item: AiApprovalQueueItem;
    mode: "APPROVE" | "REJECT";
  } | null>(null);
  const [notes, setNotes] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    setApprovals(initialApprovals);
  }, [initialApprovals]);

  async function refreshApprovals() {
    if (!canManageWorkflowApprovals) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (isSuperAdmin) qs.set("companyId", companyId);
      const res = await fetch(`/api/v1/workflows/approvals?${qs.toString()}`);
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Failed to refresh AI approvals.");
        return;
      }
      const allItems = (payload.data.items ?? []) as AiApprovalQueueItem[];
      setApprovals(
        allItems.filter(
          (a) =>
            a.actionType === "AI_RUN_AGENT" ||
            Boolean((a.draftedPayloadJson as Record<string, unknown>)?.isAiGenerated)
        )
      );
    } catch {
      onError("Network error refreshing approvals.");
    } finally {
      setLoading(false);
    }
  }

  async function submitDecision(e: React.FormEvent) {
    e.preventDefault();
    if (!decisionModal || !canManageWorkflowApprovals) return;

    if (decisionModal.mode === "REJECT" && notes.trim().length < 3) {
      onError("Please provide a rejection reason (at least 3 characters).");
      return;
    }

    setSubmitting(true);
    try {
      const actionPath = decisionModal.mode === "APPROVE" ? "approve" : "reject";
      const res = await fetch(
        `/api/v1/workflows/approvals/${decisionModal.item.id}/${actionPath}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(isSuperAdmin ? { companyId } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          }),
        }
      );
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? `Failed to ${actionPath} request.`);
        await refreshApprovals();
        return;
      }
      onSuccess(
        decisionModal.mode === "APPROVE"
          ? decisionModal.item.actionType === "AI_TOOL_ACTION"
            ? "Stage 7 approval recorded. The approved tenant-scoped AI action was processed without external dispatch."
            : "Approval granted and verified through execution-time compliance rules."
          : "Approval request rejected and workflow run halted safely."
      );
      setDecisionModal(null);
      setNotes("");
      await refreshApprovals();
    } catch {
      onError("Network error submitting approval decision.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!canManageWorkflowApprovals) {
    return (
      <div className="rounded-md border border-slate-200 bg-white p-6 text-xs text-slate-600">
        <p className="font-semibold text-slate-900">Approval Queue Restricted</p>
        <p className="mt-1">
          Reviewing and deciding AI communication or workflow approvals requires{" "}
          <span className="font-mono font-semibold">workflows:manage</span> permission
          (Company Owner / Company Admin). Server-side expiry and compliance checks remain enforced.
        </p>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
        <span>
          Backed by Stage 7 <span className="font-mono font-semibold">WorkflowApproval</span>:
          overdue items expire automatically via PostgreSQL <span className="font-mono">clock_timestamp()</span>{" "}
          and human approval never overrides opt-out or DND compliance.
        </span>
        <Button type="button" variant="secondary" size="sm" loading={loading} onClick={refreshApprovals}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Queue
        </Button>
      </div>

      <DataTableContainer>
        {approvals.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="No AI approvals in queue"
            description="Human-gated AI_RUN_AGENT workflow steps, standalone AI tool proposals, and AI-drafted communications will appear here for review."
          />
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Workflow / Action</TableHeaderCell>
                <TableHeaderCell>Lead & Channel</TableHeaderCell>
                <TableHeaderCell>Draft Payload</TableHeaderCell>
                <TableHeaderCell>Status & Expiry</TableHeaderCell>
                <TableHeaderCell className="text-right">Decision</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {approvals.map((app) => {
                const isExpiredLocal =
                  app.status === "EXPIRED" ||
                  (app.status === "PENDING" && new Date(app.expiresAt).getTime() <= Date.now());
                const effectiveStatus = isExpiredLocal ? "EXPIRED" : app.status;
                const canDecide = effectiveStatus === "PENDING";
                return (
                  <TableRow key={app.id}>
                    <TableCell>
                      <div className="font-medium text-slate-900">{app.run.workflow.name}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {app.actionType} · {app.nodeId}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {app.lead ? (
                        <Link
                          href={`/console/crm/leads/${app.lead.id}${isSuperAdmin ? `?companyId=${companyId}` : ""}`}
                          className="font-medium text-blue-700 hover:underline"
                        >
                          {app.lead.fullName}
                        </Link>
                      ) : (
                        <span className="text-slate-500">No linked lead</span>
                      )}
                      {app.channel && (
                        <div className="mt-0.5 text-[11px] text-slate-500">{app.channel}</div>
                      )}
                    </TableCell>
                    <TableCell className="max-w-xs">
                      <pre className="max-h-20 overflow-auto rounded border border-slate-200 bg-slate-50 p-1.5 font-mono text-[10px] text-slate-700">
                        {JSON.stringify(app.draftedPayloadJson, null, 2)}
                      </pre>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      <Badge
                        variant={
                          effectiveStatus === "APPROVED"
                            ? "success"
                            : effectiveStatus === "PENDING"
                              ? "warning"
                              : "danger"
                        }
                      >
                        {effectiveStatus}
                      </Badge>
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-500">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        Expires {formatTimestamp(app.expiresAt)}
                      </div>
                      {app.decisionNotes && (
                        <div className="mt-0.5 max-w-[200px] truncate text-[11px] text-slate-500">
                          Notes: {app.decisionNotes}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {canDecide ? (
                        <div className="flex justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              setNotes("");
                              setDecisionModal({ item: app, mode: "APPROVE" });
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Approve
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="danger"
                            onClick={() => {
                              setNotes("");
                              setDecisionModal({ item: app, mode: "REJECT" });
                            }}
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            Reject
                          </Button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">Closed</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DataTableContainer>

      <Dialog
        open={Boolean(decisionModal)}
        onOpenChange={(open) => !open && setDecisionModal(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {decisionModal?.mode === "APPROVE" ? "Approve AI Action" : "Reject AI Action"}
            </DialogTitle>
            <DialogDescription>
              {decisionModal?.mode === "APPROVE"
                ? "Execution-time consent, suppression, and DND checks will still be re-verified before execution."
                : "Rejecting cancels this waiting workflow run and records an audit trail."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={submitDecision} className="space-y-3">
            <FormField
              label={decisionModal?.mode === "REJECT" ? "Rejection Reason (Required)" : "Operator Notes (Optional)"}
              htmlFor="approval-decision-notes"
              required={decisionModal?.mode === "REJECT"}
            >
              <Input
                id="approval-decision-notes"
                required={decisionModal?.mode === "REJECT"}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  decisionModal?.mode === "REJECT"
                    ? "e.g. Incorrect property tier; follow up manually"
                    : "Optional approval verification note..."
                }
              />
            </FormField>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setDecisionModal(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={decisionModal?.mode === "REJECT" ? "danger" : "primary"}
                loading={submitting}
              >
                Confirm {decisionModal?.mode === "REJECT" ? "Rejection" : "Approval"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
