import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { agentRunsQuerySchema } from "@/server/validation/ai-agents";
import { listAgentRuns } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = agentRunsQuerySchema.parse(sp);
    const result = await listAgentRuns(ctx, query);
    return { data: result };
  });
}
