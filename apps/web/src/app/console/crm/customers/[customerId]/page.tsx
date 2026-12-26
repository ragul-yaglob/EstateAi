import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import { getCustomerById } from "@/server/services/customer.service";
import { ServiceError } from "@/server/http/api-response";
import { CustomerDetailView } from "@/app/console/crm/customers/[customerId]/customer-detail-view";

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ customerId: string }>;
  searchParams: Promise<{ companyId?: string }>;
}) {
  const { customerId } = await params;
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied) {
    return (
      <div>
        <PageHeader breadcrumb="CRM / Customers" title="Customer Profile" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${resolved.role}) cannot access this customer.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;

  let customer;
  try {
    customer = await getCustomerById(
      pageCtx.ctx,
      customerId,
      pageCtx.isSuperAdmin ? pageCtx.companyId : undefined
    );
  } catch (err) {
    if (err instanceof ServiceError && err.statusCode === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <CustomerDetailView
      initialCustomer={{
        id: customer.id,
        fullName: customer.fullName,
        email: customer.email,
        phone: customer.phone,
        companyName: customer.companyName,
        address: customer.address,
        preferredLocation: customer.preferredLocation,
        budgetMin: customer.budgetMin ? customer.budgetMin.toString() : null,
        budgetMax: customer.budgetMax ? customer.budgetMax.toString() : null,
        notes: customer.notes,
        archivedAt: customer.archivedAt?.toISOString() ?? null,
        createdAt: customer.createdAt.toISOString(),
        leads: customer.leads.map((l) => ({
          id: l.id,
          fullName: l.fullName,
          status: l.status,
          source: l.source,
          createdAt: l.createdAt.toISOString(),
          assignedToUser: l.assignedToUser,
          propertyInterests: l.propertyInterests.map((pi) => pi.property),
        })),
        followUps: customer.followUps.map((f) => ({
          id: f.id,
          title: f.title,
          followUpType: f.followUpType,
          status: f.status,
          dueAt: f.dueAt.toISOString(),
          outcome: f.outcome,
          lead: f.lead,
          assignedToUser: f.assignedToUser,
        })),
        leadActivities: customer.leadActivities.map((a) => ({
          id: a.id,
          activityType: a.activityType,
          summary: a.summary,
          createdAt: a.createdAt.toISOString(),
          actorUser: a.actorUser,
        })),
      }}
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      canManageCustomers={pageCtx.canManageCustomers}
    />
  );
}
