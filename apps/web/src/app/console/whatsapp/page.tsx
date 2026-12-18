import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { hasPermission } from "@/server/security/rbac";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import {
  getWhatsAppConfig,
  listConversations,
  listWhatsAppTemplates,
} from "@/server/services/whatsapp.service";
import { conversationListQuerySchema } from "@/server/validation/whatsapp";
import { WhatsAppWorkspace } from "@/app/console/whatsapp/whatsapp-workspace";

export const dynamic = "force-dynamic";

export default async function WhatsAppPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied) {
    return (
      <div>
        <PageHeader breadcrumb="Automation & Channels" title="WhatsApp Automation" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${resolved.role}) cannot access WhatsApp automation.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;
  const scopedCompanyParam = pageCtx.isSuperAdmin ? pageCtx.companyId : undefined;

  const [config, conversationsRes, templates] = await Promise.all([
    getWhatsAppConfig(pageCtx.ctx, scopedCompanyParam),
    listConversations(
      pageCtx.ctx,
      conversationListQuerySchema.parse({
        companyId: scopedCompanyParam,
        page: 1,
        pageSize: 25,
      })
    ),
    listWhatsAppTemplates(pageCtx.ctx, scopedCompanyParam),
  ]);

  return (
    <WhatsAppWorkspace
      initialConfig={config}
      initialConversations={conversationsRes.items.map((c) => ({
        ...c,
        lastCustomerMessageAt: c.lastCustomerMessageAt
          ? c.lastCustomerMessageAt.toISOString()
          : null,
        lastMessageAt: c.lastMessageAt ? c.lastMessageAt.toISOString() : null,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
        lead: c.lead
          ? {
              ...c.lead,
              budgetMax: c.lead.budgetMax ? c.lead.budgetMax.toString() : null,
            }
          : null,
      }))}
      initialTemplates={templates.map((t) => ({
        ...t,
        variables: Array.isArray(t.variablesJson) ? (t.variablesJson as string[]) : [],
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      }))}
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      isSalesRep={pageCtx.isSalesRep}
      canReassign={pageCtx.canReassign}
      canManageIntegrations={hasPermission(pageCtx.ctx.role, "integrations:manage")}
      canManageTemplates={hasPermission(pageCtx.ctx.role, "workflows:manage")}
      tenantOptions={pageCtx.tenantOptions}
      salesTeam={pageCtx.salesTeam}
    />
  );
}
