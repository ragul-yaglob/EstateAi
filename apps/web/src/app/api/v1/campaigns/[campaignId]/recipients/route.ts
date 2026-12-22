import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import {
  listCampaignRecipients,
  materializeCampaignRecipients,
} from "@/server/services/campaign.service";
import {
  campaignRecipientsQuerySchema,
  materializeRecipientsSchema,
} from "@/server/validation/stage10";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  return withAiAgentAuth(request, async (ctx) => {
    const { campaignId: rawId } = await context.params;
    const campaignId = aiUuidParamSchema.parse(rawId);
    const query = campaignRecipientsQuerySchema.parse(
      Object.fromEntries(request.nextUrl.searchParams.entries())
    );
    const result = await listCampaignRecipients(ctx, campaignId, query);
    return { data: result };
  });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { campaignId: rawId } = await context.params;
    const campaignId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const input = materializeRecipientsSchema.parse(body);
    const result = await materializeCampaignRecipients(ctx, campaignId, input, meta.ipAddress);
    return { data: result };
  });
}
