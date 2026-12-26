"use client";

import * as React from "react";
import Link from "next/link";
import { Download, FileUp, Plus, Search, Target } from "lucide-react";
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
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorBanner } from "@/components/patterns/error-banner";
import {
  formatBudgetRange,
  LEAD_STATUS_LABEL,
  LeadStatusBadge,
  PriorityBadge,
} from "@/components/crm/crm-badges";
import { formatTimestamp } from "@/lib/utils";
import {
  LEAD_INTENT_VALUES,
  LEAD_PRIORITY_VALUES,
  LEAD_SOURCE_VALUES,
  LEAD_STATUS_VALUES,
  PROPERTY_TYPE_VALUES,
} from "@/lib/crm-constants";

export interface LeadRow {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  source: string;
  status: string;
  priority: string;
  intent: string;
  budgetMin: string | null;
  budgetMax: string | null;
  preferredLocation: string | null;
  preferredPropertyType: string | null;
  preferredBhk: number | null;
  nextAction: string | null;
  nextFollowUpAt: string | null;
  archivedAt: string | null;
  customerId: string | null;
  createdAt: string;
  assignedToUser: { id: string; fullName: string; role: string } | null;
  interestedProperty: { id: string; title: string; location: string } | null;
  customer: { id: string; fullName: string } | null;
}

interface LeadsWorkspaceProps {
  initialItems: LeadRow[];
  initialTotal: number;
  companyId: string;
  isSuperAdmin: boolean;
  isSalesRep: boolean;
  canReassign: boolean;
  tenantOptions: Array<{ id: string; name: string; slug: string }>;
  salesTeam: Array<{ id: string; fullName: string; email: string; role: string }>;
  properties: Array<{ id: string; title: string; location: string }>;
}

