import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { voiceConsentSchema } from "@/server/validation/voice";
import { updateLeadVoiceConsent } from "@/server/services/voice.service";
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
    const input = voiceConsentSchema.parse(body);
    const lead = await updateLeadVoiceConsent(ctx, input, meta.ipAddress);
    return apiSuccess({ lead }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
