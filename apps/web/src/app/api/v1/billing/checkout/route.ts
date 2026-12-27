import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContextFromCookies } from "@/server/security/session";
import { createSimulatedBillingCheckout } from "@/server/services/billing.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { AuthorizationError } from "@/server/security/rbac";

const checkoutSchema = z.object({
  companyId: z.string().uuid().optional(),
  planId: z.string().uuid(),
  idempotencyKey: z.string().min(8).max(160),
});

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await getAuthContextFromCookies();
    if (!ctx) throw new AuthorizationError("Authentication required.", "UNAUTHORIZED", 401);
    const input = checkoutSchema.parse(await request.json());
    const result = await createSimulatedBillingCheckout(ctx, {
      ...input,
      providerMode: "SIMULATED",
    });
    return apiSuccess(result, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, { ipAddress: meta.ipAddress, path: request.nextUrl.pathname });
  }
}
