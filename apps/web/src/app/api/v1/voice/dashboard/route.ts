import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { voiceCallsQuerySchema } from "@/server/validation/voice";
import { getVoiceDashboardMetrics } from "@/server/services/voice.service";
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

    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const parsed = voiceCallsQuerySchema.pick({
      companyId: true,
      preset: true,
      from: true,
      to: true,
    }).parse(sp);
    const dashboard = await getVoiceDashboardMetrics(ctx, parsed);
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
