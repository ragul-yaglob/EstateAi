import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { forecastListQuerySchema } from "@/server/validation/ml";
import { getTenantSalesForecasts } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = request.nextUrl.searchParams;
    const query = forecastListQuerySchema.parse({
      companyId: sp.get("companyId") ?? undefined,
      horizonDays: sp.get("horizonDays") ?? undefined,
    });
    const data = await getTenantSalesForecasts(ctx, query.companyId, query.horizonDays);
    return { data };
  });
}
