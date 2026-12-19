import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { requirePermission } from "@/server/security/rbac";
import { voiceProviderConfigSchema } from "@/server/validation/voice";
import {
  getVoiceProviderConfig,
  saveVoiceProviderConfig,
} from "@/server/services/voice.service";
import { SimulatedVoiceProvider } from "@/server/voice/provider";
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
    const config = await getVoiceProviderConfig(ctx, companyId);
    return apiSuccess({ config }, { requestId: meta.requestId });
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
    const input = voiceProviderConfigSchema.parse(body);
    const config = await saveVoiceProviderConfig(ctx, input, meta.ipAddress);
    return apiSuccess({ config }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    requirePermission(ctx, "integrations:manage");

    const sim = new SimulatedVoiceProvider();
    const result = await sim.testConnection();
    return apiSuccess({ mode: sim.mode, ...result }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
