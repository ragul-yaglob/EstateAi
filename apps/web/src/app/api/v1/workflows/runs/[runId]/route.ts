import { NextRequest } from "next/server";
import { getWorkflowRunDetail } from "@/server/services/workflow.service";
import { uuidParamSchema, withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  return withWorkflowAuth(request, async (ctx) => {
    const { runId } = await context.params;
    const validId = uuidParamSchema.parse(runId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const validCompanyId = companyId ? uuidParamSchema.parse(companyId) : undefined;
    const run = await getWorkflowRunDetail(ctx, validId, validCompanyId);
    return { data: { run } };
  });
}
