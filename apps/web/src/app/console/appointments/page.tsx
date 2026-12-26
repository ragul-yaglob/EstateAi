import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { runInTenantTransaction } from "@/server/db/prisma";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { AppointmentsWorkspace } from "@/app/console/appointments/appointments-workspace";
import { cookies } from "next/headers";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";

export const dynamic = "force-dynamic";

export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "leads:write")) {
    return (
      <div>
        <PageHeader breadcrumb="CRM" title="Appointments" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot access appointments.`}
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
        <PageHeader breadcrumb="CRM" title="Appointments" />
        {ctx.role === "SUPER_ADMIN" && (
          <div className="mb-4 flex justify-end">
            <TenantSelector
              tenants={tenantContext.tenantOptions}
              selectedCompanyId={null}
              basePath="/console/appointments"
            />
          </div>
        )}
        <ErrorBanner title="Tenant Required" message="Select a tenant to view appointments." />
      </div>
    );
  }

  const options = await runInTenantTransaction(companyId, isSuperAdmin, async (tx) => {
    const [company, team, leads, customers, properties] = await Promise.all([
      tx.company.findUnique({
        where: { id: companyId },
        select: { name: true, timezone: true },
      }),
      tx.user.findMany({
        where: { companyId, status: "ACTIVE" },
        orderBy: { fullName: "asc" },
        take: 100,
        select: { id: true, fullName: true, role: true },
      }),
      tx.lead.findMany({
        where: {
          companyId,
          archivedAt: null,
          ...(ctx.role === "SALES_REP" ? { assignedToUserId: ctx.userId } : {}),
        },
        orderBy: { updatedAt: "desc" },
        take: 100,
        select: { id: true, fullName: true },
      }),
      tx.customer.findMany({
        where: { companyId, archivedAt: null },
        orderBy: { updatedAt: "desc" },
        take: 100,
        select: { id: true, fullName: true },
      }),
      tx.property.findMany({
        where: { companyId, status: "AVAILABLE" },
        orderBy: { title: "asc" },
        take: 100,
        select: { id: true, title: true, location: true },
      }),
    ]);

    return {
      companyName: company?.name ?? ctx.companyName ?? "EstateAI Tenant",
      timezone: company?.timezone ?? "Asia/Kolkata",
      team,
      leads,
      customers,
      properties,
    };
  });

  return (
    <AppointmentsWorkspace
      companyId={companyId}
      companyName={options.companyName}
      defaultTimezone={options.timezone}
      currentUserId={ctx.userId}
      role={ctx.role}
      isSuperAdmin={isSuperAdmin}
      canReassign={ctx.role !== "SALES_REP"}
      team={options.team}
      leads={options.leads}
      customers={options.customers}
      properties={options.properties}
    />
  );
}
