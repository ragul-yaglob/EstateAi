import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import { listCustomers } from "@/server/services/customer.service";
import { customerListQuerySchema } from "@/server/validation/crm";
import { CustomersWorkspace } from "@/app/console/crm/customers/customers-workspace";

export const dynamic = "force-dynamic";

export default async function CrmCustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied) {
    return (
      <div>
        <PageHeader breadcrumb="CRM" title="Customers" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${resolved.role}) cannot access CRM customers.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;
  const initial = await listCustomers(
    pageCtx.ctx,
    customerListQuerySchema.parse({
      companyId: pageCtx.isSuperAdmin ? pageCtx.companyId : undefined,
      page: 1,
      pageSize: 20,
    })
  );

  return (
    <CustomersWorkspace
      initialItems={initial.items.map((c) => ({
        ...c,
        budgetMin: c.budgetMin ? c.budgetMin.toString() : null,
        budgetMax: c.budgetMax ? c.budgetMax.toString() : null,
        archivedAt: c.archivedAt ? c.archivedAt.toISOString() : null,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      }))}
      initialTotal={initial.total}
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      canManageCustomers={pageCtx.canManageCustomers}
      tenantOptions={pageCtx.tenantOptions}
    />
  );
}
