import { redirect } from "next/navigation";
import { prisma } from "@/server/db/prisma";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { getDashboardMetrics } from "@/server/services/dashboard.service";
import { dashboardQuerySchema } from "@/server/validation/dashboard";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { DashboardView } from "@/app/console/dashboard/dashboard-view";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "reports:read")) {
    return (
      <div>
        <PageHeader
          breadcrumb="Overview"
          title="Executive Dashboard"
          description="Real-time CRM pipeline, automation, and property telemetry."
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your current role (${ctx.role}) does not have permission to view dashboard reports.`}
        />
      </div>
    );
  }

  const sp = await searchParams;

  let tenantOptions: Array<{ id: string; name: string; slug: string }> = [];
  let selectedCompanyId = ctx.companyId ?? undefined;

  if (ctx.role === "SUPER_ADMIN") {
    tenantOptions = await prisma.company.findMany({
      orderBy: { name: "asc" },
      take: 50,
      select: { id: true, name: true, slug: true },
    });
    selectedCompanyId = sp.companyId ?? tenantOptions[0]?.id;
  }

  if (!selectedCompanyId) {
    return (
      <div>
        <PageHeader
          breadcrumb="Overview"
          title="Executive Dashboard"
          description="Real-time CRM pipeline, automation, and property telemetry."
        />
        <ErrorBanner
          title="No Tenant Workspace Found"
          message="Create or select an active company tenant to view dashboard metrics."
        />
      </div>
    );
  }

  const initialQuery = dashboardQuerySchema.parse({
    preset: "30d",
    companyId: ctx.role === "SUPER_ADMIN" ? selectedCompanyId : undefined,
  });

  const initialData = await getDashboardMetrics(ctx, initialQuery);

  return (
    <DashboardView
      initialData={initialData}
      isSuperAdmin={ctx.role === "SUPER_ADMIN"}
      tenantOptions={tenantOptions}
    />
  );
}
