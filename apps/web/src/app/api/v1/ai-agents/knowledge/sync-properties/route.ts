import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { syncKnowledgePropertiesSchema } from "@/server/validation/ai-agents";
import { syncAvailablePropertiesToKnowledge } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json().catch(() => ({}));
    const input = syncKnowledgePropertiesSchema.parse(body);
    const result = await syncAvailablePropertiesToKnowledge(ctx, input.companyId, meta.ipAddress);
    return { data: result };
  });
}
