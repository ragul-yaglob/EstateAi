import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { voiceOptOutSchema } from "@/server/validation/voice";
import {
  addVoiceOptOut,
  listVoiceOptOuts,
  removeVoiceOptOut,
} from "@/server/services/voice.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid opt-out ID.");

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
    const items = await listVoiceOptOuts(ctx, companyId);
    return apiSuccess({ items }, { requestId: meta.requestId });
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

    const body = await request.json();
    const input = voiceOptOutSchema.parse(body);
    const optOut = await addVoiceOptOut(ctx, input, meta.ipAddress);
    return apiSuccess({ optOut }, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}

export async function DELETE(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const id = uuidSchema.parse(request.nextUrl.searchParams.get("id"));
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const result = await removeVoiceOptOut(ctx, id, meta.ipAddress, companyId);
    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
