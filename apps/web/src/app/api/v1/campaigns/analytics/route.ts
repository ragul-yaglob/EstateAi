import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getCampaignAnalytics } from "@/server/services/campaign-analytics.service";
import { campaignAnalyticsQuerySchema } from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const input = campaignAnalyticsQuerySchema.parse(sp);
    const report = await getCampaignAnalytics(ctx, input);
    return { data: report };
  });
}
