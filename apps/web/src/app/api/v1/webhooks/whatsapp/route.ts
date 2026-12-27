import { NextRequest, NextResponse } from "next/server";
import {
  ingestSignedMetaWebhook,
  verifyWebhookChallenge,
} from "@/server/services/whatsapp.service";
import { enforceWebhookRateLimit } from "@/server/security/rate-limit";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const rateLimited = await enforceWebhookRateLimit({
      channel: "whatsapp",
      request,
      requestId: meta.requestId,
    });
    if (rateLimited) return rateLimited;

    const sp = request.nextUrl.searchParams;
    const challenge = await verifyWebhookChallenge({
      mode: sp.get("hub.mode"),
      token: sp.get("hub.verify_token"),
      challenge: sp.get("hub.challenge"),
    });
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const rateLimited = await enforceWebhookRateLimit({
      channel: "whatsapp",
      request,
      requestId: meta.requestId,
    });
    if (rateLimited) return rateLimited;

    const rawBody = await request.text();
    const signatureHeader = request.headers.get("x-hub-signature-256");
    const result = await ingestSignedMetaWebhook(rawBody, signatureHeader);
    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
