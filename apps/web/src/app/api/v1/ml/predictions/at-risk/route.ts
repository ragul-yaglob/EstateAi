import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { atRiskPredictionsQuerySchema } from "@/server/validation/ml";
import { listAtRiskLeadPredictions } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = request.nextUrl.searchParams;
    const query = atRiskPredictionsQuerySchema.parse({
      companyId: sp.get("companyId") ?? undefined,
      minRisk: sp.get("minRisk") ?? undefined,
      page: sp.get("page") ?? undefined,
      limit: sp.get("limit") ?? undefined,
    });
    const data = await listAtRiskLeadPredictions(ctx, query);
    return { data };
  });
}
