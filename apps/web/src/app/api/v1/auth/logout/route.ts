import { NextRequest } from "next/server";
import {
  clearSessionCookie,
  resolveAuthContextFromToken,
  SESSION_COOKIE_NAME,
} from "@/server/security/session";
import { logoutSession } from "@/server/services/auth.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const ctx = await resolveAuthContextFromToken(rawToken);
    await logoutSession(
      rawToken,
      ctx ? { userId: ctx.userId, companyId: ctx.companyId } : undefined,
      { ipAddress: meta.ipAddress, userAgent: meta.userAgent }
    );

    const response = apiSuccess({ loggedOut: true }, { requestId: meta.requestId });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
