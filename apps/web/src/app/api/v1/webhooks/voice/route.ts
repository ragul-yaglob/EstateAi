import { NextRequest } from "next/server";
import { ServiceError, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { enforceWebhookRateLimit } from "@/server/security/rate-limit";

export const dynamic = "force-dynamic";

/**
 * External telephony webhooks (Exotel / Thunaivi / Asterisk ARI) stay explicitly locked
 * until real telecom provider contracts and credentials are verified and approved.
 */
export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  const rateLimited = await enforceWebhookRateLimit({
    channel: "voice",
    request,
    requestId: meta.requestId,
  });
  if (rateLimited) return rateLimited;

  return handleApiError(
    new ServiceError(
      "PROVIDER_DISABLED_UNVERIFIED",
      "External telephony webhooks are disabled; only SIMULATED voice mode is enabled.",
      400
    ),
    meta.requestId,
    { ipAddress: meta.ipAddress, path: request.nextUrl.pathname }
  );
}
