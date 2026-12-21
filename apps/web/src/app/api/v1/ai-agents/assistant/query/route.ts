import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { managerAssistantQuerySchema } from "@/server/validation/ai-agents";
import { queryManagerAssistant } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json();
    const input = managerAssistantQuerySchema.parse(body);
    const headerKey = request.headers.get("idempotency-key");
    const result = await queryManagerAssistant(ctx, input, headerKey, meta.ipAddress);
    return { data: result };
  });
}
