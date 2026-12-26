import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { getRequestMeta, handleApiError, apiSuccess } from "@/server/http/api-response";
import { prisma } from "@/server/db/prisma";
import { TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { AuthorizationError } from "@/server/security/rbac";

const schema = z.object({ companyId: z.string().uuid().nullable() });

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const body = schema.parse(await request.json());

    if (ctx.role !== "SUPER_ADMIN") {
      if (body.companyId && body.companyId !== ctx.companyId) {
        return handleApiError(
          new AuthorizationError("Cross-tenant selection is forbidden.", "FORBIDDEN_TENANT_MISMATCH", 403),
          meta.requestId,
          {
            companyId: ctxCompanyId,
            actorUserId: ctxUserId,
            ipAddress: meta.ipAddress,
            path: request.nextUrl.pathname,
          }
        );
      }
      const companyId = ctx.companyId;
      return apiSuccess({ companyId }, { requestId: meta.requestId });
    }

    if (body.companyId) {
      const company = await prisma.company.findUnique({
        where: { id: body.companyId },
        select: { id: true, name: true, slug: true },
      });
      if (!company) {
        return handleApiError(
          new AuthorizationError("Tenant not found or unauthorized.", "TENANT_NOT_AUTHORIZED", 403),
          meta.requestId,
          {
            companyId: ctxCompanyId,
            actorUserId: ctxUserId,
            ipAddress: meta.ipAddress,
            path: request.nextUrl.pathname,
          }
        );
      }
    }

    const response = NextResponse.json({
      ok: true,
      data: { companyId: body.companyId },
    });
    if (body.companyId) {
      response.cookies.set(TENANT_SELECTION_COOKIE, body.companyId, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NEXT_PUBLIC_APP_URL?.startsWith("https://") ?? false,
        path: "/",
        maxAge: 60 * 60 * 24 * 30,
      });
    } else {
      response.cookies.set(TENANT_SELECTION_COOKIE, "", { path: "/", maxAge: 0 });
    }
    return response;
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      path: request.nextUrl.pathname,
    });
  }
}
