import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { bulkLeadActionSchema } from "@/server/validation/crm";
import { bulkUpdateLeads } from "@/server/services/lead.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function PATCH(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;

  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const body = await request.json();
    const input = bulkLeadActionSchema.parse(body);
    const result = await bulkUpdateLeads(ctx, input, meta.ipAddress);

    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
