import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { leadScoreExecuteSchema } from "@/server/validation/ai-agents";
import { scoreLeadWithAgent } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ leadId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { leadId: rawLeadId } = await context.params;
    const leadId = aiUuidParamSchema.parse(rawLeadId);
    const body = await request.json().catch(() => ({}));
    const input = leadScoreExecuteSchema.parse(body);
    const headerKey = request.headers.get("idempotency-key");
    const result = await scoreLeadWithAgent(ctx, leadId, input, headerKey, null, meta.ipAddress);
    return { data: result, status: result.replayed ? 200 : 201 };
  });
}
