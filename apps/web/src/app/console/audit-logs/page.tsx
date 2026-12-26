import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { listAuditLogs } from "@/server/services/audit.service";
import {
  resolveSelectedTenant,
  TENANT_SELECTION_COOKIE,
} from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { AuditLogViewer } from "@/app/console/audit-logs/audit-log-viewer";

export const dynamic = "force-dynamic";

export default async function AuditLogsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "audit_logs:read")) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="Audit Logs"
          description="Immutable security and tenant mutation trail."
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot access tenant security audit logs.`}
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
          title="Audit Logs"
          description="Immutable security and tenant mutation trail."
          actions={
            ctx.role === "SUPER_ADMIN" ? (
              <TenantSelector
                tenants={tenantContext.tenantOptions}
                selectedCompanyId={null}
                basePath="/console/audit-logs"
              />
            ) : undefined
          }
        />
        <ErrorBanner
          title="Tenant Required"
          message="Select a tenant workspace to inspect its audit logs."
        />
      </div>
    );
  }

  const initial = await listAuditLogs(ctx, { companyId, page: 1, pageSize: 25 });

  return (
    <div className="space-y-4">
      {ctx.role === "SUPER_ADMIN" && (
        <div className="flex justify-end">
          <TenantSelector
            tenants={tenantContext.tenantOptions}
            selectedCompanyId={companyId}
            basePath="/console/audit-logs"
          />
        </div>
      )}
      <AuditLogViewer
        companyId={companyId}
        isSuperAdmin={ctx.role === "SUPER_ADMIN"}
        initialItems={initial.items.map((item) => ({
          id: item.id,
          action: item.action,
          resourceType: item.resourceType,
          resourceId: item.resourceId,
          ipAddress: item.ipAddress,
          createdAt: item.createdAt.toISOString(),
          actorUser: item.actorUser,
        }))}
        initialTotal={initial.total}
      />
    </div>
  );
}
