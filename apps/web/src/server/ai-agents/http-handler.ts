import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { AuthContext } from "@/server/security/rbac";
import { apiSuccess, getRequestMeta, handleApiError, RequestMeta } from "@/server/http/api-response";

export const aiUuidParamSchema = z.string().uuid("Invalid UUID identifier.");

/**
 * Shared request/auth/error envelope for authenticated Stage 8 AI Agent REST endpoints.
 */
export async function withAiAgentAuth<T>(
  request: NextRequest,
  handler: (ctx: AuthContext, meta: RequestMeta) => Promise<{ data: T; status?: number }>
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const result = await handler(ctx, meta);
    return apiSuccess(result.data, {
      status: result.status ?? 200,
      requestId: meta.requestId,
    });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
