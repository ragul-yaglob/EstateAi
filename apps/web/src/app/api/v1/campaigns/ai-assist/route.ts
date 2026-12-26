import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { generateCampaignAssistance } from "@/server/services/campaign-assistance.service";
import { campaignAiAssistSchema } from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json();
    const input = campaignAiAssistSchema.parse(body);
    const result = await generateCampaignAssistance(
      ctx,
      input,
      request.headers.get("idempotency-key"),
      meta.ipAddress
    );
    return { data: result };
  });
}
