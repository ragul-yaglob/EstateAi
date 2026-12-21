import { NextRequest } from "next/server";
import { workflowStatusToggleSchema } from "@/server/validation/workflow";
import { updateWorkflowStatus } from "@/server/services/workflow.service";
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
    const input = workflowStatusToggleSchema.parse(body);
    const workflow = await updateWorkflowStatus(
      ctx,
      validId,
      input.status,
      meta.ipAddress,
      input.companyId
    );
    return { data: { workflow } };
  });
}
