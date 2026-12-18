import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { conversationListQuerySchema } from "@/server/validation/whatsapp";
import { listConversations } from "@/server/services/whatsapp.service";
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
    const query = conversationListQuerySchema.parse({
      companyId: sp.get("companyId") ?? undefined,
      status: sp.get("status") ?? undefined,
      search: sp.get("search") ?? undefined,
      assignedToUserId: sp.get("assignedToUserId") ?? undefined,
      unreadOnly: sp.get("unreadOnly") ?? undefined,
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
    });

    const result = await listConversations(ctx, query);
    return apiSuccess(
      { items: result.items, roleScope: result.scope.isSalesRep ? "OWN_RECORDS" : "COMPANY" },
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
