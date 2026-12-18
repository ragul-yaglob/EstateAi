"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarCheck2, CheckCircle2, Plus, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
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
import { ErrorBanner } from "@/components/patterns/error-banner";
import { PriorityBadge } from "@/components/crm/crm-badges";
import { cn, formatTimestamp } from "@/lib/utils";
import { FOLLOW_UP_TYPE_VALUES, LEAD_PRIORITY_VALUES } from "@/lib/crm-constants";

type FollowUpTab = "today" | "overdue" | "upcoming" | "completed" | "all";

interface FollowUpRow {
  id: string;
  title: string;
  followUpType: string;
  priority: string;
  dueAt: string;
  completedAt: string | null;
  status: string;
  notes: string | null;
  outcome: string | null;
  lead: { id: string; fullName: string; phone: string | null; status: string };
  customer: { id: string; fullName: string } | null;
  assignedToUser: { id: string; fullName: string; role: string } | null;
}

interface FollowUpsWorkspaceProps {
  initialItems: FollowUpRow[];
  initialCounts: { today: number; overdue: number; upcoming: number; completed: number };
  initialTotal: number;
  leadOptions: Array<{ id: string; fullName: string; phone: string | null }>;
  companyId: string;
  isSuperAdmin: boolean;
  isSalesRep: boolean;
  canReassign: boolean;
  tenantOptions: Array<{ id: string; name: string; slug: string }>;
  salesTeam: Array<{ id: string; fullName: string }>;
}

