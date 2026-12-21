import { NextRequest } from "next/server";
import { z } from "zod";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { listLeadScores } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

const scoreListQuerySchema = z.object({
  companyId: aiUuidParamSchema.optional(),
  leadId: aiUuidParamSchema.optional(),
  temperature: z.enum(["HOT", "WARM", "COLD"]).optional(),
});

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = scoreListQuerySchema.parse(sp);
    const scores = await listLeadScores(ctx, query);
    return { data: { scores } };
  });
}
