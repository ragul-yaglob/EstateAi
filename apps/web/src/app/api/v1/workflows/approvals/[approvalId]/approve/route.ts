import { NextRequest } from "next/server";
import { workflowApprovalDecisionSchema } from "@/server/validation/workflow";
import { decideWorkflowApproval } from "@/server/services/workflow.service";
import { uuidParamSchema, withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ approvalId: string }> }
) {
  return withWorkflowAuth(request, async (ctx, meta) => {
    const { approvalId } = await context.params;
    const validId = uuidParamSchema.parse(approvalId);
    const raw = await request.json().catch(() => ({}));
    const input = workflowApprovalDecisionSchema.parse(raw);
    const result = await decideWorkflowApproval(ctx, validId, "APPROVE", input, meta.ipAddress);
    return { data: result };
  });
}