export function LeadsWorkspace({
  initialItems,
  initialTotal,
  companyId,
  isSuperAdmin,
  isSalesRep,
  canReassign,
  tenantOptions,
  salesTeam,
  properties,
}: LeadsWorkspaceProps) {
  const [items, setItems] = React.useState<LeadRow[]>(initialItems);
  const [total, setTotal] = React.useState(initialTotal);
  const [activeCompanyId, setActiveCompanyId] = React.useState(companyId);
  const [page, setPage] = React.useState(1);

  // Filters
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [sourceFilter, setSourceFilter] = React.useState("");
  const [priorityFilter, setPriorityFilter] = React.useState("");
  const [assigneeFilter, setAssigneeFilter] = React.useState("");
  const [budgetMinFilter, setBudgetMinFilter] = React.useState("");
  const [budgetMaxFilter, setBudgetMaxFilter] = React.useState("");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [includeArchived, setIncludeArchived] = React.useState(false);

  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Selection & Bulk Actions
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = React.useState<string>("CONTACTED");
  const [bulkAssignee, setBulkAssignee] = React.useState<string>("");
  const [bulkArchiveConfirm, setBulkArchiveConfirm] = React.useState(false);

  // Create Lead Modal
  const [createOpen, setCreateOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  const [importFile, setImportFile] = React.useState<File | null>(null);
  const [importBusy, setImportBusy] = React.useState(false);
  const [exportBusy, setExportBusy] = React.useState(false);
  const [importErrors, setImportErrors] = React.useState<Array<{ row: number; error: string }>>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [formState, setFormState] = React.useState({
    fullName: "",
    email: "",
    phone: "",
    source: "WEBSITE",
    status: "NEW",
    priority: "MEDIUM",
    intent: "BUY",
    budgetMin: "",
    budgetMax: "",
    preferredLocation: "",
    preferredPropertyType: "",
    preferredBhk: "",
    assignedToUserId: "",
    interestedPropertyId: "",
    nextAction: "",
    notes: "",
  });

  const pageSize = 20;

  const fetchLeads = React.useCallback(
    async (nextPage = 1, nextCompanyId = activeCompanyId) => {
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams({
          page: String(nextPage),
          pageSize: String(pageSize),
          includeArchived: includeArchived ? "true" : "false",
        });
        if (isSuperAdmin && nextCompanyId) sp.set("companyId", nextCompanyId);
        if (search.trim()) sp.set("search", search.trim());
        if (statusFilter) sp.set("status", statusFilter);
        if (sourceFilter) sp.set("source", sourceFilter);
        if (priorityFilter) sp.set("priority", priorityFilter);
        if (assigneeFilter) sp.set("assignedToUserId", assigneeFilter);
        if (budgetMinFilter) sp.set("budgetMin", budgetMinFilter);
        if (budgetMaxFilter) sp.set("budgetMax", budgetMaxFilter);
        if (fromDate) sp.set("from", fromDate);
        if (toDate) sp.set("to", toDate);

        const res = await fetch(`/api/v1/crm/leads?${sp.toString()}`, { cache: "no-store" });
        const payload = await res.json();
        if (!res.ok || !payload.ok) {
          setError(payload?.error?.message ?? "Unable to load leads.");
          return;
        }
        setItems(payload.data.items);
        setTotal(payload.meta?.total ?? 0);
        setPage(nextPage);
        setSelectedIds([]);
      } catch {
        setError("Network error while loading leads.");
      } finally {
        setLoading(false);
      }
    },
    [
      activeCompanyId,
      assigneeFilter,
      budgetMaxFilter,
      budgetMinFilter,
      fromDate,
      includeArchived,
      isSuperAdmin,
      priorityFilter,
      search,
      sourceFilter,
      statusFilter,
      toDate,
    ]
  );

  async function handleCreateLead(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const body: Record<string, unknown> = {
        fullName: formState.fullName,
        source: formState.source,
        status: formState.status,
        priority: formState.priority,
        intent: formState.intent,
      };
      if (isSuperAdmin) body.companyId = activeCompanyId;
      if (formState.email.trim()) body.email = formState.email.trim();
      if (formState.phone.trim()) body.phone = formState.phone.trim();
      if (formState.budgetMin) body.budgetMin = Number(formState.budgetMin);
      if (formState.budgetMax) body.budgetMax = Number(formState.budgetMax);
      if (formState.preferredLocation.trim())
        body.preferredLocation = formState.preferredLocation.trim();
      if (formState.preferredPropertyType)
        body.preferredPropertyType = formState.preferredPropertyType;
      if (formState.preferredBhk) body.preferredBhk = Number(formState.preferredBhk);
      if (canReassign && formState.assignedToUserId)
        body.assignedToUserId = formState.assignedToUserId;
      if (formState.interestedPropertyId)
        body.interestedPropertyId = formState.interestedPropertyId;
      if (formState.nextAction.trim()) body.nextAction = formState.nextAction.trim();
      if (formState.notes.trim()) body.notes = formState.notes.trim();

      const res = await fetch("/api/v1/crm/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to create lead.");
        return;
      }

      setCreateOpen(false);
      setFormState({
        fullName: "",
        email: "",
        phone: "",
        source: "WEBSITE",
        status: "NEW",
        priority: "MEDIUM",
        intent: "BUY",
        budgetMin: "",
        budgetMax: "",
        preferredLocation: "",
        preferredPropertyType: "",
        preferredBhk: "",
        assignedToUserId: "",
        interestedPropertyId: "",
        nextAction: "",
        notes: "",
      });
      setNotice("Lead created and recorded in activity history.");
      await fetchLeads(1);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleImportLeads(e: React.FormEvent) {
    e.preventDefault();
    if (!importFile) return;
    setImportBusy(true);
    setError(null);
    setNotice(null);
    setImportErrors([]);
    try {
      const form = new FormData();
      form.set("file", importFile);
      const query = isSuperAdmin ? `?companyId=${encodeURIComponent(activeCompanyId)}` : "";
      const res = await fetch(`/api/v1/crm/leads/import${query}`, {
        method: "POST",
        body: form,
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to import leads.");
        return;
      }
      setImportErrors(payload.data.errors ?? []);
      setNotice(
        `Imported ${payload.data.createdCount} lead(s). ${payload.data.failedCount} row(s) need attention.`
      );
      if (payload.data.createdCount > 0) await fetchLeads(1);
      if (payload.data.failedCount === 0) {
        setImportOpen(false);
        setImportFile(null);
      }
    } catch {
      setError("Network error while importing leads.");
    } finally {
      setImportBusy(false);
    }
  }

  async function handleExportLeads() {
    setExportBusy(true);
    setError(null);
    setNotice(null);
    try {
      const params = new URLSearchParams();
      if (isSuperAdmin && activeCompanyId) params.set("companyId", activeCompanyId);
      if (search.trim()) params.set("search", search.trim());
      if (statusFilter) params.set("status", statusFilter);
      if (sourceFilter) params.set("source", sourceFilter);
      if (priorityFilter) params.set("priority", priorityFilter);
      if (assigneeFilter) params.set("assignedToUserId", assigneeFilter);
      if (budgetMinFilter) params.set("budgetMin", budgetMinFilter);
      if (budgetMaxFilter) params.set("budgetMax", budgetMaxFilter);
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);
      params.set("includeArchived", includeArchived ? "true" : "false");

      const res = await fetch(`/api/v1/crm/leads/export?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const payload = await res.json();
        setError(payload?.error?.message ?? "Failed to export leads.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "estateai-leads.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      const count = res.headers.get("X-Exported-Count") ?? "0";
      const truncated = res.headers.get("X-Export-Truncated") === "true";
      setNotice(`Downloaded ${count} lead(s)${truncated ? "; export capped at 5,000 rows." : "."}`);
    } catch {
      setError("Network error while exporting leads.");
    } finally {
      setExportBusy(false);
    }
  }

  async function runBulkAction(action: "UPDATE_STATUS" | "ASSIGN" | "ARCHIVE") {
    if (selectedIds.length === 0) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const body: Record<string, unknown> = {
        leadIds: selectedIds,
        action,
      };
      if (isSuperAdmin) body.companyId = activeCompanyId;
      if (action === "UPDATE_STATUS") body.status = bulkStatus;
      if (action === "ASSIGN") body.assignedToUserId = bulkAssignee || null;

      const res = await fetch("/api/v1/crm/leads/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Bulk operation failed.");
        return;
      }
      setBulkArchiveConfirm(false);
      setNotice(`Updated ${payload.data.updatedCount} lead(s).`);
      await fetchLeads(page);
    } finally {
      setSubmitting(false);
    }
  }

  const allSelected = items.length > 0 && selectedIds.length === items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="CRM / Pipeline & Intake"
        title="Leads"
        description="Capture, qualify, filter, assign, and convert real estate leads."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSalesRep && <Badge variant="warning">Assigned Leads Only</Badge>}
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Select tenant company"
                className="h-9 w-52 text-xs"
                value={activeCompanyId}
                onChange={(e) => {
                  const next = e.target.value;
                  setActiveCompanyId(next);
                  void fetchLeads(1, next);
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
              variant="secondary"
              size="sm"
              onClick={() => {
                setError(null);
                setNotice(null);
                setImportErrors([]);
                setImportOpen(true);
              }}
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
              Import CSV
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={exportBusy}
              onClick={() => void handleExportLeads()}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV
            </Button>
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Lead
            </Button>
          </div>
        }
      />

      {/* Search & Multi-Facet Filters */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void fetchLeads(1);
        }}
        className="space-y-3 rounded-md border border-slate-200 bg-white p-4"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              className="pl-8"
              placeholder="Search name, phone, email, location, or Lead ID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            {LEAD_STATUS_VALUES.map((s) => (
              <option key={s} value={s}>
                {LEAD_STATUS_LABEL[s]}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
          >
            <option value="">All Sources</option>
            {LEAD_SOURCE_VALUES.map((src) => (
              <option key={src} value={src}>
                {src}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Filter by priority"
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
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          {canReassign && (
            <Select
              aria-label="Filter by assigned salesperson"
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
            >
              <option value="">All Assignees</option>
              {salesTeam.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </Select>
          )}

          <Input
            type="number"
            min={0}
            placeholder="Min Budget"
            value={budgetMinFilter}
            onChange={(e) => setBudgetMinFilter(e.target.value)}
          />
          <Input
            type="number"
            min={0}
            placeholder="Max Budget"
            value={budgetMaxFilter}
            onChange={(e) => setBudgetMaxFilter(e.target.value)}
          />
          <Input
            type="date"
            aria-label="Created from date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <Input
            type="date"
            aria-label="Created to date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />

          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
              />
              Archived
            </label>
            <Button type="submit" variant="secondary" size="sm" loading={loading}>
              Apply
            </Button>
          </div>
        </div>
      </form>

      {error && <ErrorBanner message={error} onRetry={() => fetchLeads(page)} />}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {notice}
        </div>
      )}

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs">
          <span className="font-semibold text-blue-900 tabular-nums">
            {selectedIds.length} lead(s) selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Bulk target status"
              className="h-8 w-44 text-xs"
              value={bulkStatus}
              onChange={(e) => setBulkStatus(e.target.value)}
            >
              {LEAD_STATUS_VALUES.filter((s) => s !== "CONVERTED").map((s) => (
                <option key={s} value={s}>
                  {LEAD_STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              loading={submitting}
              onClick={() => runBulkAction("UPDATE_STATUS")}
            >
              Set Status
            </Button>

            {canReassign && (
              <>
                <Select
                  aria-label="Bulk assign salesperson"
                  className="h-8 w-44 text-xs"
                  value={bulkAssignee}
                  onChange={(e) => setBulkAssignee(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {salesTeam.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName}
                    </option>
                  ))}
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={submitting}
                  onClick={() => runBulkAction("ASSIGN")}
                >
                  Assign
                </Button>
              </>
            )}

            <Button
              type="button"
              size="sm"
              variant="danger"
              onClick={() => setBulkArchiveConfirm(true)}
            >
              Archive
            </Button>
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState
          icon={Target}
          title="No leads found"
          description="Create your first lead or adjust search and filter criteria."
          action={
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Lead
            </Button>
          }
        />
      ) : (
        <>
          <DataTableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell className="w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all leads"
                      checked={allSelected}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? items.map((i) => i.id) : [])
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                    />
                  </TableHeaderCell>
                  <TableHeaderCell>Lead</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Priority</TableHeaderCell>
                  <TableHeaderCell>Requirements & Budget</TableHeaderCell>
                  <TableHeaderCell>Source</TableHeaderCell>
                  <TableHeaderCell>Assignee</TableHeaderCell>
                  <TableHeaderCell>Created</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((lead) => {
                  const checked = selectedIds.includes(lead.id);
                  const detailHref = isSuperAdmin
                    ? `/console/crm/leads/${lead.id}?companyId=${activeCompanyId}`
                    : `/console/crm/leads/${lead.id}`;
                  return (
                    <TableRow key={lead.id}>
                      <TableCell>
                        <input
                          type="checkbox"
                          aria-label={`Select ${lead.fullName}`}
                          checked={checked}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked
                                ? [...prev, lead.id]
                                : prev.filter((id) => id !== lead.id)
                            )
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                        />
                      </TableCell>
                      <TableCell>
                        <Link
                          href={detailHref}
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          {lead.fullName}
                        </Link>
                        <div className="text-[11px] text-slate-500">
                          {lead.phone ?? lead.email ?? lead.id.slice(0, 8)}
                        </div>
                        {lead.archivedAt && (
                          <Badge variant="neutral" className="mt-1">
                            ARCHIVED
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <LeadStatusBadge status={lead.status} />
                      </TableCell>
                      <TableCell>
                        <PriorityBadge priority={lead.priority} />
                      </TableCell>
                      <TableCell>
                        <div className="font-mono text-[11px] text-slate-800 tabular-nums">
                          {formatBudgetRange(lead.budgetMin, lead.budgetMax)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {[
                            lead.intent,
                            lead.preferredBhk ? `${lead.preferredBhk} BHK` : null,
                            lead.preferredPropertyType,
                            lead.preferredLocation,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="neutral">{lead.source}</Badge>
                      </TableCell>
                      <TableCell>
                        {lead.assignedToUser ? (
                          <span className="text-slate-800">{lead.assignedToUser.fullName}</span>
                        ) : (
                          <span className="text-slate-400">Unassigned</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-[11px] text-slate-500">
                        {formatTimestamp(lead.createdAt)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </DataTableContainer>

          <div className="flex items-center justify-between text-xs text-slate-600">
            <span className="tabular-nums">
              Page {page} of {totalPages} ({total} total leads)
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => fetchLeads(page - 1)}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => fetchLeads(page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}

      {/* Create Lead Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Lead</DialogTitle>
            <DialogDescription>
              Capture contact, requirement preferences, budget, and initial assignment.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateLead} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Full Name" htmlFor="cl-name" required>
                <Input
                  id="cl-name"
                  value={formState.fullName}
                  onChange={(e) => setFormState({ ...formState, fullName: e.target.value })}
                  required
                  minLength={2}
                />
              </FormField>
              <FormField label="Phone" htmlFor="cl-phone">
                <Input
                  id="cl-phone"
                  value={formState.phone}
                  onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
                  placeholder="+91 9876543210"
                />
              </FormField>
              <FormField label="Email" htmlFor="cl-email">
                <Input
                  id="cl-email"
                  type="email"
                  value={formState.email}
                  onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                />
              </FormField>
              <FormField label="Source" htmlFor="cl-source">
                <Select
                  id="cl-source"
                  value={formState.source}
                  onChange={(e) => setFormState({ ...formState, source: e.target.value })}
                >
                  {LEAD_SOURCE_VALUES.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Initial Stage" htmlFor="cl-status">
                <Select
                  id="cl-status"
                  value={formState.status}
                  onChange={(e) => setFormState({ ...formState, status: e.target.value })}
                >
                  {LEAD_STATUS_VALUES.filter((s) => s !== "CONVERTED").map((s) => (
                    <option key={s} value={s}>
                      {LEAD_STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Priority" htmlFor="cl-priority">
                <Select
                  id="cl-priority"
                  value={formState.priority}
                  onChange={(e) => setFormState({ ...formState, priority: e.target.value })}
                >
                  {LEAD_PRIORITY_VALUES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Intent" htmlFor="cl-intent">
                <Select
                  id="cl-intent"
                  value={formState.intent}
                  onChange={(e) => setFormState({ ...formState, intent: e.target.value })}
                >
                  {LEAD_INTENT_VALUES.map((intent) => (
                    <option key={intent} value={intent}>
                      {intent}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Preferred Location" htmlFor="cl-location">
                <Input
                  id="cl-location"
                  value={formState.preferredLocation}
                  onChange={(e) =>
                    setFormState({ ...formState, preferredLocation: e.target.value })
                  }
                  placeholder="Whitefield, Bengaluru"
                />
              </FormField>
              <FormField label="Budget Min" htmlFor="cl-bmin">
                <Input
                  id="cl-bmin"
                  type="number"
                  min={0}
                  value={formState.budgetMin}
                  onChange={(e) => setFormState({ ...formState, budgetMin: e.target.value })}
                />
              </FormField>
              <FormField label="Budget Max" htmlFor="cl-bmax">
                <Input
                  id="cl-bmax"
                  type="number"
                  min={0}
                  value={formState.budgetMax}
                  onChange={(e) => setFormState({ ...formState, budgetMax: e.target.value })}
                />
              </FormField>
              <FormField label="Property Type" htmlFor="cl-ptype">
                <Select
                  id="cl-ptype"
                  value={formState.preferredPropertyType}
                  onChange={(e) =>
                    setFormState({ ...formState, preferredPropertyType: e.target.value })
                  }
                >
                  <option value="">Any</option>
                  {PROPERTY_TYPE_VALUES.map((pt) => (
                    <option key={pt} value={pt}>
                      {pt}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Preferred BHK" htmlFor="cl-bhk">
                <Input
                  id="cl-bhk"
                  type="number"
                  min={1}
                  max={20}
                  value={formState.preferredBhk}
                  onChange={(e) => setFormState({ ...formState, preferredBhk: e.target.value })}
                />
              </FormField>
              {canReassign && (
                <FormField label="Assign Salesperson" htmlFor="cl-assignee">
                  <Select
                    id="cl-assignee"
                    value={formState.assignedToUserId}
                    onChange={(e) =>
                      setFormState({ ...formState, assignedToUserId: e.target.value })
                    }
                  >
                    <option value="">Unassigned</option>
                    {salesTeam.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({u.role})
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}
              {properties.length > 0 && (
                <FormField label="Interested Property" htmlFor="cl-prop">
                  <Select
                    id="cl-prop"
                    value={formState.interestedPropertyId}
                    onChange={(e) =>
                      setFormState({ ...formState, interestedPropertyId: e.target.value })
                    }
                  >
                    <option value="">None</option>
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} — {p.location}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}
            </div>

            <FormField label="Next Action" htmlFor="cl-next">
              <Input
                id="cl-next"
                value={formState.nextAction}
                onChange={(e) => setFormState({ ...formState, nextAction: e.target.value })}
                placeholder="Call to confirm budget and site visit availability"
              />
            </FormField>

            <FormField label="Notes" htmlFor="cl-notes">
              <textarea
                id="cl-notes"
                rows={3}
                value={formState.notes}
                onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              />
            </FormField>

            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCreateOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Create Lead
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Import Leads from CSV</DialogTitle>
            <DialogDescription>
              Import up to 100 leads per file. Each valid row uses the standard CRM creation, audit, and workflow-event lifecycle.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleImportLeads} className="space-y-4">
            <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <p>Required column: <code>fullName</code> (or <code>name</code>).</p>
              <p>Optional columns: email, phone, intent, budgetMin, budgetMax, preferredLocation, preferredPropertyType, preferredBhk, nextAction, notes.</p>
              <a
                className="font-semibold text-blue-700 hover:underline"
                download="estateai-leads-template.csv"
                href={`data:text/csv;charset=utf-8,${encodeURIComponent("fullName,email,phone,intent,budgetMin,budgetMax,preferredLocation,preferredPropertyType,preferredBhk,notes\n")}`}
              >
                Download CSV template
              </a>
            </div>
            <FormField label="CSV file" htmlFor="lead-csv-file" required>
              <Input
                id="lead-csv-file"
                type="file"
                accept=".csv,text/csv"
                required
                onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
              />
            </FormField>
            {importErrors.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="mb-2 font-semibold">Rows not imported</p>
                <ul className="list-inside list-disc space-y-1">
                  {importErrors.map((item) => (
                    <li key={`${item.row}-${item.error}`}>Row {item.row}: {item.error}</li>
                  ))}
                </ul>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setImportOpen(false)} disabled={importBusy}>
                Close
              </Button>
              <Button type="submit" loading={importBusy} disabled={!importFile}>
                Import Leads
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={bulkArchiveConfirm}
        onOpenChange={setBulkArchiveConfirm}
        title={`Archive ${selectedIds.length} selected lead(s)?`}
        description="Archived leads are excluded from active pipelines and dashboards, while their activity and audit history remain preserved."
        confirmLabel="Archive Leads"
        variant="danger"
        loading={submitting}
        onConfirm={() => runBulkAction("ARCHIVE")}
      />
    </div>
  );
}
