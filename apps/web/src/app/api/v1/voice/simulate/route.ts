import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { simulateInboundVoiceSchema } from "@/server/validation/voice";
import { simulateInboundVoiceCall } from "@/server/services/voice.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const body = await request.json();
    const input = simulateInboundVoiceSchema.parse(body);
    const call = await simulateInboundVoiceCall(ctx, input, meta.ipAddress);
    return apiSuccess({ call }, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
