import { NextRequest } from "next/server";
import { z } from "zod";
import { cancelWorkflowRun } from "@/server/services/workflow.service";
import { uuidParamSchema, withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ companyId: z.string().uuid().optional() }).optional();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  return withWorkflowAuth(request, async (ctx, meta) => {
    const { runId } = await context.params;
    const validId = uuidParamSchema.parse(runId);
    const raw = await request.json().catch(() => ({}));
    const body = bodySchema.parse(raw);
    const run = await cancelWorkflowRun(ctx, validId, meta.ipAddress, body?.companyId);
    return { data: { run } };
  });
}
