import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import {
  resolveSelectedTenant,
  TENANT_SELECTION_COOKIE,
} from "@/server/services/tenant-context.service";
import { getOperationalReliabilityOverview } from "@/server/services/system-reliability.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { OperationsWorkspace } from "@/app/console/operations/operations-workspace";

export const dynamic = "force-dynamic";

export default async function OperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (ctx.role !== "SUPER_ADMIN" && !hasPermission(ctx.role, "workflows:manage")) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="System Reliability"
          description="Operational health, worker heartbeats, and safe lease recovery."
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot access operational reliability controls.`}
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

  const initialOverview = await getOperationalReliabilityOverview(ctx, companyId ?? undefined);

  return (
    <div className="space-y-4">
      {ctx.role === "SUPER_ADMIN" && (
        <div className="flex justify-end">
          <TenantSelector
            tenants={tenantContext.tenantOptions}
            selectedCompanyId={companyId}
            basePath="/console/operations"
          />
        </div>
      )}
      <OperationsWorkspace
        companyId={companyId}
        isSuperAdmin={ctx.role === "SUPER_ADMIN"}
        initialOverview={initialOverview}
      />
    </div>
  );
}
