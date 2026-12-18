import { redirect } from "next/navigation";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { getAuthContextFromCookies } from "@/server/security/session";
import { AuthContext, hasPermission } from "@/server/security/rbac";

export interface CrmPageContext {
  ctx: AuthContext;
  companyId: string;
  isSuperAdmin: boolean;
  isSalesRep: boolean;
  canReassign: boolean;
  canManageCustomers: boolean;
  tenantOptions: Array<{ id: string; name: string; slug: string }>;
  salesTeam: Array<{ id: string; fullName: string; email: string; role: string }>;
  properties: Array<{
    id: string;
    title: string;
    location: string;
    propertyType: string;
    bhk: number | null;
    status: string;
  }>;
}

export async function resolveCrmPageContext(
  requestedCompanyId?: string
): Promise<{ accessDenied: true; role: string } | { accessDenied: false; data: CrmPageContext }> {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "leads:write")) {
    return { accessDenied: true, role: ctx.role };
  }

  let tenantOptions: Array<{ id: string; name: string; slug: string }> = [];
  let companyId = ctx.companyId ?? "";

  if (ctx.role === "SUPER_ADMIN") {
    tenantOptions = await prisma.company.findMany({
      orderBy: { name: "asc" },
      take: 50,
      select: { id: true, name: true, slug: true },
    });
    companyId = requestedCompanyId ?? tenantOptions[0]?.id ?? "";
  }

  if (!companyId) {
    return { accessDenied: true, role: ctx.role };
  }

  const meta = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [salesTeam, properties] = await Promise.all([
      tx.user.findMany({
        where: {
          companyId,
          status: "ACTIVE",
          role: { in: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"] },
        },
        orderBy: { fullName: "asc" },
        select: { id: true, fullName: true, email: true, role: true },
      }),
      tx.property.findMany({
        where: { companyId, status: { not: "INACTIVE" } },
        orderBy: { title: "asc" },
        take: 100,
        select: { id: true, title: true, location: true, propertyType: true, bhk: true, status: true },
      }),
    ]);
    return { salesTeam, properties };
  });

  return {
    accessDenied: false,
    data: {
      ctx,
      companyId,
      isSuperAdmin: ctx.role === "SUPER_ADMIN",
      isSalesRep: ctx.role === "SALES_REP",
      canReassign: hasPermission(ctx.role, "leads:read:all"),
      canManageCustomers: hasPermission(ctx.role, "leads:read:all"),
      tenantOptions,
      salesTeam: meta.salesTeam,
      properties: meta.properties,
    },
  };
}
