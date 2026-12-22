import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { previewCampaignAudience } from "@/server/services/campaign.service";
import { campaignAudiencePreviewSchema } from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const body = await request.json().catch(() => ({}));
    const input = campaignAudiencePreviewSchema.parse(body);
    const preview = await previewCampaignAudience(ctx, input);
    return { data: { preview } };
  });
}
