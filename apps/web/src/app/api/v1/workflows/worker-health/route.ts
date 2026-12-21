import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { assertSameTenant, requirePermission } from "@/server/security/rbac";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { getWorkflowWorkerHealth } from "@/server/workflows/worker-health";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    requirePermission(ctx, "workflows:manage");
    const requestedCompany = request.nextUrl.searchParams.get("companyId") ?? ctx.companyId;
    const companyId = requestedCompany ? assertSameTenant(ctx, requestedCompany) : null;

    const health = await getWorkflowWorkerHealth(companyId, ctx.role === "SUPER_ADMIN");
    return apiSuccess({ health }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
