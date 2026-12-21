import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getAgentRunDetail } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  return withAiAgentAuth(request, async (ctx) => {
    const { runId: rawId } = await context.params;
    const runId = aiUuidParamSchema.parse(rawId);
    const rawCompanyId = request.nextUrl.searchParams.get("companyId");
    const companyId = rawCompanyId ? aiUuidParamSchema.parse(rawCompanyId) : undefined;
    const run = await getAgentRunDetail(ctx, runId, companyId);
    return { data: { run } };
  });
}
