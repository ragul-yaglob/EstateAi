import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { activateEmbeddingVersionSchema } from "@/server/validation/ml";
import { activateVerifiedEmbeddingVersion } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ versionId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { versionId: rawId } = await context.params;
    const versionId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const input = activateEmbeddingVersionSchema.parse(body);
    const result = await activateVerifiedEmbeddingVersion(
      ctx,
      versionId,
      input.companyId,
      meta.ipAddress
    );
    return { data: result };
  });
}
