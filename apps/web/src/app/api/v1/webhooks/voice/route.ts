import { NextRequest } from "next/server";
import { ServiceError, getRequestMeta, handleApiError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

/**
 * External telephony webhooks (Thunaivi / Asterisk ARI) stay explicitly locked
 * until real telecom provider contracts and credentials are verified and approved.
 */
export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  return handleApiError(
    new ServiceError(
      "PROVIDER_DISABLED_UNVERIFIED",
      "External telephony webhooks are disabled; only SIMULATED voice mode is enabled in Stage 6.",
      400
    ),
    meta.requestId,
    { ipAddress: meta.ipAddress, path: request.nextUrl.pathname }
  );
}
