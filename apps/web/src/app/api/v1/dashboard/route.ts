import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { dashboardQuerySchema } from "@/server/validation/dashboard";
import { getDashboardMetrics } from "@/server/services/dashboard.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;

  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const sp = request.nextUrl.searchParams;
    const query = dashboardQuerySchema.parse({
      preset: sp.get("preset") ?? undefined,
      from: sp.get("from") ?? undefined,
      to: sp.get("to") ?? undefined,
      companyId: sp.get("companyId") ?? undefined,
      activityPage: sp.get("activityPage") ?? undefined,
      activityPageSize: sp.get("activityPageSize") ?? undefined,
    });

    const dashboard = await getDashboardMetrics(ctx, query);
    return apiSuccess(dashboard, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
