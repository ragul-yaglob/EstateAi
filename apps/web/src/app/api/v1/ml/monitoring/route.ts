import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { monitoringQuerySchema } from "@/server/validation/ml";
import { getTenantMlMonitoringSummary } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = request.nextUrl.searchParams;
    const rawCompanyId = sp.get("companyId")?.trim();
    const query = monitoringQuerySchema.parse({
      companyId: rawCompanyId || undefined,
    });
    const data = await getTenantMlMonitoringSummary(ctx, query.companyId);
    return { data };
  });
}
