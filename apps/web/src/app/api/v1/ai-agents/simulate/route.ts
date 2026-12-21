import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { executeAgentSchema } from "@/server/validation/ai-agents";
import { simulateAgentTurn } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json();
    const input = executeAgentSchema.parse(body);
    const result = await simulateAgentTurn(ctx, input, meta.ipAddress);
    return { data: result };
  });
}
