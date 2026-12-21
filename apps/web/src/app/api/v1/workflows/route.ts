import { NextRequest } from "next/server";
import { WORKFLOW_PRESET_BLUEPRINTS } from "@/lib/workflow-constants";
import {
  createWorkflowSchema,
  workflowListQuerySchema,
} from "@/server/validation/workflow";
import {
  createWorkflow,
  getWorkflowOverviewMetrics,
  listWorkflows,
} from "@/server/services/workflow.service";
import { withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withWorkflowAuth(request, async (ctx) => {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = workflowListQuerySchema.parse(sp);
    const [result, metrics] = await Promise.all([
      listWorkflows(ctx, query),
      getWorkflowOverviewMetrics(ctx, query.companyId),
    ]);
    return {
      data: {
        ...result,
        metrics,
        presets: WORKFLOW_PRESET_BLUEPRINTS,
      },
    };
  });
}

export async function POST(request: NextRequest) {
  return withWorkflowAuth(request, async (ctx, meta) => {
    const body = await request.json();
    const input = createWorkflowSchema.parse(body);
    const workflow = await createWorkflow(ctx, input, meta.ipAddress);
    return { data: { workflow }, status: 201 };
  });
}
