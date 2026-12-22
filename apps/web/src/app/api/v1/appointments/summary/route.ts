import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getAppointmentSummary } from "@/server/services/appointment.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const data = await getAppointmentSummary(ctx, companyId);
    return { data };
  });
}
