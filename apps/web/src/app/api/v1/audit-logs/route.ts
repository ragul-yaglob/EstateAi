import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { listAuditLogs, listAuditLogsQuerySchema } from "@/server/services/audit.service";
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
    const query = listAuditLogsQuerySchema.parse(sp);

    const result = await listAuditLogs(ctx, query);
    return apiSuccess(
      { items: result.items },
      {
        requestId: meta.requestId,
        meta: {
          page: result.page,
          pageSize: result.pageSize,
          total: result.total,
          totalPages: result.totalPages,
        },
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
