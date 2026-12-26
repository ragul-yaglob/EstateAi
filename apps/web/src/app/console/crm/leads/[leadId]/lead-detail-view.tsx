"use client";

import * as React from "react";
import Link from "next/link";
import {
  Archive,
  ArrowLeft,
  Bot,
  Building2,
  CalendarPlus,
  CheckCircle2,
  Edit3,
  MessageSquarePlus,
  UserCheck,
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
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { LeadCopilotDrawer } from "@/components/crm/lead-copilot-drawer";
import { LeadMlIntelligenceCard } from "@/components/crm/lead-ml-intelligence-card";
import { ErrorBanner } from "@/components/patterns/error-banner";
import {
  formatBudgetRange,
  LEAD_STATUS_LABEL,
  LeadStatusBadge,
  PriorityBadge,
} from "@/components/crm/crm-badges";
import { formatTimestamp } from "@/lib/utils";
import {
  FOLLOW_UP_TYPE_VALUES,
  LEAD_INTENT_VALUES,
  LEAD_PRIORITY_VALUES,
  LEAD_STATUS_VALUES,
  PROPERTY_TYPE_VALUES,
} from "@/lib/crm-constants";

interface LeadDetailData {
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
  notes: string | null;
  archivedAt: string | null;
  createdAt: string;
  assignedToUser: { id: string; fullName: string; email: string; role: string } | null;
  customer: {
    id: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    companyName: string | null;
  } | null;
  propertyInterests: Array<{
    id: string;
    notes: string | null;
    createdAt: string;
    property: {
      id: string;
      title: string;
      location: string;
      propertyType: string;
      bhk: number | null;
      status: string;
    };
  }>;
  followUps: Array<{
    id: string;
    title: string;
    followUpType: string;
    priority: string;
    status: string;
    dueAt: string;
    completedAt: string | null;
    outcome: string | null;
    assignedToUser: { id: string; fullName: string } | null;
  }>;
  activities: Array<{
    id: string;
    activityType: string;
    summary: string;
    createdAt: string;
    actorUser: { id: string; fullName: string; role: string } | null;
  }>;
  communicationLogs: Array<{
    id: string;
    channel: string;
    direction: string;
    status: string;
    createdAt: string;
  }>;
  voiceCallLogs: Array<{
    id: string;
    status: string;
    durationSeconds: number;
    qualifiedFromCall: boolean;
    createdAt: string;
  }>;
}

interface LeadDetailViewProps {
  initialLead: LeadDetailData;
  companyId: string;
  isSuperAdmin: boolean;
  canReassign: boolean;
  salesTeam: Array<{ id: string; fullName: string; email: string; role: string }>;
  properties: Array<{ id: string; title: string; location: string }>;
}

export function LeadDetailView({
  initialLead,
  companyId,
  isSuperAdmin,
  canReassign,
  salesTeam,
  properties,
}: LeadDetailViewProps) {
  const [lead, setLead] = React.useState<LeadDetailData>(initialLead);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [noteText, setNoteText] = React.useState("");
  const [editOpen, setEditOpen] = React.useState(false);
  const [convertOpen, setConvertOpen] = React.useState(false);
  const [archiveConfirm, setArchiveConfirm] = React.useState(false);
  const [followUpOpen, setFollowUpOpen] = React.useState(false);
  const [copilotOpen, setCopilotOpen] = React.useState(false);
  const [linkPropId, setLinkPropId] = React.useState("");

  const [editForm, setEditForm] = React.useState({
    fullName: lead.fullName,
    email: lead.email ?? "",
    phone: lead.phone ?? "",
    intent: lead.intent,
    budgetMin: lead.budgetMin ?? "",
    budgetMax: lead.budgetMax ?? "",
    preferredLocation: lead.preferredLocation ?? "",
    preferredPropertyType: lead.preferredPropertyType ?? "",
    preferredBhk: lead.preferredBhk ? String(lead.preferredBhk) : "",
    nextAction: lead.nextAction ?? "",
    notes: lead.notes ?? "",
  });

  const [followUpForm, setFollowUpForm] = React.useState({
    title: "",
    followUpType: "CALL",
    priority: "MEDIUM",
    dueAt: "",
    notes: "",
  });

  const [convertForm, setConvertForm] = React.useState({
    companyName: "",
    address: "",
    notes: "",
  });

  const companyQuery = isSuperAdmin ? `?companyId=${companyId}` : "";

  async function refreshLead() {
    const res = await fetch(`/api/v1/crm/leads/${lead.id}${companyQuery}`, {
      cache: "no-store",
    });
    const payload = await res.json();
    if (res.ok && payload.ok) {
      setLead(payload.data.lead);
    }
  }

  async function patchLead(body: Record<string, unknown>, message: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/crm/leads/${lead.id}${companyQuery}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update lead.");
        return false;
      }
      setNotice(message);
      await refreshLead();
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/crm/leads/${lead.id}/notes${companyQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: noteText.trim() }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to add note.");
        return;
      }
      setNoteText("");
      setNotice("Note added to activity timeline.");
      await refreshLead();
    } finally {
      setBusy(false);
    }
  }

  async function handleEditSubmit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await patchLead(
      {
        fullName: editForm.fullName,
        email: editForm.email.trim() || null,
        phone: editForm.phone.trim() || null,
        intent: editForm.intent,
        budgetMin: editForm.budgetMin ? Number(editForm.budgetMin) : null,
        budgetMax: editForm.budgetMax ? Number(editForm.budgetMax) : null,
        preferredLocation: editForm.preferredLocation.trim() || null,
        preferredPropertyType: editForm.preferredPropertyType || null,
        preferredBhk: editForm.preferredBhk ? Number(editForm.preferredBhk) : null,
        nextAction: editForm.nextAction.trim() || null,
        notes: editForm.notes.trim() || null,
      },
      "Lead profile updated."
    );
    if (ok) setEditOpen(false);
  }

  async function handleConvert(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/crm/leads/${lead.id}/convert${companyQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(convertForm.companyName.trim() ? { companyName: convertForm.companyName.trim() } : {}),
          ...(convertForm.address.trim() ? { address: convertForm.address.trim() } : {}),
          ...(convertForm.notes.trim() ? { notes: convertForm.notes.trim() } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Conversion failed.");
        return;
      }
      setConvertOpen(false);
      setNotice(
        payload.data.createdNew
          ? "Lead converted to a new customer profile."
          : "Lead converted and linked to existing matching customer (duplicate prevented)."
      );
      await refreshLead();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateFollowUp(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const isoDue = new Date(followUpForm.dueAt).toISOString();
      const res = await fetch("/api/v1/crm/follow-ups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          leadId: lead.id,
          title: followUpForm.title,
          followUpType: followUpForm.followUpType,
          priority: followUpForm.priority,
          dueAt: isoDue,
          ...(followUpForm.notes.trim() ? { notes: followUpForm.notes.trim() } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to schedule follow-up.");
        return;
      }
      setFollowUpOpen(false);
      setFollowUpForm({ title: "", followUpType: "CALL", priority: "MEDIUM", dueAt: "", notes: "" });
      setNotice("Follow-up scheduled.");
      await refreshLead();
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkProperty(e: React.FormEvent) {
    e.preventDefault();
    if (!linkPropId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/crm/leads/${lead.id}/interests${companyQuery}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ propertyId: linkPropId }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to link property.");
        return;
      }
      setLinkPropId("");
      setNotice("Property interest linked.");
      await refreshLead();
    } finally {
      setBusy(false);
    }
  }

  const backHref = isSuperAdmin
    ? `/console/crm/leads?companyId=${companyId}`
    : "/console/crm/leads";

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb={`CRM / Leads / ${lead.id.slice(0, 8)}`}
        title={lead.fullName}
        description={`Source: ${lead.source} · Created ${formatTimestamp(lead.createdAt)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="secondary" size="sm">
              <Link href={backHref}>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to Leads
              </Link>
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              Edit
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setFollowUpOpen(true)}
            >
              <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Schedule Follow-up
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setCopilotOpen(true)}
            >
              <Bot className="h-3.5 w-3.5" aria-hidden="true" />
              AI Lead Copilot
            </Button>
            {!lead.customer && (
              <Button type="button" size="sm" onClick={() => setConvertOpen(true)}>
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Convert to Customer
              </Button>
            )}
            <Button
              type="button"
              variant={lead.archivedAt ? "secondary" : "danger"}
              size="sm"
              onClick={() => setArchiveConfirm(true)}
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              {lead.archivedAt ? "Restore" : "Archive"}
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

      {/* Status / Priority / Assignment Quick Controls */}
      <div className="grid gap-4 rounded-md border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Pipeline Stage
          </span>
          <Select
            aria-label="Pipeline stage"
            disabled={busy}
            value={lead.status}
            onChange={(e) =>
              void patchLead({ status: e.target.value }, "Lead status updated.")
            }
          >
            {LEAD_STATUS_VALUES
              .filter((s) => s !== "CONVERTED" || s === lead.status)
              .map((s) => (
              <option key={s} value={s}>
                {LEAD_STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </div>

        <div className="space-y-1.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Priority
          </span>
          <Select
            aria-label="Lead priority"
            disabled={busy}
            value={lead.priority}
            onChange={(e) =>
              void patchLead({ priority: e.target.value }, "Lead priority updated.")
            }
          >
            {LEAD_PRIORITY_VALUES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </div>

        <div className="space-y-1.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Assigned Salesperson
          </span>
          {canReassign ? (
            <Select
              aria-label="Assigned salesperson"
              disabled={busy}
              value={lead.assignedToUser?.id ?? ""}
              onChange={(e) =>
                void patchLead(
                  { assignedToUserId: e.target.value || null },
                  "Lead assignment updated."
                )
              }
            >
              <option value="">Unassigned</option>
              {salesTeam.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName} ({u.role})
                </option>
              ))}
            </Select>
          ) : (
            <p className="pt-2 text-xs font-medium text-slate-800">
              {lead.assignedToUser?.fullName ?? "Unassigned"}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Linked Customer
          </span>
          {lead.customer ? (
            <Link
              href={
                isSuperAdmin
                  ? `/console/crm/customers/${lead.customer.id}?companyId=${companyId}`
                  : `/console/crm/customers/${lead.customer.id}`
              }
              className="inline-flex items-center gap-1.5 pt-2 text-xs font-semibold text-blue-700 hover:underline"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              {lead.customer.fullName}
            </Link>
          ) : (
            <p className="pt-2 text-xs text-slate-500">Not yet converted</p>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left column: Contact, Requirements, Property Interests */}
        <div className="min-w-0 space-y-6">
          <LeadMlIntelligenceCard
            leadId={lead.id}
            companyId={companyId}
            isSuperAdmin={isSuperAdmin}
          />
          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Contact & Requirements</PanelTitle>
                <PanelDescription>Preferences and qualification details.</PanelDescription>
              </div>
              <div className="flex gap-1.5">
                <LeadStatusBadge status={lead.status} />
                <PriorityBadge priority={lead.priority} />
              </div>
            </PanelHeader>
            <PanelContent>
              <dl className="divide-y divide-slate-200 text-xs">
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Phone</dt>
                  <dd className="font-mono text-slate-900">{lead.phone ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Email</dt>
                  <dd className="text-slate-900">{lead.email ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Intent</dt>
                  <dd className="font-medium text-slate-900">{lead.intent}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Budget</dt>
                  <dd className="font-mono text-slate-900 tabular-nums">
                    {formatBudgetRange(lead.budgetMin, lead.budgetMax)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Preferred Location</dt>
                  <dd className="text-slate-900">{lead.preferredLocation ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-slate-500">Property / BHK</dt>
                  <dd className="text-slate-900">
                    {[lead.preferredPropertyType, lead.preferredBhk ? `${lead.preferredBhk} BHK` : null]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </dd>
                </div>
                <div className="py-2">
                  <dt className="text-slate-500">Next Action</dt>
                  <dd className="mt-1 text-slate-900">{lead.nextAction ?? "None scheduled"}</dd>
                </div>
                {lead.notes && (
                  <div className="py-2">
                    <dt className="text-slate-500">Summary Notes</dt>
                    <dd className="mt-1 whitespace-pre-wrap text-slate-800">{lead.notes}</dd>
                  </div>
                )}
              </dl>
            </PanelContent>
          </Panel>

          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Property Interests</PanelTitle>
                <PanelDescription>Properties matched or enquired by lead.</PanelDescription>
              </div>
              <Building2 className="h-4 w-4 text-slate-400" />
            </PanelHeader>
            <PanelContent className="space-y-3">
              {properties.length > 0 && (
                <form onSubmit={handleLinkProperty} className="flex gap-2">
                  <Select
                    aria-label="Select property to link"
                    value={linkPropId}
                    onChange={(e) => setLinkPropId(e.target.value)}
                  >
                    <option value="">Link property...</option>
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.location})
                      </option>
                    ))}
                  </Select>
                  <Button type="submit" size="sm" variant="secondary" disabled={!linkPropId || busy}>
                    Link
                  </Button>
                </form>
              )}

              {lead.propertyInterests.length === 0 ? (
                <p className="text-xs text-slate-500">No properties linked yet.</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-xs">
                  {lead.propertyInterests.map((pi) => (
                    <li key={pi.id} className="py-2">
                      <div className="font-medium text-slate-900">{pi.property.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {pi.property.location} · {pi.property.propertyType} · {pi.property.status}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </PanelContent>
          </Panel>
        </div>

        {/* Right 2 columns: Notes, Follow-ups, Timeline & Communications */}
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Add Note</PanelTitle>
                <PanelDescription>Append an internal note to the lead activity log.</PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent>
              <form onSubmit={handleAddNote} className="flex flex-col gap-2 sm:flex-row">
                <Input
                  placeholder="Log call summary, buyer feedback, or requirement update..."
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  required
                />
                <Button type="submit" size="md" loading={busy}>
                  <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Note
                </Button>
              </form>
            </PanelContent>
          </Panel>

          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Follow-ups ({lead.followUps.length})</PanelTitle>
                <PanelDescription>Scheduled and completed follow-up actions.</PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent>
              {lead.followUps.length === 0 ? (
                <p className="text-xs text-slate-500">No follow-ups scheduled for this lead.</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-xs">
                  {lead.followUps.map((f) => (
                    <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div>
                        <div className="font-medium text-slate-900">{f.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {f.followUpType} · Due {formatTimestamp(f.dueAt)}
                          {f.assignedToUser ? ` · ${f.assignedToUser.fullName}` : ""}
                        </div>
                        {f.outcome && (
                          <div className="mt-1 text-[11px] text-emerald-800">
                            Outcome: {f.outcome}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <PriorityBadge priority={f.priority} />
                        <Badge variant={f.status === "COMPLETED" ? "success" : "info"}>
                          {f.status}
                        </Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </PanelContent>
          </Panel>

          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle>Activity & Communication History</PanelTitle>
                <PanelDescription>
                  Status transitions, assignments, notes, and channel interactions.
                </PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent className="space-y-4">
              {lead.activities.length === 0 ? (
                <p className="text-xs text-slate-500">No activity recorded yet.</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-xs">
                  {lead.activities.map((act) => (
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
                        <p className="mt-1 text-[11px] text-slate-500">
                          {act.actorUser
                            ? `${act.actorUser.fullName} (${act.actorUser.role})`
                            : "System"}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-slate-500">
                        {formatTimestamp(act.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {(lead.communicationLogs.length > 0 || lead.voiceCallLogs.length > 0) && (
                <div className="border-t border-slate-200 pt-3">
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Channel Telemetry ({lead.communicationLogs.length} messages ·{" "}
                    {lead.voiceCallLogs.length} calls)
                  </p>
                  <ul className="space-y-1.5 text-xs text-slate-700">
                    {lead.communicationLogs.map((c) => (
                      <li key={c.id} className="flex justify-between">
                        <span>
                          {c.channel} ({c.direction}) — {c.status}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {formatTimestamp(c.createdAt)}
                        </span>
                      </li>
                    ))}
                    {lead.voiceCallLogs.map((v) => (
                      <li key={v.id} className="flex justify-between">
                        <span>
                          VOICE CALL ({v.status}) — {v.durationSeconds}s
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {formatTimestamp(v.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </PanelContent>
          </Panel>
        </div>
      </div>

      {/* Edit Lead Modal */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Lead</DialogTitle>
            <DialogDescription>Update contact details, preferences, and budget.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEditSubmit} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Full Name" htmlFor="el-name" required>
                <Input
                  id="el-name"
                  value={editForm.fullName}
                  onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                  required
                />
              </FormField>
              <FormField label="Phone" htmlFor="el-phone">
                <Input
                  id="el-phone"
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                />
              </FormField>
              <FormField label="Email" htmlFor="el-email">
                <Input
                  id="el-email"
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                />
              </FormField>
              <FormField label="Intent" htmlFor="el-intent">
                <Select
                  id="el-intent"
                  value={editForm.intent}
                  onChange={(e) => setEditForm({ ...editForm, intent: e.target.value })}
                >
                  {LEAD_INTENT_VALUES.map((i) => (
                    <option key={i} value={i}>
                      {i}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Budget Min" htmlFor="el-bmin">
                <Input
                  id="el-bmin"
                  type="number"
                  min={0}
                  value={editForm.budgetMin}
                  onChange={(e) => setEditForm({ ...editForm, budgetMin: e.target.value })}
                />
              </FormField>
              <FormField label="Budget Max" htmlFor="el-bmax">
                <Input
                  id="el-bmax"
                  type="number"
                  min={0}
                  value={editForm.budgetMax}
                  onChange={(e) => setEditForm({ ...editForm, budgetMax: e.target.value })}
                />
              </FormField>
              <FormField label="Preferred Location" htmlFor="el-loc">
                <Input
                  id="el-loc"
                  value={editForm.preferredLocation}
                  onChange={(e) => setEditForm({ ...editForm, preferredLocation: e.target.value })}
                />
              </FormField>
              <FormField label="Property Type" htmlFor="el-ptype">
                <Select
                  id="el-ptype"
                  value={editForm.preferredPropertyType}
                  onChange={(e) =>
                    setEditForm({ ...editForm, preferredPropertyType: e.target.value })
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
              <FormField label="Preferred BHK" htmlFor="el-bhk">
                <Input
                  id="el-bhk"
                  type="number"
                  min={1}
                  max={20}
                  value={editForm.preferredBhk}
                  onChange={(e) => setEditForm({ ...editForm, preferredBhk: e.target.value })}
                />
              </FormField>
              <FormField label="Next Action" htmlFor="el-next">
                <Input
                  id="el-next"
                  value={editForm.nextAction}
                  onChange={(e) => setEditForm({ ...editForm, nextAction: e.target.value })}
                />
              </FormField>
            </div>
            <FormField label="Notes" htmlFor="el-notes">
              <textarea
                id="el-notes"
                rows={3}
                value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Save Changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Convert to Customer Modal */}
      <Dialog open={convertOpen} onOpenChange={setConvertOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Convert Lead to Customer</DialogTitle>
            <DialogDescription>
              Automatically links an existing matching customer (by email/phone) or creates a new customer record without duplicates.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConvert} className="space-y-3">
            <FormField label="Corporate / Company Name (Optional)" htmlFor="conv-comp">
              <Input
                id="conv-comp"
                value={convertForm.companyName}
                onChange={(e) => setConvertForm({ ...convertForm, companyName: e.target.value })}
              />
            </FormField>
            <FormField label="Address (Optional)" htmlFor="conv-addr">
              <Input
                id="conv-addr"
                value={convertForm.address}
                onChange={(e) => setConvertForm({ ...convertForm, address: e.target.value })}
              />
            </FormField>
            <FormField label="Conversion Notes (Optional)" htmlFor="conv-notes">
              <Input
                id="conv-notes"
                value={convertForm.notes}
                onChange={(e) => setConvertForm({ ...convertForm, notes: e.target.value })}
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setConvertOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Confirm Conversion
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Schedule Follow-up Modal */}
      <Dialog open={followUpOpen} onOpenChange={setFollowUpOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule Follow-up</DialogTitle>
            <DialogDescription>Create a follow-up task linked to {lead.fullName}.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateFollowUp} className="space-y-3">
            <FormField label="Title" htmlFor="fu-title" required>
              <Input
                id="fu-title"
                value={followUpForm.title}
                onChange={(e) => setFollowUpForm({ ...followUpForm, title: e.target.value })}
                placeholder="Confirm site visit slot"
                required
              />
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Type" htmlFor="fu-type">
                <Select
                  id="fu-type"
                  value={followUpForm.followUpType}
                  onChange={(e) =>
                    setFollowUpForm({ ...followUpForm, followUpType: e.target.value })
                  }
                >
                  {FOLLOW_UP_TYPE_VALUES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Priority" htmlFor="fu-prio">
                <Select
                  id="fu-prio"
                  value={followUpForm.priority}
                  onChange={(e) => setFollowUpForm({ ...followUpForm, priority: e.target.value })}
                >
                  {LEAD_PRIORITY_VALUES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <FormField label="Due Date & Time" htmlFor="fu-due" required>
              <Input
                id="fu-due"
                type="datetime-local"
                value={followUpForm.dueAt}
                onChange={(e) => setFollowUpForm({ ...followUpForm, dueAt: e.target.value })}
                required
              />
            </FormField>
            <FormField label="Notes" htmlFor="fu-notes">
              <Input
                id="fu-notes"
                value={followUpForm.notes}
                onChange={(e) => setFollowUpForm({ ...followUpForm, notes: e.target.value })}
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setFollowUpOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Schedule
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={archiveConfirm}
        onOpenChange={setArchiveConfirm}
        title={lead.archivedAt ? `Restore ${lead.fullName}?` : `Archive ${lead.fullName}?`}
        description={
          lead.archivedAt
            ? "Restoring brings this lead back into active listings and pipelines."
            : "Archiving hides this lead from active pipelines while preserving activity and audit history."
        }
        confirmLabel={lead.archivedAt ? "Restore Lead" : "Archive Lead"}
        variant={lead.archivedAt ? "primary" : "danger"}
        loading={busy}
        onConfirm={async () => {
          const ok = await patchLead(
            { archived: !lead.archivedAt },
            lead.archivedAt ? "Lead restored." : "Lead archived."
          );
          if (ok) setArchiveConfirm(false);
        }}
      />

      <LeadCopilotDrawer
        open={copilotOpen}
        onOpenChange={setCopilotOpen}
        leadId={lead.id}
        leadName={lead.fullName}
        leadStatus={lead.status}
        preferredLocation={lead.preferredLocation}
        preferredBhk={lead.preferredBhk}
        companyId={companyId}
        isSuperAdmin={isSuperAdmin}
        onLeadUpdated={refreshLead}
      />
    </div>
  );
}
