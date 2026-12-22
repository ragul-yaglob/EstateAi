import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getTenantMlRegistrySummary } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const data = await getTenantMlRegistrySummary(ctx, companyId);
    return {
      data: {
        ...data,
        modelVersions: data.modelVersions.map((m) => ({
          ...m,
          artifactSizeBytes: m.artifactSizeBytes !== null ? Number(m.artifactSizeBytes) : null,
        })),
      },
    };
  });
}
