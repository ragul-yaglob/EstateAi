import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { CampaignAnalyticsWorkspace } from "@/app/console/campaigns/analytics/campaign-analytics-workspace";
import { cookies } from "next/headers";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";

export const dynamic = "force-dynamic";

export default async function CampaignAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) redirect("/login");
  if (!hasPermission(ctx.role, "campaigns:manage") || !hasPermission(ctx.role, "reports:read")) {
    redirect("/console");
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
        <PageHeader breadcrumb="Analytics" title="Campaign Analytics" />
        {ctx.role === "SUPER_ADMIN" && (
          <div className="mb-4 flex justify-end">
            <TenantSelector
              tenants={tenantContext.tenantOptions}
              selectedCompanyId={null}
              basePath="/console/campaigns/analytics"
            />
          </div>
        )}
        <ErrorBanner title="Tenant Required" message="Select a tenant to view campaign analytics." />
      </div>
    );
  }

  return (
    <CampaignAnalyticsWorkspace
      companyId={companyId}
      isSuperAdmin={ctx.role === "SUPER_ADMIN"}
    />
  );
}
