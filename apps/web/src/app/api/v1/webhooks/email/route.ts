import { NextRequest } from "next/server";
import { ingestSignedEmailWebhook } from "@/server/services/email.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const rawBody = await request.text();
    const signatureHeader = request.headers.get("x-email-signature");
    const companyIdQuery = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const result = await ingestSignedEmailWebhook(rawBody, signatureHeader, companyIdQuery);
    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
