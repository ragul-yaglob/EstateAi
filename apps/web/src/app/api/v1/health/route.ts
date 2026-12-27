import { NextRequest } from "next/server";
import { apiSuccess, getRequestMeta } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

/**
 * Shallow public liveness probe.
 * Does not expose internal database or AI dependency topology publicly.
 * Use GET /api/v1/ready for deep dependency readiness.
 */
export async function GET(request: NextRequest) {
  const { requestId } = getRequestMeta(request);
  return apiSuccess(
    {
      service: "estateai-web",
      status: "ok",
      timestamp: new Date().toISOString(),
    },
    { status: 200, requestId }
  );
}
