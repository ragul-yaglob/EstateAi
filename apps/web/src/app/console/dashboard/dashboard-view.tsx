"use client";

import * as React from "react";
import {
  Activity,
  Building2,
  CalendarClock,
  CheckCircle2,
  Home,
  Mail,
  MessageSquare,
  PhoneCall,
  RefreshCw,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import {
  Panel,
  PanelContent,
  PanelDescription,
  PanelHeader,
  PanelTitle,
} from "@/components/ui/card";
import {
  DataTableContainer,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";
import { StatTile } from "@/components/patterns/stat-tile";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { DateRangeFilter } from "@/components/patterns/date-range-filter";
import { TimeSeriesChart } from "@/components/charts/time-series-chart";
import { HorizontalBarList } from "@/components/charts/horizontal-bar-list";
import { formatTimestamp } from "@/lib/utils";
import type { DashboardPayload } from "@/server/services/dashboard.service";
import type { DatePreset } from "@/server/validation/dashboard";

interface DashboardViewProps {
  initialData: DashboardPayload;
  isSuperAdmin: boolean;
  tenantOptions: Array<{ id: string; name: string; slug: string }>;
}

function integrationBadgeVariant(status: string): "success" | "warning" | "neutral" | "danger" {
  if (status === "CONNECTED") return "success";
  if (status === "ERROR") return "danger";
  if (status === "DISCONNECTED") return "warning";
  return "neutral";
}

function formatDuration(totalSeconds: number): string {
  if (totalSeconds <= 0) return "0s";
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

export function DashboardView({
  initialData,
  isSuperAdmin,
  tenantOptions,
}: DashboardViewProps) {
  const [data, setData] = React.useState<DashboardPayload>(initialData);
  const [preset, setPreset] = React.useState<DatePreset>("30d");
  const [fromDate, setFromDate] = React.useState(
    initialData.scope.range.start.slice(0, 10)
  );
  const [toDate, setToDate] = React.useState(initialData.scope.range.end.slice(0, 10));
  const [selectedCompanyId, setSelectedCompanyId] = React.useState(
    initialData.scope.companyId
  );
  const [activityPage, setActivityPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadDashboard = React.useCallback(
    async (params: {
      nextPreset: DatePreset;
      nextFrom?: string;
      nextTo?: string;
      nextCompanyId?: string;
      nextActivityPage?: number;
    }) => {
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams({
          preset: params.nextPreset,
          activityPage: String(params.nextActivityPage ?? 1),
          activityPageSize: "10",
        });

        if (params.nextPreset === "custom" && params.nextFrom && params.nextTo) {
          sp.set("from", params.nextFrom);
          sp.set("to", params.nextTo);
        }
        if (isSuperAdmin && params.nextCompanyId) {
          sp.set("companyId", params.nextCompanyId);
        }

        const res = await fetch(`/api/v1/dashboard?${sp.toString()}`, {
          cache: "no-store",
        });
        const payload = await res.json();
        if (!res.ok || !payload.ok) {
          setError(payload?.error?.message ?? "Unable to load dashboard metrics.");
          return;
        }
        setData(payload.data);
        setActivityPage(payload.data.recentActivity.page);
      } catch {
        setError("Network error while fetching dashboard analytics.");
      } finally {
        setLoading(false);
      }
    },
    [isSuperAdmin]
  );

  function handlePresetSelect(nextPreset: DatePreset) {
    setPreset(nextPreset);
    if (nextPreset !== "custom") {
      void loadDashboard({
        nextPreset,
        nextCompanyId: selectedCompanyId,
        nextActivityPage: 1,
      });
    }
  }

  function handleCustomRangeApply(nextFrom: string, nextTo: string) {
    setFromDate(nextFrom);
    setToDate(nextTo);
    void loadDashboard({
      nextPreset: "custom",
      nextFrom,
      nextTo,
      nextCompanyId: selectedCompanyId,
      nextActivityPage: 1,
    });
  }

  function handleCompanySwitch(nextCompanyId: string) {
    setSelectedCompanyId(nextCompanyId);
    void loadDashboard({
      nextPreset: preset,
      nextFrom: fromDate,
      nextTo: toDate,
      nextCompanyId,
      nextActivityPage: 1,
    });
  }

  const activityTotalPages = Math.max(
    1,
    Math.ceil(data.recentActivity.total / data.recentActivity.pageSize)
  );

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="Overview / Executive Telemetry"
        title="Executive Dashboard"
        description={`Real-time tenant-scoped metrics (${data.scope.range.label}).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={data.scope.roleScope === "OWN_METRICS" ? "warning" : "info"}>
              {data.scope.roleScope === "OWN_METRICS"
                ? "Own Assigned Metrics"
                : "Company-Wide Metrics"}
            </Badge>
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Select tenant company"
                className="h-8 w-52 text-xs"
                value={selectedCompanyId}
                onChange={(e) => handleCompanySwitch(e.target.value)}
              >
                {tenantOptions.map((tenant) => (
                  <option key={tenant.id} value={tenant.id}>
                    {tenant.name} ({tenant.slug})
                  </option>
                ))}
              </Select>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={loading}
              onClick={() =>
                loadDashboard({
                  nextPreset: preset,
                  nextFrom: fromDate,
                  nextTo: toDate,
                  nextCompanyId: selectedCompanyId,
                  nextActivityPage: activityPage,
                })
              }
            >
              {!loading && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              Refresh
            </Button>
          </div>
        }
      />

      <DateRangeFilter
        preset={preset}
        from={fromDate}
        to={toDate}
        loading={loading}
        onSelectPreset={handlePresetSelect}
        onApplyCustomRange={handleCustomRangeApply}
      />

      {error && (
        <ErrorBanner
          title="Dashboard Query Error"
          message={error}
          onRetry={() =>
            loadDashboard({
              nextPreset: preset,
              nextFrom: fromDate,
              nextTo: toDate,
              nextCompanyId: selectedCompanyId,
              nextActivityPage: activityPage,
            })
          }
        />
      )}

      <div className={loading ? "space-y-6 opacity-70 transition-opacity" : "space-y-6"}>
        {/* A. Executive Overview */}
        <section aria-labelledby="exec-overview-heading">
          <h2
            id="exec-overview-heading"
            className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500"
          >
            Executive Overview
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Total Leads"
              value={String(data.executive.totalLeads)}
              subtext="Created in selected period"
              icon={Users}
            />
            <StatTile
              label="New Leads"
              value={String(data.executive.newLeads)}
              subtext="Awaiting initial qualification"
              icon={UserPlus}
            />
            <StatTile
              label="Qualified Leads"
              value={String(data.executive.qualifiedLeads)}
              subtext={`Qualification rate: ${data.leadAnalytics.qualificationStats.qualificationRate}%`}
              icon={UserCheck}
            />
            <StatTile
              label="Converted Leads"
              value={String(data.executive.convertedLeads)}
              subtext="Closed / converted in period"
              icon={CheckCircle2}
            />
            <StatTile
              label="Lost Leads"
              value={String(data.executive.lostLeads)}
              subtext="Marked lost in period"
              icon={UserX}
            />
            <StatTile
              label="Conversion Rate"
              value={`${data.executive.conversionRate}%`}
              subtext="Converted / total leads"
              icon={TrendingUp}
            />
            <StatTile
              label="Total Customers"
              value={String(data.executive.totalCustomers)}
              subtext="Active customer records"
              icon={Building2}
            />
            <StatTile
              label="Active Properties"
              value={String(data.executive.activeProperties)}
              subtext="Non-inactive inventory"
              icon={Home}
            />
          </div>
        </section>

        {/* B. Lead Analytics */}
        <section aria-labelledby="lead-analytics-heading" className="space-y-4">
          <h2
            id="lead-analytics-heading"
            className="text-xs font-semibold uppercase tracking-wider text-slate-500"
          >
            Lead Analytics
          </h2>
          <div className="grid gap-6 lg:grid-cols-3">
            <Panel className="min-w-0 lg:col-span-2">
              <PanelHeader className="flex-wrap">
                <div className="min-w-0">
                  <PanelTitle>Lead Acquisition & Conversion Trends</PanelTitle>
                  <PanelDescription>
                    Daily lead intake versus conversions across {data.scope.range.label}.
                  </PanelDescription>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs">
                  <Badge variant="neutral" className="whitespace-nowrap font-mono">
                    Qualified: {data.leadAnalytics.qualificationStats.qualifiedCount}
                  </Badge>
                  <Badge variant="info" className="whitespace-nowrap font-mono">
                    Site Visits: {data.leadAnalytics.qualificationStats.siteVisitCount}
                  </Badge>
                </div>
              </PanelHeader>
              <PanelContent>
                <TimeSeriesChart
                  data={data.leadAnalytics.acquisitionTrends.map((pt) => ({
                    date: pt.date,
                    primary: pt.acquired,
                    secondary: pt.converted,
                  }))}
                  primaryLabel="Acquired"
                  secondaryLabel="Converted"
                  emptyMessage="No leads acquired or converted in this period."
                />
              </PanelContent>
            </Panel>

            <div className="min-w-0 space-y-6">
              <Panel className="min-w-0">
                <PanelHeader>
                  <div>
                    <PanelTitle>Lead Status Distribution</PanelTitle>
                    <PanelDescription>Pipeline breakdown by stage.</PanelDescription>
                  </div>
                </PanelHeader>
                <PanelContent>
                  <HorizontalBarList
                    rows={data.leadAnalytics.statusDistribution.map((s) => ({
                      label: s.status,
                      count: s.count,
                    }))}
                    emptyMessage="No lead status records in selected period."
                  />
                </PanelContent>
              </Panel>

              <Panel>
                <PanelHeader>
                  <div>
                    <PanelTitle>Lead Source Breakdown</PanelTitle>
                    <PanelDescription>Acquisition channels.</PanelDescription>
                  </div>
                </PanelHeader>
                <PanelContent>
                  <HorizontalBarList
                    rows={data.leadAnalytics.sourceBreakdown.map((s) => ({
                      label: s.source,
                      count: s.count,
                    }))}
                    barColorClass="bg-slate-700"
                    emptyMessage="No lead sources recorded in selected period."
                  />
                </PanelContent>
              </Panel>
            </div>
          </div>
        </section>

        {/* C. Three Automation Summaries */}
        <section aria-labelledby="automation-summaries-heading">
          <h2
            id="automation-summaries-heading"
            className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500"
          >
            Automation Channel Summaries
          </h2>
          <div className="grid gap-6 lg:grid-cols-3">
            {/* WhatsApp */}
            <Panel>
              <PanelHeader>
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <div>
                    <PanelTitle>WhatsApp Automation</PanelTitle>
                    <PanelDescription>
                      {data.automations.whatsapp.provider ?? "Stage 4 integration"}
                    </PanelDescription>
                  </div>
                </div>
                <Badge
                  variant={integrationBadgeVariant(data.automations.whatsapp.integrationStatus)}
                >
                  {data.automations.whatsapp.integrationStatus}
                </Badge>
              </PanelHeader>
              <PanelContent>
                {data.automations.whatsapp.integrationStatus === "NOT_CONFIGURED" &&
                  data.automations.whatsapp.messagesSent === 0 && (
                    <p className="mb-3 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                      WhatsApp Business Platform is not yet connected (scheduled for Stage 4).
                    </p>
                  )}
                <dl className="divide-y divide-slate-200 text-xs">
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Messages Sent</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.whatsapp.messagesSent}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Messages Delivered</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.whatsapp.messagesDelivered}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Messages Failed</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.whatsapp.messagesFailed}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Customer Replies</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.whatsapp.customerReplies}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Active Conversations</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.whatsapp.activeConversations}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">AI-Handled Conversations</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.whatsapp.aiHandledConversations}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Human Handovers</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.whatsapp.humanHandovers}
                    </dd>
                  </div>
                </dl>
              </PanelContent>
            </Panel>

            {/* Email */}
            <Panel>
              <PanelHeader>
                <div className="flex items-center gap-2">
                  <Mail className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <div>
                    <PanelTitle>Email Automation</PanelTitle>
                    <PanelDescription>
                      {data.automations.email.provider ?? "Stage 5 integration"}
                    </PanelDescription>
                  </div>
                </div>
                <Badge
                  variant={integrationBadgeVariant(data.automations.email.integrationStatus)}
                >
                  {data.automations.email.integrationStatus}
                </Badge>
              </PanelHeader>
              <PanelContent>
                {!data.automations.email.providerTelemetryAvailable && (
                  <p className="mb-3 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                    Open and click rate telemetry is disabled or unavailable from the current email provider configuration.
                  </p>
                )}
                <dl className="divide-y divide-slate-200 text-xs">
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Emails Sent</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.email.emailsSent}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Emails Delivered</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.email.emailsDelivered}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Failed / Bounced</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.email.emailsFailed} / {data.automations.email.emailsBounced}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Replies / Active Threads</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.email.repliesReceived} / {data.automations.email.activeConversations}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Opens / Open Rate</dt>
                    <dd className="font-mono text-slate-700 tabular-nums">
                      {data.automations.email.opens !== null
                        ? `${data.automations.email.opens} (${data.automations.email.openRate ?? 0}%)`
                        : "Unavailable"}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Clicks / Click Rate</dt>
                    <dd className="font-mono text-slate-700 tabular-nums">
                      {data.automations.email.clicks !== null
                        ? `${data.automations.email.clicks} (${data.automations.email.clickRate ?? 0}%)`
                        : "Unavailable"}
                    </dd>
                  </div>
                </dl>
              </PanelContent>
            </Panel>

            {/* AI Voice */}
            <Panel>
              <PanelHeader>
                <div className="flex items-center gap-2">
                  <PhoneCall className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <div>
                    <PanelTitle>AI Voice Automation</PanelTitle>
                    <PanelDescription>
                      {data.automations.voice.provider ?? "Stage 6 SIP / Thunaivi"}
                    </PanelDescription>
                  </div>
                </div>
                <Badge
                  variant={integrationBadgeVariant(data.automations.voice.integrationStatus)}
                >
                  {data.automations.voice.integrationStatus}
                </Badge>
              </PanelHeader>
              <PanelContent>
                {data.automations.voice.integrationStatus === "NOT_CONFIGURED" &&
                  data.automations.voice.callsInitiated === 0 && (
                    <p className="mb-3 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                      SIP / AI Voice gateway is not yet connected (scheduled for Stage 6).
                    </p>
                  )}
                <dl className="divide-y divide-slate-200 text-xs">
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Calls Initiated</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.voice.callsInitiated}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Answered / Missed / Failed</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.voice.callsAnswered} /{" "}
                      {data.automations.voice.callsMissed ?? 0} /{" "}
                      {data.automations.voice.callsFailed}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Inbound / Outbound</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.voice.inboundCalls ?? 0} /{" "}
                      {data.automations.voice.outboundCalls ?? 0}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Call Duration (Total / Avg)</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatDuration(data.automations.voice.totalDurationSeconds)} /{" "}
                      {formatDuration(data.automations.voice.avgDurationSeconds)}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Qualified Leads from Calls</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.automations.voice.qualifiedFromCalls}
                    </dd>
                  </div>
                </dl>
              </PanelContent>
            </Panel>
          </div>
        </section>

        {/* D. Sales Performance & F. Follow-up Overview */}
        <div className="grid gap-6 lg:grid-cols-2">
          <section aria-labelledby="sales-perf-heading" className="min-w-0">
            <Panel className="min-w-0">
              <PanelHeader>
                <div>
                  <PanelTitle id="sales-perf-heading">Sales Representative Performance</PanelTitle>
                  <PanelDescription>
                    Assigned pipeline and conversion yield in {data.scope.range.label}.
                  </PanelDescription>
                </div>
              </PanelHeader>
              <PanelContent className="p-0">
                {data.salesPerformance.length === 0 ? (
                  <div className="p-5">
                    <EmptyState
                      icon={Users}
                      title="No sales representatives found"
                      description="Add sales representatives in Team & RBAC to track assigned lead conversion."
                    />
                  </div>
                ) : (
                  <DataTableContainer className="rounded-none border-0">
                    <Table>
                      <TableHead>
                        <TableRow>
                          <TableHeaderCell>Representative</TableHeaderCell>
                          <TableHeaderCell className="text-right">Assigned</TableHeaderCell>
                          <TableHeaderCell className="text-right">Qualified</TableHeaderCell>
                          <TableHeaderCell className="text-right">Converted</TableHeaderCell>
                          <TableHeaderCell className="text-right">Rate</TableHeaderCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.salesPerformance.map((rep) => (
                          <TableRow key={rep.userId}>
                            <TableCell>
                              <div className="font-medium text-slate-900">{rep.fullName}</div>
                              <div className="text-[11px] text-slate-500">{rep.role}</div>
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {rep.leadsAssigned}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {rep.qualifiedLeads}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {rep.convertedLeads}
                            </TableCell>
                            <TableCell className="text-right font-mono font-semibold text-slate-900 tabular-nums">
                              {rep.conversionRate}%
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </DataTableContainer>
                )}
              </PanelContent>
            </Panel>
          </section>

          <section aria-labelledby="followups-heading" className="min-w-0">
            <Panel className="min-w-0">
              <PanelHeader>
                <div>
                  <PanelTitle id="followups-heading">Follow-up Overview</PanelTitle>
                  <PanelDescription>
                    Scheduled tasks and overdue follow-up queue.
                  </PanelDescription>
                </div>
              </PanelHeader>
              <PanelContent className="space-y-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                    <span className="block text-[11px] font-medium text-slate-500">
                      Due Today
                    </span>
                    <span className="mt-1 block font-mono text-base font-semibold text-slate-900 tabular-nums">
                      {data.followUps.dueToday}
                    </span>
                  </div>
                  <div className="rounded border border-red-200 bg-red-50/70 p-2.5">
                    <span className="block text-[11px] font-medium text-red-700">Overdue</span>
                    <span className="mt-1 block font-mono text-base font-semibold text-red-800 tabular-nums">
                      {data.followUps.overdue}
                    </span>
                  </div>
                  <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                    <span className="block text-[11px] font-medium text-slate-500">Upcoming</span>
                    <span className="mt-1 block font-mono text-base font-semibold text-slate-900 tabular-nums">
                      {data.followUps.upcoming}
                    </span>
                  </div>
                  <div className="rounded border border-emerald-200 bg-emerald-50/60 p-2.5">
                    <span className="block text-[11px] font-medium text-emerald-800">
                      Completed
                    </span>
                    <span className="mt-1 block font-mono text-base font-semibold text-emerald-900 tabular-nums">
                      {data.followUps.completed}
                    </span>
                  </div>
                </div>

                {data.followUps.items.length === 0 ? (
                  <EmptyState
                    icon={CalendarClock}
                    title="No pending follow-ups"
                    description="Follow-up tasks scheduled via CRM or automation workflows will appear here."
                  />
                ) : (
                  <DataTableContainer>
                    <Table>
                      <TableHead>
                        <TableRow>
                          <TableHeaderCell>Task</TableHeaderCell>
                          <TableHeaderCell>Lead</TableHeaderCell>
                          <TableHeaderCell>Due</TableHeaderCell>
                          <TableHeaderCell>State</TableHeaderCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.followUps.items.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell className="font-medium text-slate-900">
                              {item.title}
                            </TableCell>
                            <TableCell>{item.leadName}</TableCell>
                            <TableCell className="whitespace-nowrap font-mono text-[11px]">
                              {formatTimestamp(item.dueAt)}
                            </TableCell>
                            <TableCell>
                              <Badge variant={item.isOverdue ? "danger" : "info"}>
                                {item.isOverdue ? "OVERDUE" : "PENDING"}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </DataTableContainer>
                )}
              </PanelContent>
            </Panel>
          </section>
        </div>

        {/* G. Property Overview */}
        <section aria-labelledby="property-overview-heading">
          <h2
            id="property-overview-heading"
            className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500"
          >
            Property Inventory & Interest
          </h2>
          <div className="grid gap-6 lg:grid-cols-3">
            <Panel className="min-w-0">
              <PanelHeader>
                <div>
                  <PanelTitle>Inventory & Enquiry Summary</PanelTitle>
                  <PanelDescription>Current company property status.</PanelDescription>
                </div>
              </PanelHeader>
              <PanelContent>
                <dl className="divide-y divide-slate-200 text-xs">
                  <div className="flex justify-between py-2.5">
                    <dt className="text-slate-600">Active Properties</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.propertyOverview.activeProperties}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <dt className="text-slate-600">Available Properties</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.propertyOverview.availableProperties}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <dt className="text-slate-600">Sold Properties</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.propertyOverview.soldProperties}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <dt className="text-slate-600">Properties Receiving Enquiries</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {data.propertyOverview.propertiesReceivingEnquiries}
                    </dd>
                  </div>
                </dl>
              </PanelContent>
            </Panel>

            <Panel className="min-w-0 lg:col-span-2">
              <PanelHeader>
                <div>
                  <PanelTitle>Property Interest Trends</PanelTitle>
                  <PanelDescription>
                    Daily property-linked enquiries in {data.scope.range.label}.
                  </PanelDescription>
                </div>
              </PanelHeader>
              <PanelContent>
                <TimeSeriesChart
                  data={data.propertyOverview.interestTrends.map((pt) => ({
                    date: pt.date,
                    primary: pt.enquiries,
                  }))}
                  primaryLabel="Property Enquiries"
                  primaryColor="#0369a1"
                  emptyMessage="No property-linked enquiries recorded in this period."
                />
              </PanelContent>
            </Panel>
          </div>

          {data.propertyOverview.topProperties.length > 0 && (
            <div className="mt-4">
              <DataTableContainer>
                <Table>
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Property</TableHeaderCell>
                      <TableHeaderCell>Location</TableHeaderCell>
                      <TableHeaderCell>Type</TableHeaderCell>
                      <TableHeaderCell>Status</TableHeaderCell>
                      <TableHeaderCell className="text-right">Enquiries</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.propertyOverview.topProperties.map((prop) => (
                      <TableRow key={prop.id}>
                        <TableCell className="font-medium text-slate-900">
                          {prop.title}
                        </TableCell>
                        <TableCell>{prop.location}</TableCell>
                        <TableCell>
                          <Badge variant="neutral">{prop.propertyType}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              prop.status === "AVAILABLE"
                                ? "success"
                                : prop.status === "SOLD"
                                  ? "info"
                                  : "warning"
                            }
                          >
                            {prop.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono font-semibold tabular-nums">
                          {prop.enquiryCount}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </DataTableContainer>
            </div>
          )}
        </section>

        {/* E. Appointments & Automation Overview */}
        {data.operationsSummary && (
          <section aria-labelledby="operations-overview-heading">
            <div className="mb-3 flex items-baseline justify-between">
              <h2
                id="operations-overview-heading"
                className="text-xs font-semibold uppercase tracking-wider text-slate-600"
              >
                Appointments &amp; Automation Summary
              </h2>
              <span className="text-[11px] text-slate-500">
                {data.scope.roleScope === "OWN_METRICS" ? "Assigned appointments" : "Tenant-wide"}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Panel className="min-w-0">
                <PanelHeader>
                  <PanelTitle>Appointments &amp; Site Visits</PanelTitle>
                </PanelHeader>
                <PanelContent className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
                  <div>
                    <div className="text-slate-500">Scheduled</div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                      {data.operationsSummary.appointments.scheduled}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Confirmed</div>
                    <div className="mt-1 font-mono text-lg font-semibold text-blue-700">
                      {data.operationsSummary.appointments.confirmed}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Completed</div>
                    <div className="mt-1 font-mono text-lg font-semibold text-emerald-700">
                      {data.operationsSummary.appointments.completed}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Cancel / No-Show</div>
                    <div className="mt-1 font-mono text-lg font-semibold text-amber-700">
                      {data.operationsSummary.appointments.cancelledOrNoShow}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Upcoming Visits</div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                      {data.operationsSummary.appointments.upcomingSiteVisits}
                    </div>
                  </div>
                </PanelContent>
              </Panel>

              {data.operationsSummary.automation && (
                <Panel className="min-w-0">
                  <PanelHeader>
                    <PanelTitle>Workflows &amp; Campaigns</PanelTitle>
                  </PanelHeader>
                  <PanelContent className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                    <div>
                      <div className="text-slate-500">Active Workflows</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                        {data.operationsSummary.automation.activeWorkflows}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Pending Approvals</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-amber-700">
                        {data.operationsSummary.automation.pendingApprovals}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Total Campaigns</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                        {data.operationsSummary.automation.totalCampaigns}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Completed Campaigns</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-emerald-700">
                        {data.operationsSummary.automation.completedCampaigns}
                      </div>
                    </div>
                  </PanelContent>
                </Panel>
              )}
            </div>
          </section>
        )}

        {/* F. Recent Activity */}
        <section aria-labelledby="recent-activity-heading">
          <Panel>
            <PanelHeader>
              <div>
                <PanelTitle id="recent-activity-heading">Recent Activity</PanelTitle>
                <PanelDescription>
                  Chronological stream of new leads, customer replies, and automation events.
                </PanelDescription>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {data.recentActivity.total} events
              </span>
            </PanelHeader>
            <PanelContent>
              {data.recentActivity.items.length === 0 ? (
                <EmptyState
                  icon={Activity}
                  title="No recent activity in selected period"
                  description="New leads, inbound WhatsApp/email replies, site visits, and workflow events will appear here."
                />
              ) : (
                <>
                  <DataTableContainer>
                    <Table>
                      <TableHead>
                        <TableRow>
                          <TableHeaderCell>Timestamp</TableHeaderCell>
                          <TableHeaderCell>Category</TableHeaderCell>
                          <TableHeaderCell>Event</TableHeaderCell>
                          <TableHeaderCell>Status</TableHeaderCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {data.recentActivity.items.map((item) => (
                          <TableRow key={`${item.type}-${item.id}`}>
                            <TableCell className="whitespace-nowrap font-mono text-[11px] text-slate-500">
                              {formatTimestamp(item.timestamp)}
                            </TableCell>
                            <TableCell>
                              <Badge variant="neutral" className="font-mono">
                                {item.type}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <div className="font-medium text-slate-900">{item.title}</div>
                              <div className="text-[11px] text-slate-500">{item.subtitle}</div>
                            </TableCell>
                            <TableCell>
                              <Badge variant="info">{item.status}</Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </DataTableContainer>

                  <div className="mt-4 flex items-center justify-between text-xs text-slate-600">
                    <span className="tabular-nums">
                      Page {activityPage} of {activityTotalPages}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={activityPage <= 1 || loading}
                        onClick={() =>
                          loadDashboard({
                            nextPreset: preset,
                            nextFrom: fromDate,
                            nextTo: toDate,
                            nextCompanyId: selectedCompanyId,
                            nextActivityPage: activityPage - 1,
                          })
                        }
                      >
                        Previous
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={activityPage >= activityTotalPages || loading}
                        onClick={() =>
                          loadDashboard({
                            nextPreset: preset,
                            nextFrom: fromDate,
                            nextTo: toDate,
                            nextCompanyId: selectedCompanyId,
                            nextActivityPage: activityPage + 1,
                          })
                        }
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </PanelContent>
          </Panel>
        </section>
      </div>
    </div>
  );
}
