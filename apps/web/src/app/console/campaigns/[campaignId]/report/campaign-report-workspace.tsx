"use client";

import * as React from "react";
import Link from "next/link";
import { Download, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ErrorBanner } from "@/components/patterns/error-banner";

function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

interface CampaignReportData {
  campaign: {
    name: string;
    channel: "WHATSAPP" | "EMAIL" | "VOICE";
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
    suppressed: number;
    failed: number;
    cost: number | null;
    revenue: number | null;
    roi: number | null;
  };
  reliability: Record<string, string>;
}

interface CampaignInsightsData {
  aiDecision: {
    executionMode: string;
    explanation: string;
  };
  highlights: {
    opportunities: Array<{ campaignId: string; suggestion: string }>;
  };
}

export function CampaignReportWorkspace({
  campaignId,
  companyId,
  isSuperAdmin,
}: {
  campaignId: string;
  companyId: string;
  isSuperAdmin: boolean;
}) {
  const [report, setReport] = React.useState<CampaignReportData | null>(null);
  const [insights, setInsights] = React.useState<CampaignInsightsData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [insightsLoading, setInsightsLoading] = React.useState(false);

  const qs = React.useMemo(() => {
    const params = new URLSearchParams();
    if (isSuperAdmin && companyId) params.set("companyId", companyId);
    return params.toString();
  }, [companyId, isSuperAdmin]);

  React.useEffect(() => {
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/v1/campaigns/${campaignId}/analytics${qs ? `?${qs}` : ""}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error?.message ?? "Failed to load campaign report.");
        setReport(data.data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load campaign report.");
      } finally {
        setLoading(false);
      }
    })();
  }, [campaignId, qs]);

  const generateInsights = async () => {
    setInsightsLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/campaigns/${campaignId}/insights${qs ? `?${qs}` : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin && companyId ? { companyId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "Failed to generate AI insights.");
      setInsights(data.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate AI insights.");
    } finally {
      setInsightsLoading(false);
    }
  };

  const exportUrl = `/api/v1/campaigns/analytics/export${qs ? `?${qs}&campaignId=${campaignId}` : `?campaignId=${campaignId}`}`;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="Campaign Analytics"
        title={report?.campaign?.name ?? "Campaign Performance Report"}
        description="SIMULATED communication metrics with tenant-scoped lead and appointment attribution"
        actions={
          <div className="flex gap-2">
            <Button asChild variant="secondary" size="sm">
              <Link href="/console/campaigns/analytics">Back to Analytics</Link>
            </Button>
            <Button asChild variant="secondary" size="sm">
              <a href={exportUrl}>
                <Download className="mr-1.5 h-4 w-4" />
                Export CSV
              </a>
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner title="Campaign Report Error" message={error} />}
      {loading ? (
        <p className="py-10 text-center text-sm text-slate-500">Loading campaign report...</p>
      ) : report?.campaign ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {[
              ["Recipients", report.campaign.recipients],
              ["SIMULATED Reached", report.campaign.reached],
              ["SIMULATED Delivered", report.campaign.delivered],
              ["Opened", report.campaign.opened],
              ["Clicked", report.campaign.clicked],
              ["Responded", report.campaign.responded],
              ["Conversions", report.campaign.conversions],
              ["Appointments", report.campaign.appointments],
              ["Completed Site Visits", report.campaign.completedSiteVisits],
              ["Suppressed", report.campaign.suppressed],
              ["Failed", report.campaign.failed],
              ["Engagement", percent(report.campaign.engagementRate)],
            ].map(([label, value]) => (
              <Panel key={String(label)}>
                <PanelContent className="pt-4">
                  <p className="text-xs text-slate-500">{label}</p>
                  <p className="mt-1 text-xl font-semibold text-slate-900">{value}</p>
                </PanelContent>
              </Panel>
            ))}
          </div>

          <Panel>
            <PanelHeader>
              <PanelTitle>Campaign Details</PanelTitle>
            </PanelHeader>
            <PanelContent className="grid gap-3 text-xs sm:grid-cols-2">
              <p><span className="text-slate-500">Channel:</span> <Badge variant="neutral">{report.campaign.channel}</Badge></p>
              <p><span className="text-slate-500">Status:</span> <Badge variant="neutral">{report.campaign.status}</Badge></p>
              <p><span className="text-slate-500">Conversion rate:</span> {percent(report.campaign.conversionRate)}</p>
              <p><span className="text-slate-500">Cost:</span> {report.campaign.cost === null ? "Not explicitly recorded" : report.campaign.cost}</p>
              <p><span className="text-slate-500">Revenue:</span> {report.campaign.revenue === null ? "Not explicitly recorded" : report.campaign.revenue}</p>
              <p><span className="text-slate-500">ROI:</span> {report.campaign.roi === null ? "Unavailable" : percent(report.campaign.roi)}</p>
            </PanelContent>
          </Panel>

          <Panel>
            <PanelHeader>
              <PanelTitle className="flex items-center gap-2">
                <Sparkles className="h-4 w-4" />
                AI Insights
              </PanelTitle>
            </PanelHeader>
            <PanelContent>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void generateInsights()}
                disabled={insightsLoading}
              >
                {insightsLoading ? "Analyzing..." : "Generate Recommendations"}
              </Button>
              {insights ? (
                <div className="mt-3 space-y-3 text-xs">
                  <Badge variant="neutral">{insights.aiDecision.executionMode}</Badge>
                  <p className="text-slate-700">{insights.aiDecision.explanation}</p>
                  {insights.highlights?.opportunities?.length > 0 && (
                    <ul className="list-disc space-y-1 pl-5 text-slate-700">
                      {insights.highlights.opportunities.map((item) => (
                        <li key={item.campaignId}>{item.suggestion}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-500">
                  Recommendations are generated from available campaign metrics only.
                </p>
              )}
              <p className="mt-3 rounded bg-slate-50 p-3 text-xs text-slate-600">
                {Object.values(report.reliability).join(" ")}
              </p>
            </PanelContent>
          </Panel>
        </>
      ) : null}
    </div>
  );
}
