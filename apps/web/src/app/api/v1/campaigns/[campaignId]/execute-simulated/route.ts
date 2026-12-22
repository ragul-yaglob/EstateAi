import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { executeSimulatedCampaignBatch } from "@/server/services/campaign.service";
import { executeSimulatedCampaignSchema } from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { campaignId: rawId } = await context.params;
    const campaignId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const input = executeSimulatedCampaignSchema.parse(body);
    const result = await executeSimulatedCampaignBatch(ctx, campaignId, input, meta.ipAddress);
    return { data: result };
  });
}
