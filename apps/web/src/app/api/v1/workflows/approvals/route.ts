import { NextRequest } from "next/server";
import { workflowApprovalsQuerySchema } from "@/server/validation/workflow";
import { listWorkflowApprovals } from "@/server/services/workflow.service";
import { withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withWorkflowAuth(request, async (ctx) => {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = workflowApprovalsQuerySchema.parse(sp);
    const items = await listWorkflowApprovals(ctx, query);
    return { data: { items } };
  });
}
