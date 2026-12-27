import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContextFromCookies } from "@/server/security/session";
import { createBillingRefund } from "@/server/services/billing.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { AuthorizationError } from "@/server/security/rbac";

const refundSchema = z.object({
  companyId: z.string().uuid().optional(),
  paymentTransactionId: z.string().uuid(),
  amountMinor: z.number().int().positive(),
  reason: z.string().max(240).optional(),
  idempotencyKey: z.string().min(8).max(160),
});

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await getAuthContextFromCookies();
    if (!ctx) throw new AuthorizationError("Authentication required.", "UNAUTHORIZED", 401);
    const input = refundSchema.parse(await request.json());
    const result = await createBillingRefund(ctx, input);
    return apiSuccess(result, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, { ipAddress: meta.ipAddress, path: request.nextUrl.pathname });
  }
}
