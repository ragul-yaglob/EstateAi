import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import { listLeads } from "@/server/services/lead.service";
import { leadListQuerySchema } from "@/server/validation/crm";
import { LeadsWorkspace } from "@/app/console/crm/leads/leads-workspace";

export const dynamic = "force-dynamic";

export default async function CrmLeadsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied) {
    return (
      <div>
        <PageHeader
          breadcrumb="CRM"
          title="Leads"
          description="Lead capture, qualification, requirements, and assignment."
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${resolved.role}) or workspace configuration cannot access CRM leads.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;
  const initialQuery = leadListQuerySchema.parse({
    companyId: pageCtx.isSuperAdmin ? pageCtx.companyId : undefined,
    page: 1,
    pageSize: 20,
  });
  const initialLeads = await listLeads(pageCtx.ctx, initialQuery);

  return (
    <LeadsWorkspace
      initialItems={initialLeads.items.map((item) => ({
        ...item,
        budgetMin: item.budgetMin ? item.budgetMin.toString() : null,
        budgetMax: item.budgetMax ? item.budgetMax.toString() : null,
        nextFollowUpAt: item.nextFollowUpAt ? item.nextFollowUpAt.toISOString() : null,
        archivedAt: item.archivedAt ? item.archivedAt.toISOString() : null,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      }))}
      initialTotal={initialLeads.total}
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      isSalesRep={pageCtx.isSalesRep}
      canReassign={pageCtx.canReassign}
      tenantOptions={pageCtx.tenantOptions}
      salesTeam={pageCtx.salesTeam}
      properties={pageCtx.properties}
    />
  );
}
