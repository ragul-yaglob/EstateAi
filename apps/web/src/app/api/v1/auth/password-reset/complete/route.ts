import { NextRequest } from "next/server";
import { completePasswordResetSchema } from "@/server/validation/auth";
import { completePasswordReset } from "@/server/services/auth.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const body = await request.json();
    const input = completePasswordResetSchema.parse(body);
    await completePasswordReset(input, {
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    const response = apiSuccess({ reset: true }, { requestId: meta.requestId });
    response.headers.set("Cache-Control", "no-store, private");
    return response;
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
