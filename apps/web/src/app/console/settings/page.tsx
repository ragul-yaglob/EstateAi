import { redirect } from "next/navigation";
import { runInTenantTransaction } from "@/server/db/prisma";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { CompanySettingsForm } from "@/app/console/settings/company-settings-form";
import { cookies } from "next/headers";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";

export const dynamic = "force-dynamic";

export default async function CompanySettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "company:settings:write")) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="Company Settings"
          description="Workspace configuration, locale, and tenant metadata."
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot modify company settings.`}
        />
      </div>
    );
  }

  const cookieStore = await cookies();
  const sp = await searchParams;
  const tenantContext = await resolveSelectedTenant(
    ctx,
    sp.companyId,
    cookieStore.get(TENANT_SELECTION_COOKIE)?.value
  );
  const companyId = tenantContext.selectedCompanyId;
  if (!companyId) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="Company Settings"
          actions={
            ctx.role === "SUPER_ADMIN" ? (
              <TenantSelector tenants={tenantContext.tenantOptions} selectedCompanyId={null} basePath="/console/settings" />
            ) : undefined
          }
        />
        <ErrorBanner title="Tenant Required" message="Select a tenant to view and modify its settings." />
      </div>
    );
  }

  const company = await runInTenantTransaction(
    companyId,
    ctx.role === "SUPER_ADMIN",
    (tx) =>
      tx.company.findUnique({
        where: { id: companyId },
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          planTier: true,
          timezone: true,
          currency: true,
        },
      })
  );

  if (!company) {
    return (
      <ErrorBanner title="Tenant Not Found" message="Unable to load company configuration." />
    );
  }

  return (
    <>
      {ctx.role === "SUPER_ADMIN" && (
        <div className="mb-4 flex justify-end">
          <TenantSelector
            tenants={tenantContext.tenantOptions}
            selectedCompanyId={companyId}
            basePath="/console/settings"
          />
        </div>
      )}
      <CompanySettingsForm
        company={company}
        companyId={companyId}
        isSuperAdmin={ctx.role === "SUPER_ADMIN"}
      />
    </>
  );
}
