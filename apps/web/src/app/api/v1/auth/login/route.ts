import { NextRequest } from "next/server";
import { loginSchema } from "@/server/validation/auth";
import { loginWithPassword } from "@/server/services/auth.service";
import { attachSessionCookie } from "@/server/security/session";
import { enforceAuthRateLimit } from "@/server/security/rate-limit";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const rawBody = await request
      .clone()
      .json()
      .catch(() => null) as { email?: unknown } | null;
    const rateLimited = await enforceAuthRateLimit({
      action: "login",
      request,
      requestId: meta.requestId,
      ipLimit: 20,
      identifier: typeof rawBody?.email === "string" ? rawBody.email : null,
      identifierLimit: 10,
      windowSeconds: 900,
    });
    if (rateLimited) {
      return rateLimited;
    }

    const body = await request.json();
    const input = loginSchema.parse(body);

    const { user, session } = await loginWithPassword(input, {
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const response = apiSuccess({ user }, { status: 200, requestId: meta.requestId });
    attachSessionCookie(response, session.rawToken, session.expiresAt);
    return response;
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
