import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getCampaignAnalyticsInsights } from "@/server/services/campaign-analytics.service";
import { campaignAnalyticsQuerySchema } from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { campaignId: rawId } = await context.params;
    const campaignId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const input = campaignAnalyticsQuerySchema.parse({
      ...Object.fromEntries(request.nextUrl.searchParams.entries()),
      ...body,
    });
    const result = await getCampaignAnalyticsInsights(
      ctx,
      campaignId,
      input,
      request.headers.get("idempotency-key"),
      meta.ipAddress
    );
    return { data: result };
  });
}
