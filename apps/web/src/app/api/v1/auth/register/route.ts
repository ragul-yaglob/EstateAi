import { NextRequest } from "next/server";
import { getServerEnv } from "@/lib/env";
import { registerSchema } from "@/server/validation/auth";
import { registerCompanyOwner } from "@/server/services/auth.service";
import { attachSessionCookie } from "@/server/security/session";
import { enforceAuthRateLimit } from "@/server/security/rate-limit";
import { AuthorizationError } from "@/server/security/rbac";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    if (getServerEnv().DISABLE_PUBLIC_REGISTRATION === "true") {
      throw new AuthorizationError(
        "Public registration is disabled for this workspace. Request an invitation link from an administrator.",
        "PUBLIC_REGISTRATION_DISABLED",
        403
      );
    }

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
