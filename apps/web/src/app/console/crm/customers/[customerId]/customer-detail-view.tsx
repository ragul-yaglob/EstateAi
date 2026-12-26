"use client";

import * as React from "react";
import Link from "next/link";
import { Archive, ArrowLeft, Edit3, RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { ErrorBanner } from "@/components/patterns/error-banner";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { formatBudgetRange, LeadStatusBadge } from "@/components/crm/crm-badges";
import { formatTimestamp } from "@/lib/utils";

interface CustomerDetailData {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  address: string | null;
  preferredLocation: string | null;
  budgetMin: string | null;
  budgetMax: string | null;
  notes: string | null;
  archivedAt: string | null;
  createdAt: string;
  leads: Array<{
    id: string;
    fullName: string;
    status: string;
    source: string;
    createdAt: string;
    assignedToUser: { id: string; fullName: string } | null;
    propertyInterests: Array<{
      id: string;
      title: string;
      location: string;
      propertyType: string;
      status: string;
    }>;
  }>;
  followUps: Array<{
    id: string;
    title: string;
    followUpType: string;
    status: string;
    dueAt: string;
    outcome: string | null;
    lead: { id: string; fullName: string };
    assignedToUser: { id: string; fullName: string } | null;
  }>;
  leadActivities: Array<{
    id: string;
    activityType: string;
    summary: string;
    createdAt: string;
    actorUser: { id: string; fullName: string; role: string } | null;
  }>;
}

interface CustomerDetailViewProps {
  initialCustomer: CustomerDetailData;
  companyId: string;
  isSuperAdmin: boolean;
  canManageCustomers: boolean;
}

export function CustomerDetailView({
  initialCustomer,
  companyId,
  isSuperAdmin,
  canManageCustomers,
}: CustomerDetailViewProps) {
  const [customer, setCustomer] = React.useState(initialCustomer);
  const [editOpen, setEditOpen] = React.useState(false);
  const [archiveOpen, setArchiveOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [archiving, setArchiving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [form, setForm] = React.useState({
    fullName: customer.fullName,
    email: customer.email ?? "",
    phone: customer.phone ?? "",
    companyName: customer.companyName ?? "",
    address: customer.address ?? "",
    preferredLocation: customer.preferredLocation ?? "",
    budgetMin: customer.budgetMin ?? "",
    budgetMax: customer.budgetMax ?? "",
    notes: customer.notes ?? "",
  });

  const qs = isSuperAdmin ? `?companyId=${companyId}` : "";
  const backHref = isSuperAdmin
    ? `/console/crm/customers?companyId=${companyId}`
    : "/console/crm/customers";

  // Deduplicated linked properties across customer's leads
  const linkedProperties = React.useMemo(() => {
    const map = new Map<
      string,
      { id: string; title: string; location: string; propertyType: string; status: string }
    >();
    for (const l of customer.leads) {
      for (const p of l.propertyInterests) {
        map.set(p.id, p);
      }
    }
    return Array.from(map.values());
  }, [customer.leads]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/crm/customers/${customer.id}${qs}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: form.fullName,
          email: form.email.trim() || null,
          phone: form.phone.trim() || null,
          companyName: form.companyName.trim() || null,
          address: form.address.trim() || null,
          preferredLocation: form.preferredLocation.trim() || null,
          budgetMin: form.budgetMin ? Number(form.budgetMin) : null,
          budgetMax: form.budgetMax ? Number(form.budgetMax) : null,
          notes: form.notes.trim() || null,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update customer.");
        return;
      }
      setCustomer((prev) => ({
        ...prev,
        ...payload.data.customer,
        budgetMin: payload.data.customer.budgetMin
          ? String(payload.data.customer.budgetMin)
          : null,
        budgetMax: payload.data.customer.budgetMax
          ? String(payload.data.customer.budgetMax)
          : null,
      }));
      setEditOpen(false);
      setNotice("Customer profile updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error while updating customer.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleArchived() {
    const archived = !customer.archivedAt;
    setArchiving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/crm/customers/${customer.id}${qs}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update customer archive status.");
        return;
      }
      setCustomer((prev) => ({
        ...prev,
        archivedAt: payload.data.customer.archivedAt ?? null,
      }));
      setNotice(archived ? "Customer archived." : "Customer restored.");
      setArchiveOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error while updating customer.");
    } finally {
      setArchiving(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb={`CRM / Customers / ${customer.id.slice(0, 8)}`}
        title={customer.fullName}
        description={`Customer since ${formatTimestamp(customer.createdAt)}`}
        actions={
          <div className="flex gap-2">
            <Button asChild variant="secondary" size="sm">
              <Link href={backHref}>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to Customers
              </Link>
            </Button>
            {canManageCustomers && (
              <>
                <Button type="button" variant="secondary" size="sm" onClick={() => setArchiveOpen(true)}>
                  {customer.archivedAt ? (
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {customer.archivedAt ? "Restore" : "Archive"}
                </Button>
                <Button type="button" size="sm" onClick={() => setEditOpen(true)}>
                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit Profile
                </Button>
              </>
            )}
          </div>
        }
      />

      {error && <ErrorBanner message={error} />}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {notice}
        </div>
      )}
      {customer.archivedAt && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
          This customer is archived and excluded from the active customer directory.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6">
          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Customer Profile</PanelTitle>
                <PanelDescription>Verified contact & preference record.</PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent>
              <dl className="divide-y divide-slate-200 text-xs">
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Phone</dt>
                  <dd className="font-mono text-slate-900">{customer.phone ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Email</dt>
                  <dd className="text-slate-900">{customer.email ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Organization</dt>
                  <dd className="text-slate-900">{customer.companyName ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Preferred Location</dt>
                  <dd className="text-slate-900">{customer.preferredLocation ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Budget</dt>
                  <dd className="font-mono text-slate-900 tabular-nums">
                    {formatBudgetRange(customer.budgetMin, customer.budgetMax)}
                  </dd>
                </div>
                <div className="py-2">
                  <dt className="text-slate-500">Address</dt>
                  <dd className="mt-1 text-slate-900">{customer.address ?? "—"}</dd>
                </div>
                {customer.notes && (
                  <div className="py-2">
                    <dt className="text-slate-500">Notes</dt>
                    <dd className="mt-1 whitespace-pre-wrap text-slate-800">{customer.notes}</dd>
                  </div>
                )}
              </dl>
            </PanelContent>
          </Panel>

          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Properties of Interest ({linkedProperties.length})</PanelTitle>
                <PanelDescription>Aggregated from linked leads.</PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent>
              {linkedProperties.length === 0 ? (
                <p className="text-xs text-slate-500">No properties linked yet.</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-xs">
                  {linkedProperties.map((p) => (
                    <li key={p.id} className="py-2">
                      <div className="font-medium text-slate-900">{p.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {p.location} · {p.propertyType} · {p.status}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </PanelContent>
          </Panel>
        </div>

        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Linked Leads ({customer.leads.length})</PanelTitle>
                <PanelDescription>Lead journeys associated with this customer.</PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent>
              {customer.leads.length === 0 ? (
                <p className="text-xs text-slate-500">No linked leads.</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-xs">
                  {customer.leads.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div>
                        <Link
                          href={
                            isSuperAdmin
                              ? `/console/crm/leads/${l.id}?companyId=${companyId}`
                              : `/console/crm/leads/${l.id}`
                          }
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          {l.fullName}
                        </Link>
                        <div className="text-[11px] text-slate-500">
                          Source: {l.source} ·{" "}
                          {l.assignedToUser ? `Assignee: ${l.assignedToUser.fullName}` : "Unassigned"}
                        </div>
                      </div>
                      <LeadStatusBadge status={l.status} />
                    </li>
                  ))}
                </ul>
              )}
            </PanelContent>
          </Panel>

          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Follow-up History ({customer.followUps.length})</PanelTitle>
                <PanelDescription>Past and upcoming scheduled touchpoints.</PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent>
              {customer.followUps.length === 0 ? (
                <p className="text-xs text-slate-500">No follow-up history.</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-xs">
                  {customer.followUps.map((f) => (
                    <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div>
                        <div className="font-medium text-slate-900">{f.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {f.followUpType} · {formatTimestamp(f.dueAt)}
                        </div>
                        {f.outcome && (
                          <div className="mt-1 text-[11px] text-emerald-800">
                            Outcome: {f.outcome}
                          </div>
                        )}
                      </div>
                      <Badge variant={f.status === "COMPLETED" ? "success" : "info"}>
                        {f.status}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </PanelContent>
          </Panel>

          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Interaction History</PanelTitle>
                <PanelDescription>CRM activities linked to this customer.</PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent>
              {customer.leadActivities.length === 0 ? (
                <p className="text-xs text-slate-500">No interactions recorded yet.</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-xs">
                  {customer.leadActivities.map((act) => (
                    <li
                      key={act.id}
                      className="flex flex-col gap-1.5 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="neutral" className="shrink-0 font-mono">
                            {act.activityType}
                          </Badge>
                          <span className="break-words font-medium text-slate-900">
                            {act.summary}
                          </span>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-slate-500">
                        {formatTimestamp(act.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </PanelContent>
          </Panel>
        </div>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Customer Profile</DialogTitle>
            <DialogDescription>Update contact, address, and preferences.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Full Name" htmlFor="ec-name" required>
                <Input
                  id="ec-name"
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  required
                />
              </FormField>
              <FormField label="Company" htmlFor="ec-comp">
                <Input
                  id="ec-comp"
                  value={form.companyName}
                  onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                />
              </FormField>
              <FormField label="Email" htmlFor="ec-email">
                <Input
                  id="ec-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </FormField>
              <FormField label="Phone" htmlFor="ec-phone">
                <Input
                  id="ec-phone"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </FormField>
              <FormField label="Preferred Location" htmlFor="ec-loc">
                <Input
                  id="ec-loc"
                  value={form.preferredLocation}
                  onChange={(e) => setForm({ ...form, preferredLocation: e.target.value })}
                />
              </FormField>
              <FormField label="Address" htmlFor="ec-addr">
                <Input
                  id="ec-addr"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </FormField>
              <FormField label="Budget Min" htmlFor="ec-bmin">
                <Input
                  id="ec-bmin"
                  type="number"
                  min={0}
                  value={form.budgetMin}
                  onChange={(e) => setForm({ ...form, budgetMin: e.target.value })}
                />
              </FormField>
              <FormField label="Budget Max" htmlFor="ec-bmax">
                <Input
                  id="ec-bmax"
                  type="number"
                  min={0}
                  value={form.budgetMax}
                  onChange={(e) => setForm({ ...form, budgetMax: e.target.value })}
                />
              </FormField>
            </div>
            <FormField label="Notes" htmlFor="ec-notes">
              <textarea
                id="ec-notes"
                rows={3}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                Save Profile
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={customer.archivedAt ? `Restore ${customer.fullName}?` : `Archive ${customer.fullName}?`}
        description={
          customer.archivedAt
            ? "This customer will appear in the active customer directory again."
            : "This customer will be hidden from the active directory. Existing leads, follow-ups, and history will remain available."
        }
        confirmLabel={customer.archivedAt ? "Restore Customer" : "Archive Customer"}
        variant={customer.archivedAt ? "primary" : "danger"}
        loading={archiving}
        onConfirm={toggleArchived}
      />
    </div>
  );
}
