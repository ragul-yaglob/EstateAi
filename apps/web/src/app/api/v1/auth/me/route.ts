import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { getPermissionsForRole } from "@/server/security/rbac";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await requireAuth(request);
    const response = apiSuccess(
      {
        user: {
          id: ctx.userId,
          email: ctx.email,
          fullName: ctx.fullName,
          role: ctx.role,
          companyId: ctx.companyId,
          companyName: ctx.companyName,
          companySlug: ctx.companySlug,
        },
        permissions: getPermissionsForRole(ctx.role),
      },
      { requestId: meta.requestId }
    );
    response.headers.set("Cache-Control", "no-store, private");
    return response;
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
