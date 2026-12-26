import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import {
  deletePropertyImage,
  getPropertyImage,
} from "@/server/services/property.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid();

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ propertyId: string; mediaId: string }> }
) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await requireAuth(request);
    const { propertyId, mediaId } = await context.params;
    const media = await getPropertyImage(
      ctx,
      uuidSchema.parse(propertyId),
      uuidSchema.parse(mediaId),
      request.nextUrl.searchParams.get("companyId") ?? undefined
    );
    return new NextResponse(new Uint8Array(media.imageBytes), {
      headers: {
        "Content-Type": media.contentType,
        "Content-Length": String(media.imageBytes.length),
        "Content-Disposition": "inline",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-site",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      path: request.nextUrl.pathname,
      ipAddress: meta.ipAddress,
    });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ propertyId: string; mediaId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const { propertyId, mediaId } = await context.params;
    const result = await deletePropertyImage(
      ctx,
      uuidSchema.parse(propertyId),
      uuidSchema.parse(mediaId),
      meta.ipAddress,
      request.nextUrl.searchParams.get("companyId") ?? undefined
    );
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
