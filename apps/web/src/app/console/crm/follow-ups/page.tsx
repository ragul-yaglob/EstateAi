import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import { listFollowUps } from "@/server/services/followup.service";
import { listLeads } from "@/server/services/lead.service";
import { followUpListQuerySchema, leadListQuerySchema } from "@/server/validation/crm";
import { FollowUpsWorkspace } from "@/app/console/crm/follow-ups/followups-workspace";

export const dynamic = "force-dynamic";

export default async function CrmFollowUpsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied) {
    return (
      <div>
        <PageHeader breadcrumb="CRM" title="Follow-ups" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${resolved.role}) cannot access CRM follow-ups.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;
  const [initial, leadsResult] = await Promise.all([
    listFollowUps(
      pageCtx.ctx,
      followUpListQuerySchema.parse({
        companyId: pageCtx.isSuperAdmin ? pageCtx.companyId : undefined,
        tab: "today",
        page: 1,
        pageSize: 20,
      })
    ),
    listLeads(
      pageCtx.ctx,
      leadListQuerySchema.parse({
        companyId: pageCtx.isSuperAdmin ? pageCtx.companyId : undefined,
        page: 1,
        pageSize: 50,
      })
    ),
  ]);

  return (
    <FollowUpsWorkspace
      initialItems={initial.items.map((item) => ({
        ...item,
        dueAt: item.dueAt.toISOString(),
        completedAt: item.completedAt ? item.completedAt.toISOString() : null,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      }))}
      initialCounts={initial.counts}
      initialTotal={initial.total}
      leadOptions={leadsResult.items.map((l) => ({
        id: l.id,
        fullName: l.fullName,
        phone: l.phone,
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
