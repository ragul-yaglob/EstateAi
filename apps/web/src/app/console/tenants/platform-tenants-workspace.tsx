"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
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
import { ErrorBanner } from "@/components/patterns/error-banner";
import { EmptyState } from "@/components/patterns/empty-state";
import { formatTimestamp } from "@/lib/utils";

type CompanyStatus = "ACTIVE" | "SUSPENDED" | "TRIAL";
type PlanTier = "STARTER" | "GROWTH" | "ENTERPRISE";
type Currency = "INR" | "USD" | "AED" | "EUR" | "GBP";

interface PlatformTenantItem {
  id: string;
  name: string;
  slug: string;
  status: CompanyStatus;
  planTier: PlanTier;
  timezone: string;
  currency: string;
  createdAt: string;
  updatedAt: string;
  _count: {
    users: number;
    leads: number;
    properties: number;
  };
}

interface TenantSummary {
  total: number;
  active: number;
  trial: number;
  suspended: number;
}

interface PlatformTenantsWorkspaceProps {
  initialItems: PlatformTenantItem[];
  initialTotal: number;
  initialTotalPages: number;
  initialSummary: TenantSummary;
}

function statusVariant(status: CompanyStatus) {
  if (status === "ACTIVE") return "success" as const;
  if (status === "TRIAL") return "info" as const;
  return "danger" as const;
}

