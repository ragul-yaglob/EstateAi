import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { pipelineQuerySchema } from "@/server/validation/crm";
import { getPipelineOverview } from "@/server/services/lead.service";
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
    const query = pipelineQuerySchema.parse({
      companyId: sp.get("companyId") ?? undefined,
      search: sp.get("search") ?? undefined,
      assignedToUserId: sp.get("assignedToUserId") ?? undefined,
      source: sp.get("source") ?? undefined,
    });

    const result = await getPipelineOverview(ctx, query);
    return apiSuccess(
      { stages: result.stages, roleScope: result.scope.isSalesRep ? "OWN_RECORDS" : "COMPANY" },
      { requestId: meta.requestId }
    );
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
