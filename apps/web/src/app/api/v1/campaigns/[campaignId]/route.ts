import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getCampaignById, updateCampaign } from "@/server/services/campaign.service";
import { updateCampaignSchema } from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  return withAiAgentAuth(request, async (ctx) => {
    const { campaignId: rawId } = await context.params;
    const campaignId = aiUuidParamSchema.parse(rawId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const campaign = await getCampaignById(ctx, campaignId, companyId);
    return { data: { campaign } };
  });
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { campaignId: rawId } = await context.params;
    const campaignId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const input = updateCampaignSchema.parse(body);
    const campaign = await updateCampaign(ctx, campaignId, input, meta.ipAddress);
    return { data: { campaign } };
  });
}
