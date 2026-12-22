import { CommunicationChannel } from "@prisma/client";
import { NextRequest } from "next/server";
import { z } from "zod";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { listReusableCampaignTemplates } from "@/server/services/campaign.service";

export const dynamic = "force-dynamic";

const templatesQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  channel: z.nativeEnum(CommunicationChannel).optional(),
});

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const query = templatesQuerySchema.parse(
      Object.fromEntries(request.nextUrl.searchParams.entries())
    );
    const templates = await listReusableCampaignTemplates(
      ctx,
      query.channel,
      query.companyId
    );
    return { data: templates };
  });
}
