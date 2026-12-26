import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getCampaignAnalyticsDetail } from "@/server/services/campaign-analytics.service";
import { campaignAnalyticsQuerySchema } from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  return withAiAgentAuth(request, async (ctx) => {
    const { campaignId: rawId } = await context.params;
    const campaignId = aiUuidParamSchema.parse(rawId);
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const input = campaignAnalyticsQuerySchema.parse(sp);
    const report = await getCampaignAnalyticsDetail(ctx, campaignId, input);
    return { data: report };
  });
}
