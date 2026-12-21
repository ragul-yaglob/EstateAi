import { NextRequest } from "next/server";
import { workflowRunsQuerySchema } from "@/server/validation/workflow";
import { listWorkflowRuns } from "@/server/services/workflow.service";
import { withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withWorkflowAuth(request, async (ctx) => {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = workflowRunsQuerySchema.parse(sp);
    const result = await listWorkflowRuns(ctx, query);
    return { data: result };
  });
}
