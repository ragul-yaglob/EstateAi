import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { voiceAgentSettingsSchema } from "@/server/validation/voice";
import { getVoiceAgentSettings, saveVoiceAgentSettings } from "@/server/services/voice.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const settings = await getVoiceAgentSettings(ctx, companyId);
    return apiSuccess({ settings }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}

export async function PUT(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const body = await request.json();
    const input = voiceAgentSettingsSchema.parse(body);
    const settings = await saveVoiceAgentSettings(ctx, input, meta.ipAddress);
    return apiSuccess({ settings }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
