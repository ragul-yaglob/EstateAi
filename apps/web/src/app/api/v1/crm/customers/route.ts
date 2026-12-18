import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { createCustomerSchema, customerListQuerySchema } from "@/server/validation/crm";
import { createCustomer, listCustomers } from "@/server/services/customer.service";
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

    const sp = request.nextUrl.searchParams;
    const query = customerListQuerySchema.parse({
      companyId: sp.get("companyId") ?? undefined,
      search: sp.get("search") ?? undefined,
      includeArchived: sp.get("includeArchived") ?? undefined,
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
    });

    const result = await listCustomers(ctx, query);
    return apiSuccess(
      { items: result.items, roleScope: result.scope.isSalesRep ? "OWN_RECORDS" : "COMPANY" },
      {
        requestId: meta.requestId,
        meta: { page: result.page, pageSize: result.pageSize, total: result.total },
      }
    );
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
    const input = createCustomerSchema.parse(body);
    const customer = await createCustomer(ctx, input, meta.ipAddress);

    return apiSuccess({ customer }, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
