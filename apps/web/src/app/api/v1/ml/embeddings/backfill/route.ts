import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { embeddingBackfillSchema } from "@/server/validation/ml";
import { runTenantEmbeddingBackfillBatch } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json();
    const input = embeddingBackfillSchema.parse(body);
    const result = await runTenantEmbeddingBackfillBatch(ctx, input, meta.ipAddress);
    return { data: result };
  });
}
