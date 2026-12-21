import { NextRequest } from "next/server";
import { AiAgentType } from "@prisma/client";
import { z } from "zod";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { AI_AGENT_TYPES, updateAiAgentConfigSchema } from "@/server/validation/ai-agents";
import { updateAiAgentConfig } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

const agentTypeParamSchema = z.enum(AI_AGENT_TYPES);

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ agentType: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { agentType: rawType } = await context.params;
    const agentType = agentTypeParamSchema.parse(rawType) as AiAgentType;
    const body = await request.json();
    const input = updateAiAgentConfigSchema.parse(body);
    const config = await updateAiAgentConfig(ctx, agentType, input, meta.ipAddress);
    return { data: { config } };
  });
}
