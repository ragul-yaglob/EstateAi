import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { listPlatformTenants } from "@/server/services/platform-tenant.service";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { PlatformTenantsWorkspace } from "@/app/console/tenants/platform-tenants-workspace";

export const dynamic = "force-dynamic";

export default async function PlatformTenantsPage() {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "platform:tenants:manage")) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="Platform Tenants"
          description="Global tenant provisioning, plan governance, and suspension controls."
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot access platform tenant administration.`}
        />
      </div>
    );
  }

  const initial = await listPlatformTenants(ctx, { page: 1, pageSize: 25 });

  return (
    <PlatformTenantsWorkspace
      initialItems={initial.items.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      }))}
      initialTotal={initial.total}
      initialTotalPages={initial.totalPages}
      initialSummary={initial.summary}
    />
  );
}
