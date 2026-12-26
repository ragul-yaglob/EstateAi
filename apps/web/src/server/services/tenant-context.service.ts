import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext, AuthorizationError, assertSameTenant } from "@/server/security/rbac";
import { ServiceError } from "@/server/http/api-response";

export interface TenantOption {
  id: string;
  name: string;
  slug: string;
}

export const TENANT_SELECTION_COOKIE = "estateai_selected_tenant";

export async function listAuthorizedTenants(ctx: AuthContext): Promise<TenantOption[]> {
  if (ctx.role !== "SUPER_ADMIN") {
    const companyId = ctx.companyId;
    if (!companyId) return [];
    const company = await runInTenantTransaction(companyId, false, (tx) =>
      tx.company.findUnique({
        where: { id: companyId },
        select: { id: true, name: true, slug: true },
      })
    );
    return company ? [company] : [];
  }

  return prisma.company.findMany({
    orderBy: { name: "asc" },
    take: 50,
    select: { id: true, name: true, slug: true },
  });
}

export async function resolveSelectedTenant(
  ctx: AuthContext,
  requestedCompanyId?: string,
  cookieCompanyId?: string
): Promise<{ tenantOptions: TenantOption[]; selectedCompanyId: string | null }> {
  const tenantOptions = await listAuthorizedTenants(ctx);

  if (ctx.role !== "SUPER_ADMIN") {
    const boundCompanyId = ctx.companyId;
    if (!boundCompanyId) return { tenantOptions: [], selectedCompanyId: null };
    if (requestedCompanyId && requestedCompanyId !== boundCompanyId) {
      throw new AuthorizationError(
        "Cross-tenant selection is prohibited.",
        "FORBIDDEN_TENANT_MISMATCH",
        403
      );
    }
    const authorized = tenantOptions.find((tenant) => tenant.id === boundCompanyId);
    return {
      tenantOptions: authorized ? tenantOptions : [],
      selectedCompanyId: authorized ? boundCompanyId : null,
    };
  }

  const candidate = requestedCompanyId ?? cookieCompanyId ?? null;
  if (!candidate) return { tenantOptions, selectedCompanyId: null };
  const authorized = tenantOptions.find((tenant) => tenant.id === candidate);
  if (!authorized) {
    if (!requestedCompanyId && cookieCompanyId) {
      return { tenantOptions, selectedCompanyId: null };
    }
    throw new ServiceError(
      "TENANT_NOT_AUTHORIZED",
      "The selected tenant is unavailable or unauthorized.",
      403
    );
  }
  return { tenantOptions, selectedCompanyId: authorized.id };
}

export function validateTenantBoundCompany(ctx: AuthContext, targetCompanyId?: string): string {
  return assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);
}
