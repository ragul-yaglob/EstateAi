import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { runInTenantTransaction } from "@/server/db/prisma";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { CampaignsWorkspace } from "@/app/console/campaigns/campaigns-workspace";
import { cookies } from "next/headers";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";

export const dynamic = "force-dynamic";

export default async function CampaignsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "campaigns:manage")) {
    return (
      <div>
        <PageHeader breadcrumb="Automation & Channels" title="Campaigns" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot manage campaigns.`}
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
  const companyId = tenantContext.selectedCompanyId;
  if (!companyId) {
    return (
      <div>
        <PageHeader breadcrumb="Automation & Channels" title="Campaigns" />
        {ctx.role === "SUPER_ADMIN" && (
          <div className="mb-4 flex justify-end">
            <TenantSelector
              tenants={tenantContext.tenantOptions}
              selectedCompanyId={null}
              basePath="/console/campaigns"
            />
          </div>
        )}
        <ErrorBanner title="Tenant Required" message="Select a tenant to view and manage campaigns." />
      </div>
    );
  }

  const company = await runInTenantTransaction(companyId, isSuperAdmin, async (tx) => {
    return tx.company.findUnique({
      where: { id: companyId },
      select: { name: true, timezone: true },
    });
  });

  return (
    <CampaignsWorkspace
      companyId={companyId}
      companyName={company?.name ?? ctx.companyName ?? "EstateAI Tenant"}
      defaultTimezone={company?.timezone ?? "Asia/Kolkata"}
      role={ctx.role}
      isSuperAdmin={isSuperAdmin}
    />
  );
}
