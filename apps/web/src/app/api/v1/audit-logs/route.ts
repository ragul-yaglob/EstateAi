import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { listAuditLogs } from "@/server/services/audit.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await requireAuth(request);
    const page = Number(request.nextUrl.searchParams.get("page") ?? "1");
    const pageSize = Number(request.nextUrl.searchParams.get("pageSize") ?? "25");
    const action = request.nextUrl.searchParams.get("action") ?? undefined;
    const targetCompanyId = request.nextUrl.searchParams.get("companyId") ?? undefined;

    const result = await listAuditLogs(ctx, { page, pageSize, action, targetCompanyId });
    return apiSuccess(
      { items: result.items },
      {
        requestId: meta.requestId,
        meta: { page: result.page, pageSize: result.pageSize, total: result.total },
      }
    );
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
