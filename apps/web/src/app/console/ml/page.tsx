import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { MlWorkspace } from "@/app/console/ml/ml-workspace";
import { cookies } from "next/headers";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";

export const dynamic = "force-dynamic";

export default async function MlIntelligencePage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "ai_agents:assist")) {
    return (
      <div>
        <PageHeader
          breadcrumb="Automation & Channels"
          title="ML Intelligence"
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) does not have permission to access ML Intelligence.`}
        />
      </div>
    );
  }

  const sp = await searchParams;
  const isSuperAdmin = ctx.role === "SUPER_ADMIN";
  const cookieStore = await cookies();
  const tenantContext = await resolveSelectedTenant(
    ctx,
    sp.companyId,
    cookieStore.get(TENANT_SELECTION_COOKIE)?.value
  );
  const targetCompanyId = tenantContext.selectedCompanyId;
  if (!targetCompanyId) {
    return (
      <div>
        <PageHeader breadcrumb="Automation & Channels" title="ML Intelligence" />
        {isSuperAdmin && (
          <div className="mb-4 flex justify-end">
            <TenantSelector
              tenants={tenantContext.tenantOptions}
              selectedCompanyId={null}
              basePath="/console/ml"
            />
          </div>
        )}
        <ErrorBanner
          title="Tenant Required"
          message="Select a tenant to view ML monitoring and intelligence."
        />
      </div>
    );
  }

  return (
    <MlWorkspace
      companyId={targetCompanyId}
      companyName={ctx.companyName ?? "EstateAI Tenant"}
      role={ctx.role}
      canManage={hasPermission(ctx.role, "ai_agents:manage")}
      canInsights={hasPermission(ctx.role, "ai_agents:insights")}
      isSuperAdmin={isSuperAdmin}
    />
  );
}
