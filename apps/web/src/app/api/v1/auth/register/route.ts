import { NextRequest } from "next/server";
import { registerSchema } from "@/server/validation/auth";
import { registerCompanyOwner } from "@/server/services/auth.service";
import { attachSessionCookie } from "@/server/security/session";
import { enforceAuthRateLimit } from "@/server/security/rate-limit";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const rateLimited = await enforceAuthRateLimit({
      action: "register",
      request,
      requestId: meta.requestId,
      ipLimit: 10,
      windowSeconds: 900,
    });
    if (rateLimited) {
      return rateLimited;
    }

    const body = await request.json();
    const input = registerSchema.parse(body);

    const { user, session } = await registerCompanyOwner(input, {
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const response = apiSuccess({ user }, { status: 201, requestId: meta.requestId });
    attachSessionCookie(response, session.rawToken, session.expiresAt);
    return response;
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
