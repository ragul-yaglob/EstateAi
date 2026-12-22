import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { trainModelRequestSchema } from "@/server/validation/ml";
import { trainTenantLeadConversionModel } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json().catch(() => ({}));
    const input = trainModelRequestSchema.parse(body);
    const result = await trainTenantLeadConversionModel(ctx, {
      companyId: input.companyId,
      modelName: input.modelName,
      ipAddress: meta.ipAddress,
    });
    return {
      data: {
        ...result,
        modelVersion: {
          ...result.modelVersion,
          artifactSizeBytes:
            result.modelVersion.artifactSizeBytes !== null
              ? Number(result.modelVersion.artifactSizeBytes)
              : null,
        },
      },
      status: 201,
    };
  });
}
