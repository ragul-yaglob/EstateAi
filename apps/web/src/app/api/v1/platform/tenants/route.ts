import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import {
  createPlatformTenant,
  listPlatformTenants,
  listPlatformTenantsQuerySchema,
} from "@/server/services/platform-tenant.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listPlatformTenantsQuerySchema.parse(sp);
    const result = await listPlatformTenants(ctx, query);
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

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const body = await request.json().catch(() => ({}));
    const tenant = await createPlatformTenant(ctx, body, meta.ipAddress);
    return apiSuccess({ tenant }, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
