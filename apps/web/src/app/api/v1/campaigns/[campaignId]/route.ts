import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getCampaignById } from "@/server/services/campaign.service";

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
