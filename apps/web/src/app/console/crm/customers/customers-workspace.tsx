"use client";

import * as React from "react";
import Link from "next/link";
import { Contact, Download, Plus, Search } from "lucide-react";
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
import { formatBudgetRange } from "@/components/crm/crm-badges";
import { formatTimestamp } from "@/lib/utils";

interface CustomerRow {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  preferredLocation: string | null;
  budgetMin: string | null;
  budgetMax: string | null;
  archivedAt: string | null;
  createdAt: string;
  _count: { leads: number; followUps: number };
}

interface CustomersWorkspaceProps {
  initialItems: CustomerRow[];
  initialTotal: number;
  companyId: string;
  isSuperAdmin: boolean;
  canManageCustomers: boolean;
  tenantOptions: Array<{ id: string; name: string; slug: string }>;
}

export function CustomersWorkspace({
  initialItems,
  initialTotal,
  companyId,
  isSuperAdmin,
  canManageCustomers,
  tenantOptions,
}: CustomersWorkspaceProps) {
  const [items, setItems] = React.useState<CustomerRow[]>(initialItems);
  const [total, setTotal] = React.useState(initialTotal);
  const [activeCompanyId, setActiveCompanyId] = React.useState(companyId);
  const [search, setSearch] = React.useState("");
  const [includeArchived, setIncludeArchived] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [exporting, setExporting] = React.useState(false);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [form, setForm] = React.useState({
    fullName: "",
    email: "",
    phone: "",
    companyName: "",
    address: "",
    preferredLocation: "",
    budgetMin: "",
    budgetMax: "",
    notes: "",
  });

  const pageSize = 20;

  const fetchCustomers = React.useCallback(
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

        const res = await fetch(`/api/v1/crm/customers?${sp.toString()}`, {
          cache: "no-store",
        });
        const payload = await res.json();
        if (!res.ok || !payload.ok) {
          setError(payload?.error?.message ?? "Failed to load customers.");
          return;
        }
        setItems(payload.data.items);
        setTotal(payload.meta?.total ?? 0);
        setPage(nextPage);
      } catch {
        setError("Network error while loading customers.");
      } finally {
        setLoading(false);
      }
    },
    [activeCompanyId, includeArchived, isSuperAdmin, search]
  );

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const body: Record<string, unknown> = { fullName: form.fullName };
      if (isSuperAdmin) body.companyId = activeCompanyId;
      if (form.email.trim()) body.email = form.email.trim();
      if (form.phone.trim()) body.phone = form.phone.trim();
      if (form.companyName.trim()) body.companyName = form.companyName.trim();
      if (form.address.trim()) body.address = form.address.trim();
      if (form.preferredLocation.trim())
        body.preferredLocation = form.preferredLocation.trim();
      if (form.budgetMin) body.budgetMin = Number(form.budgetMin);
      if (form.budgetMax) body.budgetMax = Number(form.budgetMax);
      if (form.notes.trim()) body.notes = form.notes.trim();

      const res = await fetch("/api/v1/crm/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to create customer.");
        return;
      }

      setCreateOpen(false);
      setForm({
        fullName: "",
        email: "",
        phone: "",
        companyName: "",
        address: "",
        preferredLocation: "",
        budgetMin: "",
        budgetMax: "",
        notes: "",
      });
      setNotice("Customer profile created.");
      await fetchCustomers(1);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const params = new URLSearchParams({
        includeArchived: includeArchived ? "true" : "false",
      });
      if (isSuperAdmin && activeCompanyId) params.set("companyId", activeCompanyId);
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/v1/crm/customers/export?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const payload = await res.json();
        setError(payload?.error?.message ?? "Failed to export customers.");
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "estateai-customers.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      const count = res.headers.get("X-Exported-Count") ?? "0";
      const truncated = res.headers.get("X-Export-Truncated") === "true";
      setNotice(`Downloaded ${count} customer(s)${truncated ? "; export capped at 5,000 rows." : "."}`);
    } catch {
      setError("Network error while exporting customers.");
    } finally {
      setExporting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="CRM / Customer Directory"
        title="Customers"
        description="Verified customer accounts, linked leads, property interests, and follow-ups."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Select tenant company"
                className="h-9 w-52 text-xs"
                value={activeCompanyId}
                onChange={(e) => {
                  setActiveCompanyId(e.target.value);
                  void fetchCustomers(1, e.target.value);
                }}
              >
                {tenantOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.slug})
                  </option>
                ))}
              </Select>
            )}
            <Button type="button" variant="secondary" size="sm" loading={exporting} onClick={() => void handleExport()}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export CSV
            </Button>
            {canManageCustomers && (
              <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New Customer
              </Button>
            )}
          </div>
        }
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void fetchCustomers(1);
        }}
        className="flex flex-wrap items-center gap-3 rounded-md border border-slate-200 bg-white p-3"
      >
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            className="pl-8"
            placeholder="Search customer name, email, phone, company, or ID"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
          />
          Include Archived
        </label>
        <Button type="submit" variant="secondary" size="md" loading={loading}>
          Search
        </Button>
      </form>

      {error && <ErrorBanner message={error} onRetry={() => fetchCustomers(page)} />}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {notice}
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState
          icon={Contact}
          title="No customers found"
          description="Customers appear when converted from qualified leads or added directly."
        />
      ) : (
        <>
          <DataTableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Customer</TableHeaderCell>
                  <TableHeaderCell>Contact</TableHeaderCell>
                  <TableHeaderCell>Preferences & Budget</TableHeaderCell>
                  <TableHeaderCell className="text-right">Linked Leads</TableHeaderCell>
                  <TableHeaderCell className="text-right">Follow-ups</TableHeaderCell>
                  <TableHeaderCell>Created</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((cust) => {
                  const detailHref = isSuperAdmin
                    ? `/console/crm/customers/${cust.id}?companyId=${activeCompanyId}`
                    : `/console/crm/customers/${cust.id}`;
                  return (
                    <TableRow key={cust.id}>
                      <TableCell>
                        <Link
                          href={detailHref}
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          {cust.fullName}
                        </Link>
                        {cust.companyName && (
                          <div className="text-[11px] text-slate-500">{cust.companyName}</div>
                        )}
                        {cust.archivedAt && (
                          <Badge variant="neutral" className="mt-1">
                            ARCHIVED
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="font-mono text-[11px] text-slate-800">
                          {cust.phone ?? "—"}
                        </div>
                        <div className="text-[11px] text-slate-500">{cust.email ?? "—"}</div>
                      </TableCell>
                      <TableCell>
                        <div className="font-mono text-[11px] text-slate-800 tabular-nums">
                          {formatBudgetRange(cust.budgetMin, cust.budgetMax)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {cust.preferredLocation ?? "No location preference"}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {cust._count.leads}
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">
                        {cust._count.followUps}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-[11px] text-slate-500">
                        {formatTimestamp(cust.createdAt)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </DataTableContainer>

          <div className="flex items-center justify-between text-xs text-slate-600">
            <span className="tabular-nums">
              Page {page} of {totalPages} ({total} customers)
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => fetchCustomers(page - 1)}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => fetchCustomers(page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Customer</DialogTitle>
            <DialogDescription>
              Create a customer record with duplicate email/phone validation.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Full Name" htmlFor="cc-name" required>
                <Input
                  id="cc-name"
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  required
                />
              </FormField>
              <FormField label="Company / Organization" htmlFor="cc-comp">
                <Input
                  id="cc-comp"
                  value={form.companyName}
                  onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                />
              </FormField>
              <FormField label="Email" htmlFor="cc-email">
                <Input
                  id="cc-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </FormField>
              <FormField label="Phone" htmlFor="cc-phone">
                <Input
                  id="cc-phone"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </FormField>
              <FormField label="Preferred Location" htmlFor="cc-loc">
                <Input
                  id="cc-loc"
                  value={form.preferredLocation}
                  onChange={(e) => setForm({ ...form, preferredLocation: e.target.value })}
                />
              </FormField>
              <FormField label="Address" htmlFor="cc-addr">
                <Input
                  id="cc-addr"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </FormField>
              <FormField label="Budget Min" htmlFor="cc-bmin">
                <Input
                  id="cc-bmin"
                  type="number"
                  min={0}
                  value={form.budgetMin}
                  onChange={(e) => setForm({ ...form, budgetMin: e.target.value })}
                />
              </FormField>
              <FormField label="Budget Max" htmlFor="cc-bmax">
                <Input
                  id="cc-bmax"
                  type="number"
                  min={0}
                  value={form.budgetMax}
                  onChange={(e) => setForm({ ...form, budgetMax: e.target.value })}
                />
              </FormField>
            </div>
            <FormField label="Notes" htmlFor="cc-notes">
              <textarea
                id="cc-notes"
                rows={3}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Create Customer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
