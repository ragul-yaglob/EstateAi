import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import {
  campaignListQuerySchema,
  createCampaignSchema,
} from "@/server/validation/stage10";
import { createCampaign, listCampaigns } from "@/server/services/campaign.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = request.nextUrl.searchParams;
    const query = campaignListQuerySchema.parse({
      companyId: sp.get("companyId") ?? undefined,
      channel: sp.get("channel") ?? undefined,
      status: sp.get("status") ?? undefined,
      search: sp.get("search") ?? undefined,
      page: sp.get("page") ?? undefined,
      limit: sp.get("limit") ?? undefined,
    });
    const data = await listCampaigns(ctx, query);
    return { data };
  });
}

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json().catch(() => ({}));
    const headerKey = request.headers.get("idempotency-key") ?? undefined;
    const input = createCampaignSchema.parse({
      ...body,
      idempotencyKey: body?.idempotencyKey ?? headerKey,
    });
    const data = await createCampaign(ctx, input, meta.ipAddress);
    return { data, status: data.replayed ? 200 : 201 };
  });
}
