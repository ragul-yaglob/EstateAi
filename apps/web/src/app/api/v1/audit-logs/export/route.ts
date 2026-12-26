import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/server/security/session";
import { exportAuditLogsCsv, listAuditLogsQuerySchema } from "@/server/services/audit.service";
import { getRequestMeta, handleApiError } from "@/server/http/api-response";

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
    const query = listAuditLogsQuerySchema.parse(sp);

    const exported = await exportAuditLogsCsv(ctx, query);
    return new NextResponse(exported.csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="audit-logs.csv"',
        "Cache-Control": "no-store, private",
        "X-Export-Truncated": String(exported.truncated),
      },
    });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
