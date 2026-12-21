import { NextRequest } from "next/server";
import { workflowDryRunSchema } from "@/server/validation/workflow";
import { runWorkflowDryRunTest } from "@/server/services/workflow.service";
import { uuidParamSchema, withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ workflowId: string }> }
) {
  return withWorkflowAuth(request, async (ctx, meta) => {
    const { workflowId } = await context.params;
    const validId = uuidParamSchema.parse(workflowId);
    const body = await request.json();
    const input = workflowDryRunSchema.parse(body);
    const result = await runWorkflowDryRunTest(ctx, validId, input, meta.ipAddress);
    return { data: result };
  });
}
