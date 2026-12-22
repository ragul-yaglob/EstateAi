"use client";

import * as React from "react";
import Link from "next/link";
import {
  Building2,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  List,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  User,
  Video,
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
import { ErrorBanner } from "@/components/patterns/error-banner";

type AppointmentStatus =
  | "SCHEDULED"
  | "CONFIRMED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELLED"
  | "NO_SHOW";

type AppointmentType =
  | "PROPERTY_SITE_VISIT"
  | "CUSTOMER_MEETING"
  | "ONLINE_MEETING"
  | "OFFICE_MEETING";

interface AppointmentRow {
  id: string;
  title: string;
  description: string | null;
  appointmentType: AppointmentType;
  status: AppointmentStatus;
  startsAt: string;
  endsAt: string;
  timezone: string;
  location: string | null;
  meetingUrl: string | null;
  rescheduleCount: number;
  cancelReason: string | null;
  assignedToUserId: string | null;
  leadId: string | null;
  customerId: string | null;
  propertyId: string | null;
  lead?: { id: string; fullName: string; status: string; source: string } | null;
  customer?: { id: string; fullName: string } | null;
  property?: {
    id: string;
    title: string;
    location: string;
    propertyType: string;
    bhk: number | null;
    status: string;
  } | null;
  assignedToUser?: { id: string; fullName: string; role: string } | null;
  statusHistory?: Array<{
    id: string;
    fromStatus: AppointmentStatus | null;
    toStatus: AppointmentStatus;
    reason: string | null;
    createdAt: string;
  }>;
  activityLogs?: Array<{
    id: string;
    activityType: string;
    summary: string;
    createdAt: string;
  }>;
}

interface AppointmentSummary {
  total: number;
  today: number;
  upcoming: number;
  confirmed: number;
  inProgress: number;
  completed: number;
  cancelled: number;
  noShow: number;
  timezone: string;
}

interface Props {
  companyId: string;
  companyName: string;
  defaultTimezone: string;
  currentUserId: string;
  role: string;
  isSuperAdmin: boolean;
  canReassign: boolean;
  team: Array<{ id: string; fullName: string; role: string }>;
  leads: Array<{ id: string; fullName: string }>;
  customers: Array<{ id: string; fullName: string }>;
  properties: Array<{ id: string; title: string; location: string }>;
}

const STATUS_BADGE: Record<AppointmentStatus, "info" | "success" | "warning" | "danger" | "neutral"> = {
  SCHEDULED: "info",
  CONFIRMED: "success",
  IN_PROGRESS: "warning",
  COMPLETED: "success",
  CANCELLED: "danger",
  NO_SHOW: "neutral",
};

const TYPE_LABEL: Record<AppointmentType, string> = {
  PROPERTY_SITE_VISIT: "Site Visit",
  CUSTOMER_MEETING: "Client Meeting",
  ONLINE_MEETING: "Video Meeting",
  OFFICE_MEETING: "Office Meeting",
};

const NEXT_ACTIONS: Record<AppointmentStatus, Array<{ status: AppointmentStatus; label: string; variant: "primary" | "secondary" | "danger" }>> = {
  SCHEDULED: [
    { status: "CONFIRMED", label: "Confirm", variant: "primary" },
    { status: "IN_PROGRESS", label: "Start", variant: "secondary" },
    { status: "NO_SHOW", label: "No-Show", variant: "secondary" },
    { status: "CANCELLED", label: "Cancel", variant: "danger" },
  ],
  CONFIRMED: [
    { status: "IN_PROGRESS", label: "Start", variant: "primary" },
    { status: "COMPLETED", label: "Complete", variant: "secondary" },
    { status: "NO_SHOW", label: "No-Show", variant: "secondary" },
    { status: "CANCELLED", label: "Cancel", variant: "danger" },
  ],
  IN_PROGRESS: [
    { status: "COMPLETED", label: "Complete", variant: "primary" },
    { status: "NO_SHOW", label: "No-Show", variant: "secondary" },
    { status: "CANCELLED", label: "Cancel", variant: "danger" },
  ],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

function fmtTime(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleTimeString();
  }
}

function fmtDateTime(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: tz,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}

function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AppointmentsWorkspace({
  companyId,
  companyName,
  defaultTimezone,
  currentUserId,
  isSuperAdmin,
  canReassign,
  team,
  leads,
  customers,
  properties,
}: Props) {
  const [viewMode, setViewMode] = React.useState<"calendar" | "list">("calendar");
  const [calMode, setCalMode] = React.useState<"day" | "week" | "month">("week");
  const [cursorDate, setCursorDate] = React.useState<Date>(() => new Date());

  const [summary, setSummary] = React.useState<AppointmentSummary | null>(null);
  const [items, setItems] = React.useState<AppointmentRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Filters
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState("");
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc");

  // Create/Edit modal
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [form, setForm] = React.useState({
    title: "",
    description: "",
    appointmentType: "PROPERTY_SITE_VISIT" as AppointmentType,
    leadId: "",
    customerId: "",
    propertyId: "",
    assignedToUserId: currentUserId,
    startsAt: "",
    endsAt: "",
    timezone: defaultTimezone,
    location: "",
    meetingUrl: "",
    reason: "",
  });

  // Detail modal
  const [selected, setSelected] = React.useState<AppointmentRow | null>(null);
  const [cancelReason, setCancelReason] = React.useState("");

  const companyQs = isSuperAdmin ? `companyId=${encodeURIComponent(companyId)}` : "";

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (isSuperAdmin) params.set("companyId", companyId);
      params.set("limit", "100");
      params.set("sortBy", "startsAt");
      params.set("sortDir", sortDir);
      if (statusFilter) params.set("status", statusFilter);
      if (typeFilter) params.set("appointmentType", typeFilter);
      if (search.trim()) params.set("search", search.trim());

      const [sumRes, listRes] = await Promise.all([
        fetch(`/api/v1/appointments/summary${companyQs ? `?${companyQs}` : ""}`),
        fetch(`/api/v1/appointments?${params.toString()}`),
      ]);
      const sumJson = await sumRes.json();
      const listJson = await listRes.json();
      if (!sumRes.ok) throw new Error(sumJson?.error?.message ?? "Failed to load appointment summary.");
      if (!listRes.ok) throw new Error(listJson?.error?.message ?? "Failed to load appointments.");
      setSummary(sumJson.data);
      setItems(listJson.data.items ?? []);
      setTotal(listJson.data.total ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load appointments.");
    } finally {
      setLoading(false);
    }
  }, [companyId, companyQs, isSuperAdmin, search, sortDir, statusFilter, typeFilter]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  async function openDetail(id: string) {
    setError(null);
    try {
      const res = await fetch(`/api/v1/appointments/${id}${companyQs ? `?${companyQs}` : ""}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load appointment details.");
      setSelected(json.data.appointment);
      setCancelReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load appointment.");
    }
  }

  function openCreate() {
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    setEditingId(null);
    setForm({
      title: "",
      description: "",
      appointmentType: "PROPERTY_SITE_VISIT",
      leadId: "",
      customerId: "",
      propertyId: "",
      assignedToUserId: currentUserId,
      startsAt: toLocalInputValue(start.toISOString()),
      endsAt: toLocalInputValue(end.toISOString()),
      timezone: defaultTimezone,
      location: "",
      meetingUrl: "",
      reason: "",
    });
    setFormOpen(true);
  }

  function openEdit(appt: AppointmentRow) {
    setEditingId(appt.id);
    setForm({
      title: appt.title,
      description: appt.description ?? "",
      appointmentType: appt.appointmentType,
      leadId: appt.leadId ?? "",
      customerId: appt.customerId ?? "",
      propertyId: appt.propertyId ?? "",
      assignedToUserId: appt.assignedToUserId ?? currentUserId,
      startsAt: toLocalInputValue(appt.startsAt),
      endsAt: toLocalInputValue(appt.endsAt),
      timezone: appt.timezone,
      location: appt.location ?? "",
      meetingUrl: appt.meetingUrl ?? "",
      reason: "",
    });
    setSelected(null);
    setFormOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const startIso = new Date(form.startsAt).toISOString();
      const endIso = new Date(form.endsAt).toISOString();
      if (editingId) {
        const res = await fetch(`/api/v1/appointments/${editingId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(isSuperAdmin ? { companyId } : {}),
            title: form.title,
            description: form.description || null,
            location: form.location || null,
            meetingUrl: form.meetingUrl || null,
            ...(canReassign ? { assignedToUserId: form.assignedToUserId || null } : {}),
            startsAt: startIso,
            endsAt: endIso,
            timezone: form.timezone,
            reason: form.reason || undefined,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message ?? "Failed to update appointment.");
        setNotice("Appointment updated successfully.");
      } else {
        const res = await fetch("/api/v1/appointments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(isSuperAdmin ? { companyId } : {}),
            title: form.title,
            description: form.description || undefined,
            appointmentType: form.appointmentType,
            leadId: form.leadId || undefined,
            customerId: form.customerId || undefined,
            propertyId: form.propertyId || undefined,
            assignedToUserId: canReassign ? form.assignedToUserId || undefined : undefined,
            startsAt: startIso,
            endsAt: endIso,
            timezone: form.timezone,
            location: form.location || undefined,
            meetingUrl: form.meetingUrl || undefined,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message ?? "Failed to create appointment.");
        setNotice("Appointment scheduled.");
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save appointment.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusTransition(apptId: string, status: AppointmentStatus) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/appointments/${apptId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          status,
          reason: status === "CANCELLED" ? cancelReason || "Cancelled via workspace" : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Status transition failed.");
      setNotice(`Appointment marked ${status}.`);
      await loadData();
      await openDetail(apptId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Status transition failed.");
    } finally {
      setBusy(false);
    }
  }

  function shiftCursor(dir: -1 | 1) {
    const next = new Date(cursorDate);
    if (calMode === "day") next.setDate(next.getDate() + dir);
    else if (calMode === "week") next.setDate(next.getDate() + dir * 7);
    else next.setMonth(next.getMonth() + dir);
    setCursorDate(next);
  }

  // Group items by local YYYY-MM-DD
  const itemsByDay = React.useMemo(() => {
    const map = new Map<string, AppointmentRow[]>();
    for (const appt of items) {
      const key = toDateKey(new Date(appt.startsAt));
      const list = map.get(key) ?? [];
      list.push(appt);
      map.set(key, list);
    }
    return map;
  }, [items]);

  const calendarDays = React.useMemo(() => {
    if (calMode === "day") return [new Date(cursorDate)];
    if (calMode === "week") {
      const start = new Date(cursorDate);
      start.setDate(start.getDate() - start.getDay());
      return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        return d;
      });
    }
    const first = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay());
    return Array.from({ length: 35 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [calMode, cursorDate]);

  const periodTitle = React.useMemo(() => {
    if (calMode === "day") {
      return cursorDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    }
    if (calMode === "week") {
      const first = calendarDays[0];
      const last = calendarDays[6];
      return `${first.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })} – ${last.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}`;
    }
    return cursorDate.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  }, [calMode, calendarDays, cursorDate]);

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="CRM / Appointments"
        title="Appointments & Site Visits"
        description={`Schedule property site visits, client meetings, and online consultations for ${companyName}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadData()} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </Button>
            <Button type="button" size="sm" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Appointment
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

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Total", value: summary?.total ?? 0 },
          { label: "Today", value: summary?.today ?? 0 },
          { label: "Upcoming", value: summary?.upcoming ?? 0 },
          { label: "Completed", value: summary?.completed ?? 0 },
          { label: "Cancelled", value: summary?.cancelled ?? 0 },
          { label: "No-Show", value: summary?.noShow ?? 0 },
        ].map((kpi) => (
          <Panel key={kpi.label}>
            <PanelContent className="py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{kpi.label}</p>
              <p className="mt-1 text-xl font-semibold text-slate-900">{kpi.value}</p>
            </PanelContent>
          </Panel>
        ))}
      </div>

      {/* Toolbar */}
      <Panel>
        <PanelContent className="flex flex-wrap items-center gap-2 py-3">
          <div className="inline-flex rounded border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("calendar")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${
                viewMode === "calendar" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600"
              }`}
            >
              <CalendarIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Calendar
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${
                viewMode === "list" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600"
              }`}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
              List ({total})
            </button>
          </div>

          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <Input
              className="pl-8"
              placeholder="Search title, location, lead, property..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <Select
            className="w-36"
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            {(["SCHEDULED", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "NO_SHOW"] as const).map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </Select>

          <Select
            className="w-36"
            aria-label="Filter by type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="">All Types</option>
            {(Object.keys(TYPE_LABEL) as AppointmentType[]).map((t) => (
              <option key={t} value={t}>{TYPE_LABEL[t]}</option>
            ))}
          </Select>

          <Select
            className="w-32"
            aria-label="Sort direction"
            value={sortDir}
            onChange={(e) => setSortDir(e.target.value as "asc" | "desc")}
          >
            <option value="asc">Soonest</option>
            <option value="desc">Latest</option>
          </Select>
        </PanelContent>
      </Panel>

      {/* CALENDAR VIEW */}
      {viewMode === "calendar" && (
        <Panel>
          <PanelHeader className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => shiftCursor(-1)} aria-label="Previous period">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => setCursorDate(new Date())}>
                Today
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => shiftCursor(1)} aria-label="Next period">
                <ChevronRight className="h-4 w-4" />
              </Button>
              <span className="ml-1 text-xs font-semibold text-slate-900">{periodTitle}</span>
            </div>
            <div className="inline-flex rounded border border-slate-200 bg-slate-50 p-0.5">
              {(["day", "week", "month"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setCalMode(m)}
                  className={`rounded px-2.5 py-1 text-[11px] font-semibold uppercase ${
                    calMode === m ? "bg-white text-blue-700 shadow-sm" : "text-slate-600"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </PanelHeader>
          <PanelContent>
            {calMode === "month" ? (
              <div className="overflow-x-auto">
                <div className="grid min-w-[640px] grid-cols-7 gap-px bg-slate-200 text-xs">
                  {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                    <div key={d} className="bg-slate-50 px-2 py-1.5 text-[11px] font-semibold text-slate-600">
                      {d}
                    </div>
                  ))}
                  {calendarDays.map((day) => {
                    const key = toDateKey(day);
                    const dayAppts = itemsByDay.get(key) ?? [];
                    const inMonth = day.getMonth() === cursorDate.getMonth();
                    return (
                      <div key={key} className={`min-h-[84px] bg-white p-1.5 ${inMonth ? "" : "opacity-50"}`}>
                        <p className="text-[11px] font-semibold text-slate-700">{day.getDate()}</p>
                        <div className="mt-1 space-y-1">
                          {dayAppts.slice(0, 3).map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => void openDetail(a.id)}
                              className="block w-full truncate rounded bg-blue-50 px-1.5 py-0.5 text-left text-[10px] font-medium text-blue-800 hover:bg-blue-100"
                            >
                              {fmtTime(a.startsAt, a.timezone)} {a.title}
                            </button>
                          ))}
                          {dayAppts.length > 3 && (
                            <p className="text-[10px] text-slate-500">+{dayAppts.length - 3} more</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className={`grid gap-3 ${calMode === "week" ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-7" : "grid-cols-1"}`}>
                {calendarDays.map((day) => {
                  const key = toDateKey(day);
                  const dayAppts = itemsByDay.get(key) ?? [];
                  return (
                    <div key={key} className="rounded border border-slate-200 bg-slate-50/40 p-2.5">
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                        {day.toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" })}
                      </p>
                      {dayAppts.length === 0 ? (
                        <p className="text-[11px] text-slate-400">No appointments</p>
                      ) : (
                        <div className="space-y-2">
                          {dayAppts.map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => void openDetail(a.id)}
                              className="w-full rounded border border-slate-200 bg-white p-2 text-left text-xs shadow-sm transition hover:border-blue-400"
                            >
                              <div className="flex items-start justify-between gap-1">
                                <span className="font-semibold text-slate-900">{a.title}</span>
                              </div>
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                {fmtTime(a.startsAt, a.timezone)} – {fmtTime(a.endsAt, a.timezone)}
                              </p>
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                <Badge variant={STATUS_BADGE[a.status]}>{a.status}</Badge>
                                <Badge variant="neutral">{TYPE_LABEL[a.appointmentType]}</Badge>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </PanelContent>
        </Panel>
      )}

      {/* LIST VIEW */}
      {viewMode === "list" && (
        <Panel>
          <PanelHeader>
            <PanelTitle>All Appointments</PanelTitle>
          </PanelHeader>
          <PanelContent className="overflow-x-auto">
            {items.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                No appointments match your filters. Click &ldquo;New Appointment&rdquo; to schedule one.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Title & Type</th>
                    <th className="py-2 pr-3">Date & Time</th>
                    <th className="py-2 pr-3">CRM / Property</th>
                    <th className="py-2 pr-3">Assigned</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-slate-900">{a.title}</p>
                        <p className="text-[11px] text-slate-500">{TYPE_LABEL[a.appointmentType]}</p>
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap text-slate-700">
                        {fmtDateTime(a.startsAt, a.timezone)}
                      </td>
                      <td className="py-2.5 pr-3 text-[11px] text-slate-600">
                        {a.lead?.fullName ?? a.customer?.fullName ?? "—"}
                        {a.property ? ` · ${a.property.title}` : ""}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700">{a.assignedToUser?.fullName ?? "Unassigned"}</td>
                      <td className="py-2.5 pr-3">
                        <Badge variant={STATUS_BADGE[a.status]}>{a.status}</Badge>
                      </td>
                      <td className="py-2.5 text-right">
                        <Button type="button" size="sm" variant="secondary" onClick={() => void openDetail(a.id)}>
                          View
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PanelContent>
        </Panel>
      )}

      {/* CREATE / EDIT DIALOG */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit / Reschedule Appointment" : "Schedule Appointment"}</DialogTitle>
            <DialogDescription>
              All timestamps are persisted in UTC and rendered in the selected timezone ({form.timezone}).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
            <FormField label="Title" htmlFor="appt-title" required>
              <Input
                id="appt-title"
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Adyar 3BHK Villa Site Visit"
              />
            </FormField>

            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Type" htmlFor="appt-type">
                <Select
                  id="appt-type"
                  disabled={Boolean(editingId)}
                  value={form.appointmentType}
                  onChange={(e) => setForm({ ...form, appointmentType: e.target.value as AppointmentType })}
                >
                  {(Object.keys(TYPE_LABEL) as AppointmentType[]).map((t) => (
                    <option key={t} value={t}>{TYPE_LABEL[t]}</option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Timezone" htmlFor="appt-tz">
                <Select
                  id="appt-tz"
                  value={form.timezone}
                  onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                >
                  <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                  <option value="UTC">UTC</option>
                  <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                  <option value="America/New_York">America/New_York (ET)</option>
                </Select>
              </FormField>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Starts At" htmlFor="appt-start" required>
                <Input
                  id="appt-start"
                  type="datetime-local"
                  required
                  value={form.startsAt}
                  onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
                />
              </FormField>
              <FormField label="Ends At" htmlFor="appt-end" required>
                <Input
                  id="appt-end"
                  type="datetime-local"
                  required
                  value={form.endsAt}
                  onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
                />
              </FormField>
            </div>

            {!editingId && (
              <div className="grid gap-3 sm:grid-cols-3">
                <FormField label="Lead" htmlFor="appt-lead">
                  <Select id="appt-lead" value={form.leadId} onChange={(e) => setForm({ ...form, leadId: e.target.value })}>
                    <option value="">None</option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>{l.fullName}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Customer" htmlFor="appt-cust">
                  <Select id="appt-cust" value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
                    <option value="">None</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.fullName}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Property" htmlFor="appt-prop">
                  <Select id="appt-prop" value={form.propertyId} onChange={(e) => setForm({ ...form, propertyId: e.target.value })}>
                    <option value="">None</option>
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>{p.title}</option>
                    ))}
                  </Select>
                </FormField>
              </div>
            )}

            {canReassign && (
              <FormField label="Assigned Salesperson" htmlFor="appt-rep">
                <Select
                  id="appt-rep"
                  value={form.assignedToUserId}
                  onChange={(e) => setForm({ ...form, assignedToUserId: e.target.value })}
                >
                  {team.map((u) => (
                    <option key={u.id} value={u.id}>{u.fullName} ({u.role})</option>
                  ))}
                </Select>
              </FormField>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Location" htmlFor="appt-loc">
                <Input
                  id="appt-loc"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  placeholder="Site address or office"
                />
              </FormField>
              <FormField label="Meeting URL" htmlFor="appt-url">
                <Input
                  id="appt-url"
                  type="url"
                  value={form.meetingUrl}
                  onChange={(e) => setForm({ ...form, meetingUrl: e.target.value })}
                  placeholder="https://meet.example.com/..."
                />
              </FormField>
            </div>

            <FormField label="Notes / Description" htmlFor="appt-desc">
              <Input
                id="appt-desc"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Visit agenda, parking notes, buyer preferences..."
              />
            </FormField>

            {editingId && (
              <FormField label="Reschedule / Edit Reason" htmlFor="appt-reason">
                <Input
                  id="appt-reason"
                  value={form.reason}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                  placeholder="Optional reason logged in activity history"
                />
              </FormField>
            )}

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" loading={busy}>{editingId ? "Save Changes" : "Create Appointment"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DETAIL DIALOG */}
      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle>{selected.title}</DialogTitle>
                  <Badge variant={STATUS_BADGE[selected.status]}>{selected.status}</Badge>
                </div>
                <DialogDescription>
                  {TYPE_LABEL[selected.appointmentType]} · Reschedules: {selected.rescheduleCount}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-xs">
                <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-3">
                  <p className="flex items-center gap-2 text-slate-800">
                    <Clock className="h-3.5 w-3.5 text-slate-500" />
                    {fmtDateTime(selected.startsAt, selected.timezone)} – {fmtTime(selected.endsAt, selected.timezone)} ({selected.timezone})
                  </p>
                  <p className="flex items-center gap-2 text-slate-700">
                    <User className="h-3.5 w-3.5 text-slate-500" />
                    Assigned: {selected.assignedToUser?.fullName ?? "Unassigned"}
                  </p>
                  {selected.location && (
                    <p className="flex items-center gap-2 text-slate-700">
                      <MapPin className="h-3.5 w-3.5 text-slate-500" />
                      {selected.location}
                    </p>
                  )}
                  {selected.meetingUrl && (
                    <p className="flex items-center gap-2 text-blue-700">
                      <Video className="h-3.5 w-3.5" />
                      <a href={selected.meetingUrl} target="_blank" rel="noreferrer" className="underline">
                        {selected.meetingUrl}
                      </a>
                    </p>
                  )}
                  {selected.property && (
                    <p className="flex items-center gap-2 text-slate-700">
                      <Building2 className="h-3.5 w-3.5 text-slate-500" />
                      {selected.property.title} ({selected.property.location})
                    </p>
                  )}
                </div>

                {/* Linked CRM Records */}
                <div className="flex flex-wrap gap-2">
                  {selected.lead && (
                    <Link
                      href={isSuperAdmin ? `/console/crm/leads/${selected.lead.id}?companyId=${companyId}` : `/console/crm/leads/${selected.lead.id}`}
                      className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:underline"
                    >
                      Open Lead: {selected.lead.fullName}
                    </Link>
                  )}
                  {selected.customer && (
                    <Link
                      href={isSuperAdmin ? `/console/crm/customers/${selected.customer.id}?companyId=${companyId}` : `/console/crm/customers/${selected.customer.id}`}
                      className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:underline"
                    >
                      Open Customer: {selected.customer.fullName}
                    </Link>
                  )}
                </div>

                {selected.description && <p className="text-slate-700">{selected.description}</p>}
                {selected.cancelReason && (
                  <p className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-rose-800">
                    Cancel reason: {selected.cancelReason}
                  </p>
                )}

                {/* Status Transitions */}
                {NEXT_ACTIONS[selected.status].length > 0 && (
                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <Input
                      placeholder="Optional cancellation reason..."
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="secondary" onClick={() => openEdit(selected)}>
                        Edit / Reschedule
                      </Button>
                      {NEXT_ACTIONS[selected.status].map((act) => (
                        <Button
                          key={act.status}
                          type="button"
                          size="sm"
                          variant={act.variant}
                          loading={busy}
                          onClick={() => void handleStatusTransition(selected.id, act.status)}
                        >
                          {act.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Status History */}
                {selected.statusHistory && selected.statusHistory.length > 0 && (
                  <div className="border-t border-slate-100 pt-3">
                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Status History</p>
                    <div className="space-y-1">
                      {selected.statusHistory.map((h) => (
                        <p key={h.id} className="text-[11px] text-slate-600">
                          {h.fromStatus ? `${h.fromStatus} → ` : ""}{h.toStatus}
                          {h.reason ? ` (${h.reason})` : ""} · {fmtDateTime(h.createdAt, selected.timezone)}
                        </p>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
