import { NextRequest } from "next/server";
import { workflowReconcileSchema } from "@/server/validation/workflow";
import { reconcileWorkflowDispatch } from "@/server/services/workflow.service";
import { uuidParamSchema, withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  return withWorkflowAuth(request, async (ctx, meta) => {
    const { runId } = await context.params;
    const validId = uuidParamSchema.parse(runId);
    const body = await request.json();
    const input = workflowReconcileSchema.parse(body);
    const result = await reconcileWorkflowDispatch(ctx, validId, input, meta.ipAddress);
    return { data: result };
  });
}
