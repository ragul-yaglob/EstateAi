import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { globalVoiceDndSchema } from "@/server/validation/voice";
import {
  addGlobalVoiceDnd,
  listGlobalVoiceDnds,
  removeGlobalVoiceDnd,
} from "@/server/services/voice.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid global DND ID.");

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const items = await listGlobalVoiceDnds(ctx);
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
    const input = globalVoiceDndSchema.parse(body);
    const entry = await addGlobalVoiceDnd(ctx, input, meta.ipAddress);
    return apiSuccess({ entry }, { status: 201, requestId: meta.requestId });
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
    const result = await removeGlobalVoiceDnd(ctx, id, meta.ipAddress);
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
