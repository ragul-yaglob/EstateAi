import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { clearLeadMemorySchema } from "@/server/validation/ai-agents";
import { clearLeadAiMemory } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ leadId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { leadId: rawLeadId } = await context.params;
    const leadId = aiUuidParamSchema.parse(rawLeadId);
    const body = await request.json().catch(() => ({}));
    const input = clearLeadMemorySchema.parse(body);
    const result = await clearLeadAiMemory(ctx, leadId, input, meta.ipAddress);
    return { data: result };
  });
}
