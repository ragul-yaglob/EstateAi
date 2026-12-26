"use client";

import * as React from "react";
import Link from "next/link";
import { BarChart3, Download, TrendingUp } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ErrorBanner } from "@/components/patterns/error-banner";

type CommunicationChannel = "WHATSAPP" | "EMAIL" | "VOICE";

interface CampaignRow {
  id: string;
  name: string;
  channel: CommunicationChannel;
  status: string;
  recipients: number;
  reached: number;
  delivered: number;
  opened: number;
  clicked: number;
  responded: number;
  conversions: number;
  conversionRate: number;
  engagementRate: number;
  appointments: number;
  completedSiteVisits: number;
  cost: number | null;
  revenue: number | null;
  roi: number | null;
  costAndRoiAvailable: boolean;
}

interface AnalyticsReport {
  mode: "SIMULATED";
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalMatching: number;
    totalPages: number;
    truncated: boolean;
  };
  totals: {
    campaigns: number;
    active: number;
    scheduled: number;
    completed: number;
    paused: number;
    failed: number;
    recipients: number;
    reached: number;
    delivered: number;
    opened: number;
    clicked: number;
    responded: number;
    conversions: number;
    appointments: number;
    completedSiteVisits: number;
    suppressed: number;
    failedExecutions: number;
    engagementRate: number;
    conversionRate: number;
  };
  channelPerformance: Array<{
    channel: CommunicationChannel;
    campaigns: number;
    recipients: number;
    reached: number;
    delivered: number;
    opened: number;
    clicked: number;
    responded: number;
    suppressed: number;
    engagementRate: number;
  }>;
  trend: Array<{ date: string; campaigns: number; reached: number; opened: number; clicked: number; responded: number }>;
  campaigns: CampaignRow[];
  comparisons: CampaignRow[];
  audienceSegments: Array<{
    campaignId: string;
    campaignName: string;
    channel: CommunicationChannel;
    segmentName: string;
    recipients: number;
    reached: number;
    opened: number;
    clicked: number;
    responded: number;
    conversions: number;
    conversionRate: number;
  }>;
  reliability: Record<string, string>;
}

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

