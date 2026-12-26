import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { getOperationalReliabilityOverview } from "@/server/services/system-reliability.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const overview = await getOperationalReliabilityOverview(ctx, companyId);
    return apiSuccess({ overview }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
