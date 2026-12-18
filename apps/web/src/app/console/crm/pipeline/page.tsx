import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import { getPipelineOverview } from "@/server/services/lead.service";
import { pipelineQuerySchema } from "@/server/validation/crm";
import { PipelineBoard } from "@/app/console/crm/pipeline/pipeline-board";

export const dynamic = "force-dynamic";

export default async function CrmPipelinePage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied) {
    return (
      <div>
        <PageHeader breadcrumb="CRM" title="Lead Pipeline" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${resolved.role}) cannot access the CRM pipeline.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;
  const query = pipelineQuerySchema.parse({
    companyId: pageCtx.isSuperAdmin ? pageCtx.companyId : undefined,
  });
  const pipeline = await getPipelineOverview(pageCtx.ctx, query);

  return (
    <PipelineBoard
      initialStages={pipeline.stages.map((stage) => ({
        ...stage,
        leads: stage.leads.map((lead) => ({
          ...lead,
          budgetMin: lead.budgetMin ? lead.budgetMin.toString() : null,
          budgetMax: lead.budgetMax ? lead.budgetMax.toString() : null,
          nextFollowUpAt: lead.nextFollowUpAt ? lead.nextFollowUpAt.toISOString() : null,
          createdAt: lead.createdAt.toISOString(),
        })),
      }))}
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      isSalesRep={pageCtx.isSalesRep}
      canReassign={pageCtx.canReassign}
      tenantOptions={pageCtx.tenantOptions}
      salesTeam={pageCtx.salesTeam}
    />
  );
}
