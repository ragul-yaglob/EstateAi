import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { updateCustomerSchema } from "@/server/validation/crm";
import { getCustomerById, updateCustomer } from "@/server/services/customer.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid customer ID.");

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ customerId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;

  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const { customerId } = await context.params;
    const parsedId = uuidSchema.parse(customerId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const customer = await getCustomerById(ctx, parsedId, companyId);

    return apiSuccess({ customer }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ customerId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;

  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const { customerId } = await context.params;
    const parsedId = uuidSchema.parse(customerId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const body = await request.json();
    const input = updateCustomerSchema.parse(body);
    const customer = await updateCustomer(ctx, parsedId, input, meta.ipAddress, companyId);

    return apiSuccess({ customer }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
