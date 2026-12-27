import { NextRequest } from "next/server";
import { getAuthContextFromCookies } from "@/server/security/session";
import { getBillingOverview, getTenantBillingDetails } from "@/server/services/billing.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { AuthorizationError } from "@/server/security/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await getAuthContextFromCookies();
    if (!ctx) throw new AuthorizationError("Authentication required.", "UNAUTHORIZED", 401);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const [overview, details] = await Promise.all([
      getBillingOverview(ctx, companyId),
      getTenantBillingDetails(ctx, companyId),
    ]);
    return apiSuccess({ overview, details }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, { ipAddress: meta.ipAddress, path: request.nextUrl.pathname });
  }
}
