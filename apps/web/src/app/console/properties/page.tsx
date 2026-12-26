import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { PropertiesWorkspace } from "@/app/console/properties/properties-workspace";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { cookies } from "next/headers";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";

export const dynamic = "force-dynamic";

export default async function PropertiesPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) redirect("/login");
  if (!hasPermission(ctx.role, "properties:read")) {
    return (
      <div>
        <PageHeader breadcrumb="CRM" title="Properties" />
        <ErrorBanner title="Access Restricted" message={`Your role (${ctx.role}) cannot view properties.`} />
      </div>
    );
  }

  const sp = await searchParams;
  const cookieStore = await cookies();
  const tenantContext = await resolveSelectedTenant(
    ctx,
    sp.companyId,
    cookieStore.get(TENANT_SELECTION_COOKIE)?.value
  );
  const companyId = tenantContext.selectedCompanyId;
  if (!companyId) {
    return (
      <div>
        <PageHeader breadcrumb="CRM" title="Properties" />
        {ctx.role === "SUPER_ADMIN" && (
          <div className="mb-4 flex justify-end">
            <TenantSelector
              tenants={tenantContext.tenantOptions}
              selectedCompanyId={null}
              basePath="/console/properties"
            />
          </div>
        )}
        <ErrorBanner title="Tenant Required" message="Select a tenant to view properties." />
      </div>
    );
  }

  return (
    <PropertiesWorkspace
      companyId={companyId}
      isSuperAdmin={ctx.role === "SUPER_ADMIN"}
      canWrite={hasPermission(ctx.role, "properties:write")}
    />
  );
}