export function PlatformTenantsWorkspace({
  initialItems,
  initialTotal,
  initialTotalPages,
  initialSummary,
}: PlatformTenantsWorkspaceProps) {
  const router = useRouter();
  const [items, setItems] = React.useState<PlatformTenantItem[]>(initialItems);
  const [total, setTotal] = React.useState(initialTotal);
  const [totalPages, setTotalPages] = React.useState(initialTotalPages);
  const [summary, setSummary] = React.useState<TenantSummary>(initialSummary);
  const [page, setPage] = React.useState(1);

  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [planFilter, setPlanFilter] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Create Modal
  const [createOpen, setCreateOpen] = React.useState(false);
  const [createName, setCreateName] = React.useState("");
  const [createSlug, setCreateSlug] = React.useState("");
  const [createStatus, setCreateStatus] = React.useState<"ACTIVE" | "TRIAL">("ACTIVE");
  const [createPlan, setCreatePlan] = React.useState<PlanTier>("STARTER");
  const [createTimezone, setCreateTimezone] = React.useState("Asia/Kolkata");
  const [createCurrency, setCreateCurrency] = React.useState<Currency>("INR");
  const [creating, setCreating] = React.useState(false);

  // Edit Modal
  const [editing, setEditing] = React.useState<PlatformTenantItem | null>(null);
  const [editName, setEditName] = React.useState("");
  const [editStatus, setEditStatus] = React.useState<CompanyStatus>("ACTIVE");
  const [editPlan, setEditPlan] = React.useState<PlanTier>("STARTER");
  const [editTimezone, setEditTimezone] = React.useState("Asia/Kolkata");
  const [editCurrency, setEditCurrency] = React.useState<Currency>("INR");
  const [editReason, setEditReason] = React.useState("");
  const [savingEdit, setSavingEdit] = React.useState(false);

  const loadTenants = React.useCallback(
    async (nextPage = page) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          page: String(nextPage),
          pageSize: "25",
        });
        if (search.trim()) qs.set("search", search.trim());
        if (statusFilter) qs.set("status", statusFilter);
        if (planFilter) qs.set("planTier", planFilter);

        const res = await fetch(`/api/v1/platform/tenants?${qs.toString()}`, {
          cache: "no-store",
        });
        const payload = await res.json();
        if (!res.ok || !payload.ok) {
          throw new Error(payload?.error?.message ?? "Failed to load tenant workspaces.");
        }
        setItems(payload.data.items);
        setTotal(payload.data.total);
        setTotalPages(payload.data.totalPages);
        setSummary(payload.data.summary);
        setPage(nextPage);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load tenant workspaces.");
      } finally {
        setLoading(false);
      }
    },
    [page, planFilter, search, statusFilter]
  );

  function openEditModal(tenant: PlatformTenantItem) {
    setEditing(tenant);
    setEditName(tenant.name);
    setEditStatus(tenant.status);
    setEditPlan(tenant.planTier);
    setEditTimezone(tenant.timezone);
    setEditCurrency((tenant.currency as Currency) || "INR");
    setEditReason("");
  }

  async function handleCreateTenant(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/platform/tenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: createName.trim(),
          ...(createSlug.trim() ? { slug: createSlug.trim().toLowerCase() } : {}),
          status: createStatus,
          planTier: createPlan,
          timezone: createTimezone.trim(),
          currency: createCurrency,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        throw new Error(payload?.error?.message ?? "Failed to create tenant.");
      }
      setCreateOpen(false);
      setCreateName("");
      setCreateSlug("");
      setNotice(`Tenant "${payload.data.tenant.name}" provisioned.`);
      await loadTenants(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create tenant.");
    } finally {
      setCreating(false);
    }
  }

  async function handleUpdateTenant(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/platform/tenants/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName.trim(),
          status: editStatus,
          planTier: editPlan,
          timezone: editTimezone.trim(),
          currency: editCurrency,
          ...(editReason.trim() ? { reason: editReason.trim() } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        throw new Error(payload?.error?.message ?? "Failed to update tenant.");
      }
      const suspended = editing.status !== "SUSPENDED" && editStatus === "SUSPENDED";
      setEditing(null);
      setNotice(
        suspended
          ? `Tenant "${payload.data.tenant.name}" suspended and active sessions revoked.`
          : `Tenant "${payload.data.tenant.name}" updated.`
      );
      await loadTenants(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update tenant.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleSelectTenantWorkspace(companyId: string) {
    setError(null);
    try {
      const res = await fetch("/api/v1/tenant-context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.error?.message ?? "Failed to switch tenant workspace.");
      }
      router.push(`/console/dashboard?companyId=${encodeURIComponent(companyId)}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch tenant workspace.");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="Administration"
        title="Platform Tenants"
        description="Super-Admin tenant provisioning, plan governance, and session-revoking suspension controls."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadTenants(page)}
              disabled={loading}
            >
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Refresh
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              Provision Tenant
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner title="Platform Tenant Error" message={error} />}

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

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Total Tenants</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">{summary.total}</p>
          </PanelContent>
        </Panel>
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Active</p>
            <p className="mt-1 text-2xl font-semibold text-emerald-600">{summary.active}</p>
          </PanelContent>
        </Panel>
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Trial</p>
            <p className="mt-1 text-2xl font-semibold text-blue-600">{summary.trial}</p>
          </PanelContent>
        </Panel>
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Suspended</p>
            <p className="mt-1 text-2xl font-semibold text-red-600">{summary.suspended}</p>
          </PanelContent>
        </Panel>
      </div>

      {/* Filters & Table */}
      <Panel>
        <PanelHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PanelTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4 text-slate-600" />
            Tenant Workspaces ({total})
          </PanelTitle>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadTenants(1);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or slug..."
                className="pl-8 sm:w-48"
              />
            </div>
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
              }}
              aria-label="Filter by tenant status"
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="TRIAL">TRIAL</option>
              <option value="SUSPENDED">SUSPENDED</option>
            </Select>
            <Select
              value={planFilter}
              onChange={(e) => {
                setPlanFilter(e.target.value);
              }}
              aria-label="Filter by plan tier"
            >
              <option value="">All Plans</option>
              <option value="STARTER">STARTER</option>
              <option value="GROWTH">GROWTH</option>
              <option value="ENTERPRISE">ENTERPRISE</option>
            </Select>
            <Button type="submit" variant="secondary" size="sm" loading={loading}>
              Apply
            </Button>
          </form>
        </PanelHeader>
        <PanelContent>
          {items.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No tenant workspaces found"
              description="No tenants match your current search or status filters."
            />
          ) : (
            <>
              <DataTableContainer>
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Tenant</TableHeaderCell>
                      <TableHeaderCell>Status</TableHeaderCell>
                      <TableHeaderCell>Plan</TableHeaderCell>
                      <TableHeaderCell>Usage</TableHeaderCell>
                      <TableHeaderCell>Locale</TableHeaderCell>
                      <TableHeaderCell>Created</TableHeaderCell>
                      <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {items.map((tenant) => (
                      <TableRow key={tenant.id}>
                        <TableCell>
                          <div className="font-medium text-slate-900">{tenant.name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{tenant.slug}</div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusVariant(tenant.status)}>{tenant.status}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant="neutral">{tenant.planTier}</Badge>
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          {tenant._count.users} users · {tenant._count.leads} leads ·{" "}
                          {tenant._count.properties} properties
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          {tenant.timezone} ({tenant.currency})
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-[11px] text-slate-500">
                          {formatTimestamp(tenant.createdAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => openEditModal(tenant)}
                            >
                              <Pencil className="mr-1 h-3.5 w-3.5" />
                              Manage
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void handleSelectTenantWorkspace(tenant.id)}
                            >
                              Open
                              <ArrowRight className="ml-1 h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </DataTableContainer>

              {totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between text-xs text-slate-600">
                  <span>
                    Page {page} of {totalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={page <= 1 || loading}
                      onClick={() => void loadTenants(page - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={page >= totalPages || loading}
                      onClick={() => void loadTenants(page + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </PanelContent>
      </Panel>

      {/* Provision Tenant Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Provision Tenant Workspace</DialogTitle>
            <DialogDescription>
              Create an isolated multi-tenant workspace with initial plan tier and locale.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateTenant} className="space-y-4">
            <FormField htmlFor="create-tenant-name" label="Workspace Name" required>
              <Input
                id="create-tenant-name"
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                placeholder="e.g. Horizon Realty Group"
                required
              />
            </FormField>
            <FormField htmlFor="create-tenant-slug" label="Slug (Optional)">
              <Input
                id="create-tenant-slug"
                value={createSlug}
                onChange={(e) => setCreateSlug(e.target.value)}
                placeholder="e.g. horizon-realty"
              />
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField htmlFor="create-tenant-status" label="Initial Status">
                <Select
                  id="create-tenant-status"
                  value={createStatus}
                  onChange={(e) => setCreateStatus(e.target.value as "ACTIVE" | "TRIAL")}
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="TRIAL">TRIAL</option>
                </Select>
              </FormField>
              <FormField htmlFor="create-tenant-plan" label="Plan Tier">
                <Select
                  id="create-tenant-plan"
                  value={createPlan}
                  onChange={(e) => setCreatePlan(e.target.value as PlanTier)}
                >
                  <option value="STARTER">STARTER</option>
                  <option value="GROWTH">GROWTH</option>
                  <option value="ENTERPRISE">ENTERPRISE</option>
                </Select>
              </FormField>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField htmlFor="create-tenant-tz" label="Timezone">
                <Input
                  id="create-tenant-tz"
                  value={createTimezone}
                  onChange={(e) => setCreateTimezone(e.target.value)}
                />
              </FormField>
              <FormField htmlFor="create-tenant-currency" label="Currency">
                <Select
                  id="create-tenant-currency"
                  value={createCurrency}
                  onChange={(e) => setCreateCurrency(e.target.value as Currency)}
                >
                  <option value="INR">INR</option>
                  <option value="USD">USD</option>
                  <option value="AED">AED</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                </Select>
              </FormField>
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? "Provisioning..." : "Provision Tenant"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit / Suspend Tenant Dialog */}
      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="max-w-lg">
          {editing && (
            <>
              <DialogHeader>
                <DialogTitle>Manage Tenant: {editing.name}</DialogTitle>
                <DialogDescription>
                  Update workspace status, plan tier, or locale. Suspending a tenant revokes all
                  active sessions for that workspace.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleUpdateTenant} className="space-y-4">
                <FormField htmlFor="edit-tenant-name" label="Workspace Name" required>
                  <Input
                    id="edit-tenant-name"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    required
                  />
                </FormField>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField htmlFor="edit-tenant-status" label="Status">
                    <Select
                      id="edit-tenant-status"
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as CompanyStatus)}
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="TRIAL">TRIAL</option>
                      <option value="SUSPENDED">SUSPENDED</option>
                    </Select>
                  </FormField>
                  <FormField htmlFor="edit-tenant-plan" label="Plan Tier">
                    <Select
                      id="edit-tenant-plan"
                      value={editPlan}
                      onChange={(e) => setEditPlan(e.target.value as PlanTier)}
                    >
                      <option value="STARTER">STARTER</option>
                      <option value="GROWTH">GROWTH</option>
                      <option value="ENTERPRISE">ENTERPRISE</option>
                    </Select>
                  </FormField>
                </div>
                {editStatus === "SUSPENDED" && editing.status !== "SUSPENDED" && (
                  <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    <span>
                      Suspending this workspace will immediately revoke all active user sessions
                      belonging to {editing.name}.
                    </span>
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField htmlFor="edit-tenant-tz" label="Timezone">
                    <Input
                      id="edit-tenant-tz"
                      value={editTimezone}
                      onChange={(e) => setEditTimezone(e.target.value)}
                    />
                  </FormField>
                  <FormField htmlFor="edit-tenant-currency" label="Currency">
                    <Select
                      id="edit-tenant-currency"
                      value={editCurrency}
                      onChange={(e) => setEditCurrency(e.target.value as Currency)}
                    >
                      <option value="INR">INR</option>
                      <option value="USD">USD</option>
                      <option value="AED">AED</option>
                      <option value="EUR">EUR</option>
                      <option value="GBP">GBP</option>
                    </Select>
                  </FormField>
                </div>
                <FormField htmlFor="edit-tenant-reason" label="Audit Reason (Optional)">
                  <Input
                    id="edit-tenant-reason"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="Reason for plan or status change"
                  />
                </FormField>
                <DialogFooter>
                  <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={savingEdit}>
                    {savingEdit ? "Saving..." : "Save Changes"}
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
