import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/server/security/session";
import { requirePermission } from "@/server/security/rbac";
import { getRequestMeta, handleApiError } from "@/server/http/api-response";
import { getCampaignAnalytics } from "@/server/services/campaign-analytics.service";
import { sanitizeCsvCell } from "@/server/services/campaign-analytics-csv";
import { campaignAnalyticsQuerySchema } from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctx: Awaited<ReturnType<typeof requireAuth>> | null = null;
  try {
    ctx = await requireAuth(request);
    requirePermission(ctx, "campaigns:manage");
    requirePermission(ctx, "reports:read");
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const input = campaignAnalyticsQuerySchema.parse({
      ...sp,
      page: "1",
      limit: "200",
    });
    const report = await getCampaignAnalytics(ctx, input);
    const headers = [
      "Campaign",
      "Channel",
      "Status",
      "Recipients",
      "SIMULATED Reached",
      "SIMULATED Delivered",
      "Opened",
      "Clicked",
      "Responded",
      "Conversions",
      "Conversion Rate",
      "Engagement Rate",
      "Appointments",
      "Completed Site Visits",
      "Cost",
      "Revenue",
      "ROI",
    ];
    const rows = report.campaigns.map((campaign) => [
      campaign.name,
      campaign.channel,
      campaign.status,
      campaign.recipients,
      campaign.reached,
      campaign.delivered,
      campaign.opened,
      campaign.clicked,
      campaign.responded,
      campaign.conversions,
      campaign.conversionRate,
      campaign.engagementRate,
      campaign.appointments,
      campaign.completedSiteVisits,
      campaign.cost ?? "",
      campaign.revenue ?? "",
      campaign.roi ?? "",
    ]);
    const csv = [headers, ...rows].map((row) => row.map(sanitizeCsvCell).join(",")).join("\r\n");
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="campaign-analytics.csv"',
        "Cache-Control": "no-store, private",
        "X-Export-Truncated": String(report.pagination.truncated),
      },
    });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctx?.companyId ?? null,
      actorUserId: ctx?.userId ?? null,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
