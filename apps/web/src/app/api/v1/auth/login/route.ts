import { NextRequest } from "next/server";
import { loginSchema } from "@/server/validation/auth";
import { loginWithPassword } from "@/server/services/auth.service";
import { attachSessionCookie } from "@/server/security/session";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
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
