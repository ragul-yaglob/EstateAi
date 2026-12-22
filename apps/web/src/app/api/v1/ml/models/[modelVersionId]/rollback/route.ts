import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { modelLifecycleActionSchema } from "@/server/validation/ml";
import { rollbackTenantModelVersion } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ modelVersionId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { modelVersionId: rawId } = await context.params;
    const modelVersionId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const input = modelLifecycleActionSchema.parse(body);
    const restored = await rollbackTenantModelVersion(ctx, modelVersionId, {
      companyId: input.companyId,
      reason: input.notes,
      ipAddress: meta.ipAddress,
    });
    return {
      data: {
        modelVersion: {
          ...restored,
          artifactSizeBytes:
            restored.artifactSizeBytes !== null ? Number(restored.artifactSizeBytes) : null,
        },
      },
    };
  });
}
