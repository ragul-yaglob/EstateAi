import { NextRequest } from "next/server";
import { processSignedUnsubscribeToken } from "@/server/services/email.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const token = request.nextUrl.searchParams.get("token") ?? "";
    const result = await processSignedUnsubscribeToken(token, meta.ipAddress);
    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
