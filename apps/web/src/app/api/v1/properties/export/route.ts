import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/server/security/session";
import { getRequestMeta, handleApiError } from "@/server/http/api-response";
import {
  exportPropertiesCsv,
  propertyExportQuerySchema,
} from "@/server/services/property-export.service";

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
    const query = propertyExportQuerySchema.parse(sp);
    const exported = await exportPropertiesCsv(ctx, query);

    return new NextResponse(exported.csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="properties.csv"',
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
