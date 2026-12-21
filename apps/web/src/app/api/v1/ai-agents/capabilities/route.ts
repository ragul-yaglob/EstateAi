import { NextRequest } from "next/server";
import { withAiAgentAuth, aiUuidParamSchema } from "@/server/ai-agents/http-handler";
import { getAiCapabilities } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const rawCompanyId = request.nextUrl.searchParams.get("companyId");
    const companyId = rawCompanyId ? aiUuidParamSchema.parse(rawCompanyId) : undefined;
    const capabilities = await getAiCapabilities(ctx, companyId);
    return { data: { capabilities } };
  });
}
