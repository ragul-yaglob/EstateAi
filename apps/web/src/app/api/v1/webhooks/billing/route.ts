import { NextRequest } from "next/server";
import { ingestSignedBillingWebhook } from "@/server/services/billing.service";
import { enforceWebhookRateLimit } from "@/server/security/rate-limit";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const rateLimited = await enforceWebhookRateLimit({
      channel: "billing",
      request,
      requestId: meta.requestId,
    });
    if (rateLimited) return rateLimited;

    const rawBody = await request.text();
    const signatureHeader = request.headers.get("x-billing-signature");
    const timestampHeader = request.headers.get("x-billing-timestamp");
    const result = await ingestSignedBillingWebhook({
      rawBody,
      signatureHeader,
      timestampHeader,
    });
    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
