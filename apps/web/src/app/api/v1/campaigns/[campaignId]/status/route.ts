import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { transitionCampaignStatusSchema } from "@/server/validation/stage10";
import { transitionCampaignStatus } from "@/server/services/campaign.service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { campaignId: rawId } = await context.params;
    const campaignId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const input = transitionCampaignStatusSchema.parse(body);
    const campaign = await transitionCampaignStatus(ctx, campaignId, input.status, {
      companyId: input.companyId,
      notes: input.notes,
      ipAddress: meta.ipAddress,
    });
    return { data: { campaign } };
  });
}
