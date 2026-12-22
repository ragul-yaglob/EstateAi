import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { batchPredictSchema } from "@/server/validation/ml";
import { runTenantBatchLeadPredictions } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json().catch(() => ({}));
    const input = batchPredictSchema.parse(body);
    const data = await runTenantBatchLeadPredictions(ctx, input, meta.ipAddress);
    return { data };
  });
}
