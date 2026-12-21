import { NextRequest } from "next/server";
import { z } from "zod";
import { WORKFLOW_PRESET_BLUEPRINTS } from "@/lib/workflow-constants";
import { requirePermission } from "@/server/security/rbac";
import { listWorkflowBuilderCatalog } from "@/server/services/workflow.service";
import { withWorkflowAuth } from "@/server/workflows/http-handler";

export const dynamic = "force-dynamic";

const presetsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  includeCatalog: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export async function GET(request: NextRequest) {
  return withWorkflowAuth(request, async (ctx) => {
    requirePermission(ctx, "workflows:manage");
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = presetsQuerySchema.parse(sp);
    const catalog = query.includeCatalog
      ? await listWorkflowBuilderCatalog(ctx, query.companyId)
      : undefined;

    return {
      data: {
        presets: WORKFLOW_PRESET_BLUEPRINTS,
        ...(catalog ? { catalog } : {}),
      },
    };
  });
}
