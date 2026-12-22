import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getCampaignSummary } from "@/server/services/campaign.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const summary = await getCampaignSummary(ctx, companyId);
    return { data: { summary } };
  });
}