export function CampaignAnalyticsWorkspace({
  companyId,
  isSuperAdmin,
}: {
  companyId: string;
  isSuperAdmin: boolean;
}) {
  const [report, setReport] = React.useState<AnalyticsReport | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [channel, setChannel] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [comparisonIds, setComparisonIds] = React.useState<string[]>([]);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (isSuperAdmin && companyId) params.set("companyId", companyId);
      if (from) params.set("from", new Date(from).toISOString());
      if (to) params.set("to", new Date(`${to}T23:59:59`).toISOString());
      if (channel) params.set("channel", channel);
      if (status) params.set("status", status);
      params.set("page", String(page));
      params.set("limit", "25");
      if (comparisonIds.length) params.set("compareIds", comparisonIds.join(","));
      const res = await fetch(`/api/v1/campaigns/analytics?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "Failed to load campaign analytics.");
      setReport(data.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load campaign analytics.");
    } finally {
      setLoading(false);
    }
  }, [channel, companyId, comparisonIds, from, isSuperAdmin, page, status, to]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const exportUrl = React.useMemo(() => {
    const params = new URLSearchParams();
    if (isSuperAdmin && companyId) params.set("companyId", companyId);
    if (from) params.set("from", new Date(from).toISOString());
    if (to) params.set("to", new Date(`${to}T23:59:59`).toISOString());
    if (channel) params.set("channel", channel);
    if (status) params.set("status", status);
    return `/api/v1/campaigns/analytics/export?${params.toString()}`;
  }, [channel, companyId, from, isSuperAdmin, status, to]);

  const toggleComparison = (campaignId: string) => {
    setComparisonIds((current) =>
      current.includes(campaignId)
        ? current.filter((id) => id !== campaignId)
        : current.length < 10
          ? [...current, campaignId]
          : current
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="Automation & Channels"
        title="Campaign Analytics"
        description="Tenant-scoped campaign performance · Communications remain SIMULATED"
        actions={
          <Button asChild variant="secondary" size="sm">
            <a href={exportUrl}>
              <Download className="mr-1.5 h-4 w-4" />
              Export CSV
            </a>
          </Button>
        }
      />

      {error && <ErrorBanner title="Analytics Error" message={error} />}

      <Panel>
        <PanelContent className="grid gap-3 pt-4 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-xs text-slate-600">
            From
            <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="text-xs text-slate-600">
            To
            <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <label className="text-xs text-slate-600">
            Channel
            <Select value={channel} onChange={(event) => setChannel(event.target.value)}>
              <option value="">All Channels</option>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="EMAIL">Email</option>
              <option value="VOICE">Voice</option>
            </Select>
          </label>
          <label className="text-xs text-slate-600">
            Status
            <Select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">All Statuses</option>
              <option value="SCHEDULED">Scheduled</option>
              <option value="RUNNING">Running</option>
              <option value="PAUSED">Paused</option>
              <option value="COMPLETED">Completed</option>
              <option value="FAILED">Failed</option>
            </Select>
          </label>
          <Button type="button" className="self-end" onClick={() => void load()}>
            Apply Filters
          </Button>
        </PanelContent>
      </Panel>

      {loading ? (
        <p className="py-10 text-center text-sm text-slate-500">Loading analytics...</p>
      ) : report ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            {[
              ["Campaigns", report.totals.campaigns],
              ["Active / Scheduled", `${report.totals.active} / ${report.totals.scheduled}`],
              ["Completed / Failed", `${report.totals.completed} / ${report.totals.failed}`],
              ["Recipients", report.totals.recipients],
              ["SIMULATED Reached", report.totals.reached],
              ["SIMULATED Delivered", report.totals.delivered],
            ].map(([label, value]) => (
              <Panel key={String(label)}>
                <PanelContent className="pt-4">
                  <p className="text-xs text-slate-500">{label}</p>
                  <p className="mt-1 text-xl font-semibold text-slate-900">{value}</p>
                </PanelContent>
              </Panel>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel>
              <PanelHeader>
                <PanelTitle className="flex items-center gap-2 text-base">
                  <BarChart3 className="h-4 w-4" />
                  Channel Performance
                </PanelTitle>
              </PanelHeader>
              <PanelContent>
                <div className="space-y-3">
                  {report.channelPerformance.map((channelRow) => (
                    <div key={channelRow.channel} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-slate-800">{channelRow.channel}</span>
                        <span className="text-slate-500">
                          {channelRow.reached} reached · {channelRow.opened} opened · {channelRow.clicked} clicked · {channelRow.responded} responded
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded bg-slate-100">
                        <div
                          className="h-full bg-blue-500"
                          style={{ width: `${Math.max(0, Math.min(100, channelRow.engagementRate * 100))}%` }}
                        />
                      </div>
                      <p className="text-xs text-slate-500">Engagement rate: {percent(channelRow.engagementRate)}</p>
                    </div>
                  ))}
                </div>
              </PanelContent>
            </Panel>

            <Panel>
              <PanelHeader>
                <PanelTitle className="flex items-center gap-2 text-base">
                  <TrendingUp className="h-4 w-4" />
                  Trend & Reliability
                </PanelTitle>
              </PanelHeader>
              <PanelContent>
                <div className="space-y-2">
                  {report.trend.length ? report.trend.slice(-14).map((day) => (
                    <div key={day.date} className="flex items-center justify-between rounded border border-slate-200 px-3 py-2 text-xs">
                      <span className="text-slate-600">{day.date}</span>
                      <span>{day.campaigns} campaigns · {day.reached} reached · {day.opened} opened</span>
                    </div>
                  )) : <p className="text-xs text-slate-500">No campaign trend data in this range.</p>}
                </div>
                <div className="mt-3 rounded bg-slate-50 p-3 text-xs text-slate-600">
                  {Object.values(report.reliability).join(" ")}
                </div>
              </PanelContent>
            </Panel>
          </div>

          <Panel>
            <PanelHeader>
              <PanelTitle>Campaign Comparison</PanelTitle>
            </PanelHeader>
            <PanelContent>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b text-slate-500">
                    <tr>
                      <th className="px-2 py-2">Compare</th>
                      <th className="px-2 py-2">Campaign</th>
                      <th className="px-2 py-2">Channel</th>
                      <th className="px-2 py-2">Reached</th>
                      <th className="px-2 py-2">Opened</th>
                      <th className="px-2 py-2">Clicked</th>
                      <th className="px-2 py-2">Responded</th>
                      <th className="px-2 py-2">Conversions</th>
                      <th className="px-2 py-2">Engagement</th>
                      <th className="px-2 py-2">Appointments</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.campaigns.map((campaign) => (
                      <tr key={campaign.id} className="border-b border-slate-100">
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={comparisonIds.includes(campaign.id)}
                            onChange={() => toggleComparison(campaign.id)}
                            aria-label={`Compare ${campaign.name}`}
                          />
                        </td>
                        <td className="px-2 py-2">
                          <Link className="font-medium text-blue-700 hover:underline" href={`/console/campaigns/${campaign.id}/report`}>
                            {campaign.name}
                          </Link>
                        </td>
                        <td className="px-2 py-2"><Badge variant="neutral">{campaign.channel}</Badge></td>
                        <td className="px-2 py-2">{campaign.reached}</td>
                        <td className="px-2 py-2">{campaign.opened}</td>
                        <td className="px-2 py-2">{campaign.clicked}</td>
                        <td className="px-2 py-2">{campaign.responded}</td>
                        <td className="px-2 py-2">{campaign.conversions}</td>
                        <td className="px-2 py-2">{percent(campaign.engagementRate)}</td>
                        <td className="px-2 py-2">{campaign.appointments}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {report.pagination && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <span>
                    Page {report.pagination.page} of {report.pagination.totalPages} ({report.pagination.total} campaigns shown
                    {report.pagination.truncated
                      ? `, capped at 200 of ${report.pagination.totalMatching} matching`
                      : ""}
                    )
                  </span>
                  {report.pagination.totalPages > 1 && (
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={page >= report.pagination.totalPages}
                        onClick={() => setPage((p) => Math.min(report.pagination!.totalPages, p + 1))}
                      >
                        Next
                      </Button>
                    </div>
                  )}
                </div>
              )}
              {report.comparisons.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {report.comparisons.map((campaign) => (
                    <Badge key={campaign.id} variant="neutral">
                      {campaign.name}: {percent(campaign.engagementRate)} engagement
                    </Badge>
                  ))}
                </div>
              )}
            </PanelContent>
          </Panel>

          <Panel>
            <PanelHeader><PanelTitle>Audience Segment Performance</PanelTitle></PanelHeader>
            <PanelContent>
              {report.audienceSegments.length ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {report.audienceSegments.map((segment, index) => (
                    <div key={`${segment.campaignId}-${segment.segmentName}-${index}`} className="rounded border border-slate-200 p-3 text-xs">
                      <p className="font-medium text-slate-900">{segment.segmentName}</p>
                      <p className="mt-1 text-slate-500">{segment.campaignName} · {segment.channel}</p>
                      <p className="mt-2">{segment.reached} reached · {segment.opened} opened · {segment.clicked} clicked · {segment.conversions} conversions</p>
                      <p className="text-slate-500">Conversion rate: {percent(segment.conversionRate)}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">No audience segments are available in the selected range.</p>
              )}
            </PanelContent>
          </Panel>
        </>
      ) : null}
    </div>
  );
}
