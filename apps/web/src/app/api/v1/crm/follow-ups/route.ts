import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { createFollowUpSchema, followUpListQuerySchema } from "@/server/validation/crm";
import { createFollowUp, listFollowUps } from "@/server/services/followup.service";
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
    const query = followUpListQuerySchema.parse({
      companyId: sp.get("companyId") ?? undefined,
      tab: sp.get("tab") ?? undefined,
      priority: sp.get("priority") ?? undefined,
      followUpType: sp.get("followUpType") ?? undefined,
      assignedToUserId: sp.get("assignedToUserId") ?? undefined,
      leadId: sp.get("leadId") ?? undefined,
      search: sp.get("search") ?? undefined,
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
    });

    const result = await listFollowUps(ctx, query);
    return apiSuccess(
      {
        items: result.items,
        counts: result.counts,
        roleScope: result.scope.isSalesRep ? "OWN_RECORDS" : "COMPANY",
      },
      {
        requestId: meta.requestId,
        meta: { page: result.page, pageSize: result.pageSize, total: result.total },
      }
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

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;

  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const body = await request.json();
    const input = createFollowUpSchema.parse(body);
    const followUp = await createFollowUp(ctx, input, meta.ipAddress);

    return apiSuccess({ followUp }, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
