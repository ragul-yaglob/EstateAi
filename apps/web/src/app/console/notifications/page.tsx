import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { listNotifications } from "@/server/services/notification.service";
import {
  resolveSelectedTenant,
  TENANT_SELECTION_COOKIE,
} from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { NotificationsWorkspace } from "@/app/console/notifications/notifications-workspace";

export const dynamic = "force-dynamic";

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "notifications:read")) {
    return (
      <div>
        <PageHeader breadcrumb="Overview" title="Notifications" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot access notifications.`}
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
          breadcrumb="Overview"
          title="Notifications"
          actions={
            ctx.role === "SUPER_ADMIN" ? (
              <TenantSelector
                tenants={tenantContext.tenantOptions}
                selectedCompanyId={null}
                basePath="/console/notifications"
              />
            ) : undefined
          }
        />
        <ErrorBanner
          title="Tenant Required"
          message="Select a tenant workspace to view notifications."
        />
      </div>
    );
  }

  const initial = await listNotifications(ctx, companyId, { page: 1, pageSize: 20 });

  return (
    <div className="space-y-4">
      {ctx.role === "SUPER_ADMIN" && (
        <div className="flex justify-end">
          <TenantSelector
            tenants={tenantContext.tenantOptions}
            selectedCompanyId={companyId}
            basePath="/console/notifications"
          />
        </div>
      )}
      <NotificationsWorkspace
        companyId={companyId}
        isSuperAdmin={ctx.role === "SUPER_ADMIN"}
        initialItems={initial.items.map((item) => ({
          ...item,
          availableAt: item.availableAt.toISOString(),
          readAt: item.readAt ? item.readAt.toISOString() : null,
          createdAt: item.createdAt.toISOString(),
        }))}
        initialTotal={initial.total}
        initialUnreadCount={initial.unreadCount}
      />
    </div>
  );
}
