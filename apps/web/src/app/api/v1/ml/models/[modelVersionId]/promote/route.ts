import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { modelLifecycleActionSchema } from "@/server/validation/ml";
import { promoteTenantModelVersion } from "@/server/ml/ml.service";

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
    const activated = await promoteTenantModelVersion(ctx, modelVersionId, {
      companyId: input.companyId,
      promotionNotes: input.notes,
      ipAddress: meta.ipAddress,
    });
    return {
      data: {
        modelVersion: {
          ...activated,
          artifactSizeBytes:
            activated.artifactSizeBytes !== null ? Number(activated.artifactSizeBytes) : null,
        },
      },
    };
  });
}
