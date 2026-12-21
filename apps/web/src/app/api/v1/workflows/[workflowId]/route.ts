import { NextRequest } from "next/server";
import {
  updateWorkflowSchema,
  validateWorkflowGraph,
  WorkflowEdgeInput,
  WorkflowNodeInput,
} from "@/server/validation/workflow";
import {
  getWorkflowDetail,
  updateWorkflowDraft,
  updateWorkflowStatus,
} from "@/server/services/workflow.service";
import { uuidParamSchema, withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workflowId: string }> }
) {
  return withWorkflowAuth(request, async (ctx) => {
    const { workflowId } = await context.params;
    const validId = uuidParamSchema.parse(workflowId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const validatedCompanyId = companyId ? uuidParamSchema.parse(companyId) : undefined;
    const workflow = await getWorkflowDetail(ctx, validId, validatedCompanyId);
    const validation = validateWorkflowGraph(
      (workflow.draftNodesJson ?? []) as unknown as WorkflowNodeInput[],
      (workflow.draftEdgesJson ?? []) as unknown as WorkflowEdgeInput[]
    );
    return { data: { workflow, validation } };
  });
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ workflowId: string }> }
) {
  return withWorkflowAuth(request, async (ctx, meta) => {
    const { workflowId } = await context.params;
    const validId = uuidParamSchema.parse(workflowId);
    const body = await request.json();
    const input = updateWorkflowSchema.parse(body);
    const workflow = await updateWorkflowDraft(ctx, validId, input, meta.ipAddress);
    const validation = validateWorkflowGraph(
      (workflow.draftNodesJson ?? []) as unknown as WorkflowNodeInput[],
      (workflow.draftEdgesJson ?? []) as unknown as WorkflowEdgeInput[]
    );
    return { data: { workflow, validation } };
  });
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ workflowId: string }> }
) {
  return withWorkflowAuth(request, async (ctx, meta) => {
    const { workflowId } = await context.params;
    const validId = uuidParamSchema.parse(workflowId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const validatedCompanyId = companyId ? uuidParamSchema.parse(companyId) : undefined;
    // Archive safely instead of hard delete to preserve immutable workflow_versions & run audit trail
    const workflow = await updateWorkflowStatus(
      ctx,
      validId,
      "ARCHIVED",
      meta.ipAddress,
      validatedCompanyId
    );
    return { data: { workflow } };
  });
}
