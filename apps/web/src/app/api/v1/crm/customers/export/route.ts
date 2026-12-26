import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { customerListQuerySchema } from "@/server/validation/crm";
import { exportCustomersCsv } from "@/server/services/customer-export.service";
import { getRequestMeta, handleApiError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let companyId: string | null = null;
  let actorUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    companyId = ctx.companyId;
    actorUserId = ctx.userId;
    const params = request.nextUrl.searchParams;
    const query = customerListQuerySchema.parse({
      companyId: params.get("companyId") ?? undefined,
      search: params.get("search") ?? undefined,
      includeArchived: params.get("includeArchived") ?? undefined,
      page: 1,
      pageSize: 50,
    });
    const result = await exportCustomersCsv(ctx, query);
    return new Response(result.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="estateai-customers.csv"',
        "Cache-Control": "no-store, private",
        "X-Exported-Count": String(result.exportedCount),
        "X-Export-Truncated": result.truncated ? "true" : "false",
        "X-Request-Id": meta.requestId,
      },
    });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId,
      actorUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
