import { NextRequest } from "next/server";
import { z } from "zod";
import { dispatchDueWorkflowsForOperator } from "@/server/services/workflow.service";
import { withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ companyId: z.string().uuid().optional() }).optional();

export async function POST(request: NextRequest) {
  return withWorkflowAuth(request, async (ctx, meta) => {
    const raw = await request.json().catch(() => ({}));
    const body = bodySchema.parse(raw);
    const result = await dispatchDueWorkflowsForOperator(ctx, body?.companyId, meta.ipAddress);
    return { data: result };
  });
}
