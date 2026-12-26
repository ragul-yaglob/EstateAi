import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { aiUuidParamSchema } from "@/server/ai-agents/http-handler";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { updatePlatformTenant } from "@/server/services/platform-tenant.service";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const { companyId: rawId } = await context.params;
    const companyId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const tenant = await updatePlatformTenant(ctx, companyId, body, meta.ipAddress);
    return apiSuccess({ tenant }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
