import { NextRequest } from "next/server";
import { AiEmbeddingScope } from "@prisma/client";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getTenantEmbeddingOverview } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const rawScope = request.nextUrl.searchParams.get("scope");
    const scope: AiEmbeddingScope | undefined =
      rawScope === "PROPERTY" || rawScope === "KNOWLEDGE_CHUNK" ? rawScope : undefined;
    const result = await getTenantEmbeddingOverview(ctx, companyId, scope);
    return { data: result };
  });
}
