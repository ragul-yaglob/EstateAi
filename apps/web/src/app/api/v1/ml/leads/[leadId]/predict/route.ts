import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { leadPredictSchema } from "@/server/validation/ml";
import { predictLeadConversionWithFallback } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ leadId: string }> }
) {
  return withAiAgentAuth(request, async (ctx) => {
    const { leadId: rawLeadId } = await context.params;
    const leadId = aiUuidParamSchema.parse(rawLeadId);
    const body = await request.json().catch(() => ({}));
    const input = leadPredictSchema.parse(body);
    const result = await predictLeadConversionWithFallback(ctx, leadId, {
      companyId: input.companyId,
    });
    return { data: result };
  });
}
