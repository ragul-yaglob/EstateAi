import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { generateForecastSchema } from "@/server/validation/ml";
import { generateTenantSalesForecast } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json().catch(() => ({}));
    const input = generateForecastSchema.parse(body);
    const data = await generateTenantSalesForecast(ctx, input, meta.ipAddress);
    return { data, status: 201 };
  });
}
