import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { leadAssistSchema } from "@/server/validation/ai-agents";
import { getSalesIntelligenceBrief } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ leadId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { leadId: rawLeadId } = await context.params;
    const leadId = aiUuidParamSchema.parse(rawLeadId);
    const body = await request.json().catch(() => ({}));
    const input = leadAssistSchema.parse(body);
    const headerKey = request.headers.get("idempotency-key");
    const result = await getSalesIntelligenceBrief(ctx, leadId, input, headerKey, meta.ipAddress);
    return { data: result };
  });
}
