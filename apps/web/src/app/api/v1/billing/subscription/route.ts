import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContextFromCookies } from "@/server/security/session";
import { startOrUpdateTenantSubscription } from "@/server/services/billing.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { AuthorizationError } from "@/server/security/rbac";

const subscriptionActionSchema = z.object({
  companyId: z.string().uuid().optional(),
  planId: z.string().uuid(),
  action: z.enum(["START_TRIAL", "ACTIVATE", "RENEW", "CANCEL"]),
  cancelAtPeriodEnd: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await getAuthContextFromCookies();
    if (!ctx) throw new AuthorizationError("Authentication required.", "UNAUTHORIZED", 401);
    const input = subscriptionActionSchema.parse(await request.json());
    const result = await startOrUpdateTenantSubscription(ctx, input);
    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, { ipAddress: meta.ipAddress, path: request.nextUrl.pathname });
  }
}
