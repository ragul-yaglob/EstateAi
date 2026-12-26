import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { generateCampaignOptimizationRecommendations } from "@/server/services/campaign-assistance.service";
import { campaignAiOptimizationSchema } from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { campaignId: rawId } = await context.params;
    const campaignId = aiUuidParamSchema.parse(rawId);
    const body = await request.json();
    const input = campaignAiOptimizationSchema.parse(body);
    const result = await generateCampaignOptimizationRecommendations(
      ctx,
      campaignId,
      input,
      request.headers.get("idempotency-key"),
      meta.ipAddress
    );
    return { data: result };
  });
}
