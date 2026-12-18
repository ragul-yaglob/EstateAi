import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { dispatchDueScheduledEmails } from "@/server/services/email.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const body = (await request.json().catch(() => ({}))) as { companyId?: string };
    const result = await dispatchDueScheduledEmails(ctx, body.companyId, meta.ipAddress);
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
