import { NextRequest } from "next/server";
import { runInTenantTransaction } from "@/server/db/prisma";
import { requireAuth } from "@/server/security/session";
import { resolveCrmScope } from "@/server/services/crm-helpers";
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

    const targetCompanyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const scope = resolveCrmScope(ctx, targetCompanyId);

    const data = await runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
      const [salesTeam, properties] = await Promise.all([
        tx.user.findMany({
          where: {
            companyId: scope.companyId,
            status: "ACTIVE",
            role: { in: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"] },
          },
          orderBy: { fullName: "asc" },
          select: { id: true, fullName: true, email: true, role: true },
        }),
        tx.property.findMany({
          where: { companyId: scope.companyId, status: { not: "INACTIVE" } },
          orderBy: { title: "asc" },
          take: 100,
          select: { id: true, title: true, location: true, propertyType: true, bhk: true, status: true },
        }),
      ]);

      return { salesTeam, properties };
    });

    return apiSuccess(data, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
