import { NextRequest } from "next/server";
import { workflowEventsQuerySchema } from "@/server/validation/workflow";
import { listWorkflowEventsAndDispatches } from "@/server/services/workflow.service";
import { withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withWorkflowAuth(request, async (ctx) => {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = workflowEventsQuerySchema.parse(sp);
    const result = await listWorkflowEventsAndDispatches(ctx, query);
    return { data: result };
  });
}