export function FollowUpsWorkspace({
  initialItems,
  initialCounts,
  initialTotal,
  leadOptions,
  companyId,
  isSuperAdmin,
  isSalesRep,
  canReassign,
  tenantOptions,
  salesTeam,
}: FollowUpsWorkspaceProps) {
  const [items, setItems] = React.useState<FollowUpRow[]>(initialItems);
  const [counts, setCounts] = React.useState(initialCounts);
  const [total, setTotal] = React.useState(initialTotal);
  const [activeCompanyId, setActiveCompanyId] = React.useState(companyId);
  const [tab, setTab] = React.useState<FollowUpTab>("today");
  const [search, setSearch] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState("");
  const [priorityFilter, setPriorityFilter] = React.useState("");
  const [page, setPage] = React.useState(1);

  const [loading, setLoading] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [completeTarget, setCompleteTarget] = React.useState<FollowUpRow | null>(null);
  const [outcomeText, setOutcomeText] = React.useState("");

  const [createForm, setCreateForm] = React.useState({
    leadId: leadOptions[0]?.id ?? "",
    title: "",
    followUpType: "CALL",
    priority: "MEDIUM",
    dueAt: "",
    assignedToUserId: "",
    notes: "",
  });

  const pageSize = 20;

  const fetchFollowUps = React.useCallback(
    async (nextTab = tab, nextPage = 1, nextCompanyId = activeCompanyId) => {
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams({
          tab: nextTab,
          page: String(nextPage),
          pageSize: String(pageSize),
        });
        if (isSuperAdmin && nextCompanyId) sp.set("companyId", nextCompanyId);
        if (search.trim()) sp.set("search", search.trim());
        if (typeFilter) sp.set("followUpType", typeFilter);
        if (priorityFilter) sp.set("priority", priorityFilter);

        const res = await fetch(`/api/v1/crm/follow-ups?${sp.toString()}`, {
          cache: "no-store",
        });
        const payload = await res.json();
        if (!res.ok || !payload.ok) {
          setError(payload?.error?.message ?? "Failed to load follow-ups.");
          return;
        }
        setItems(payload.data.items);
        setCounts(payload.data.counts);
        setTotal(payload.meta?.total ?? 0);
        setPage(nextPage);
      } catch {
        setError("Network error while loading follow-ups.");
      } finally {
        setLoading(false);
      }
    },
    [activeCompanyId, isSuperAdmin, priorityFilter, search, tab, typeFilter]
  );

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/crm/follow-ups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          leadId: createForm.leadId,
          title: createForm.title,
          followUpType: createForm.followUpType,
          priority: createForm.priority,
          dueAt: new Date(createForm.dueAt).toISOString(),
          ...(canReassign && createForm.assignedToUserId
            ? { assignedToUserId: createForm.assignedToUserId }
            : {}),
          ...(createForm.notes.trim() ? { notes: createForm.notes.trim() } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to create follow-up.");
        return;
      }
      setCreateOpen(false);
      setCreateForm((prev) => ({ ...prev, title: "", dueAt: "", notes: "" }));
      setNotice("Follow-up scheduled.");
      await fetchFollowUps(tab, 1);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleComplete(e: React.FormEvent) {
    e.preventDefault();
    if (!completeTarget) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const qs = isSuperAdmin ? `?companyId=${activeCompanyId}` : "";
      const res = await fetch(`/api/v1/crm/follow-ups/${completeTarget.id}${qs}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "COMPLETED",
          ...(outcomeText.trim() ? { outcome: outcomeText.trim() } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to complete follow-up.");
        return;
      }
      setCompleteTarget(null);
      setOutcomeText("");
      setNotice("Follow-up marked completed and recorded in activity history.");
      await fetchFollowUps(tab, page);
    } finally {
      setSubmitting(false);
    }
  }

  const tabs: Array<{ id: FollowUpTab; label: string; count?: number }> = [
    { id: "today", label: "Due Today", count: counts.today },
    { id: "overdue", label: "Overdue", count: counts.overdue },
    { id: "upcoming", label: "Upcoming", count: counts.upcoming },
    { id: "completed", label: "Completed", count: counts.completed },
    { id: "all", label: "All" },
  ];

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="CRM / Task Queue"
        title="Follow-ups"
        description="Track due today, overdue, upcoming, and completed sales follow-ups."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSalesRep && <Badge variant="warning">Own Follow-ups Only</Badge>}
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Select tenant company"
                className="h-9 w-52 text-xs"
                value={activeCompanyId}
                onChange={(e) => {
                  setActiveCompanyId(e.target.value);
                  void fetchFollowUps(tab, 1, e.target.value);
                }}
              >
                {tenantOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.slug})
                  </option>
                ))}
              </Select>
            )}
            <Button
              type="button"
              size="sm"
              disabled={leadOptions.length === 0}
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Schedule Follow-up
            </Button>
          </div>
        }
      />

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              void fetchFollowUps(t.id, 1);
            }}
            className={cn(
              "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors",
              tab === t.id
                ? "bg-blue-700 text-white"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            )}
          >
            <span>{t.label}</span>
            {t.count !== undefined && (
              <span
                className={cn(
                  "rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums",
                  tab === t.id ? "bg-blue-800 text-white" : "bg-slate-100 text-slate-600"
                )}
              >
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Filters */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void fetchFollowUps(tab, 1);
        }}
        className="flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-white p-3"
      >
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            className="pl-8"
            placeholder="Search task title or lead name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select
          aria-label="Filter by type"
          className="w-40"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
        >
          <option value="">All Types</option>
          {FOLLOW_UP_TYPE_VALUES.map((ft) => (
            <option key={ft} value={ft}>
              {ft}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Filter by priority"
          className="w-40"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
        >
          <option value="">All Priorities</option>
          {LEAD_PRIORITY_VALUES.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary" size="md" loading={loading}>
          Apply
        </Button>
      </form>

      {error && <ErrorBanner message={error} onRetry={() => fetchFollowUps(tab, page)} />}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {notice}
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState
          icon={CalendarCheck2}
          title="No follow-ups in this view"
          description={
            leadOptions.length === 0
              ? "Create a lead first before scheduling follow-ups."
              : "Schedule a follow-up or switch tabs to review other tasks."
          }
        />
      ) : (
        <>
          <DataTableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Task</TableHeaderCell>
                  <TableHeaderCell>Lead</TableHeaderCell>
                  <TableHeaderCell>Type & Priority</TableHeaderCell>
                  <TableHeaderCell>Due</TableHeaderCell>
                  <TableHeaderCell>Assignee</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell className="text-right">Action</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="font-medium text-slate-900">{item.title}</div>
                      {item.outcome && (
                        <div className="text-[11px] text-emerald-800">
                          Outcome: {item.outcome}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <Link
                        href={
                          isSuperAdmin
                            ? `/console/crm/leads/${item.lead.id}?companyId=${activeCompanyId}`
                            : `/console/crm/leads/${item.lead.id}`
                        }
                        className="font-semibold text-blue-700 hover:underline"
                      >
                        {item.lead.fullName}
                      </Link>
                      {item.customer && (
                        <div className="text-[11px] text-slate-500">
                          Customer: {item.customer.fullName}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="neutral">{item.followUpType}</Badge>
                        <PriorityBadge priority={item.priority} />
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-[11px] text-slate-600">
                      {formatTimestamp(item.dueAt)}
                    </TableCell>
                    <TableCell>
                      {item.assignedToUser?.fullName ?? (
                        <span className="text-slate-400">Unassigned</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={item.status === "COMPLETED" ? "success" : "info"}>
                        {item.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {item.status === "PENDING" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setCompleteTarget(item);
                            setOutcomeText("");
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                          Complete
                        </Button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Done</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataTableContainer>

          <div className="flex items-center justify-between text-xs text-slate-600">
            <span className="tabular-nums">
              Page {page} of {totalPages} ({total} follow-ups)
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => fetchFollowUps(tab, page - 1)}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => fetchFollowUps(tab, page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}

      {/* Create Follow-up Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule Follow-up</DialogTitle>
            <DialogDescription>Assign a follow-up task linked to a lead.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-3">
            <FormField label="Lead" htmlFor="cfu-lead" required>
              <Select
                id="cfu-lead"
                value={createForm.leadId}
                onChange={(e) => setCreateForm({ ...createForm, leadId: e.target.value })}
                required
              >
                {leadOptions.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.fullName} {l.phone ? `(${l.phone})` : ""}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Task Title" htmlFor="cfu-title" required>
              <Input
                id="cfu-title"
                value={createForm.title}
                onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
                required
              />
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Type" htmlFor="cfu-type">
                <Select
                  id="cfu-type"
                  value={createForm.followUpType}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, followUpType: e.target.value })
                  }
                >
                  {FOLLOW_UP_TYPE_VALUES.map((ft) => (
                    <option key={ft} value={ft}>
                      {ft}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Priority" htmlFor="cfu-prio">
                <Select
                  id="cfu-prio"
                  value={createForm.priority}
                  onChange={(e) => setCreateForm({ ...createForm, priority: e.target.value })}
                >
                  {LEAD_PRIORITY_VALUES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <FormField label="Due Date & Time" htmlFor="cfu-due" required>
              <Input
                id="cfu-due"
                type="datetime-local"
                value={createForm.dueAt}
                onChange={(e) => setCreateForm({ ...createForm, dueAt: e.target.value })}
                required
              />
            </FormField>
            {canReassign && (
              <FormField label="Assignee" htmlFor="cfu-assignee">
                <Select
                  id="cfu-assignee"
                  value={createForm.assignedToUserId}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, assignedToUserId: e.target.value })
                  }
                >
                  <option value="">Default (Lead Assignee / Self)</option>
                  {salesTeam.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
            <FormField label="Notes" htmlFor="cfu-notes">
              <Input
                id="cfu-notes"
                value={createForm.notes}
                onChange={(e) => setCreateForm({ ...createForm, notes: e.target.value })}
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Create Follow-up
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Complete Follow-up Modal */}
      <Dialog
        open={completeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCompleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete Follow-up</DialogTitle>
            <DialogDescription>
              Record the outcome for &ldquo;{completeTarget?.title}&rdquo;.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleComplete} className="space-y-3">
            <FormField label="Outcome / Summary" htmlFor="fu-outcome">
              <textarea
                id="fu-outcome"
                rows={3}
                placeholder="Customer confirmed budget and requested site visit this Saturday."
                value={outcomeText}
                onChange={(e) => setOutcomeText(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setCompleteTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Mark Completed
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
