import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { hasPermission } from "@/server/security/rbac";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import {
  getEmailConfig,
  listEmailCampaigns,
  listEmailMessages,
  listEmailSuppressions,
  listEmailTemplates,
} from "@/server/services/email.service";
import { emailMessageListQuerySchema } from "@/server/validation/email";
import { EmailWorkspace } from "@/app/console/email/email-workspace";

export const dynamic = "force-dynamic";

export default async function EmailPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied) {
    return (
      <div>
        <PageHeader breadcrumb="Automation & Channels" title="Email Automation" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${resolved.role}) cannot access email automation.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;
  const scopedCompanyParam = pageCtx.isSuperAdmin ? pageCtx.companyId : undefined;
  const canManageWorkflows = hasPermission(pageCtx.ctx.role, "workflows:manage");

  const [config, messagesRes, templates, campaigns, suppressions] = await Promise.all([
    getEmailConfig(pageCtx.ctx, scopedCompanyParam),
    listEmailMessages(
      pageCtx.ctx,
      emailMessageListQuerySchema.parse({
        companyId: scopedCompanyParam,
        folder: "ALL",
        page: 1,
        pageSize: 25,
      })
    ),
    listEmailTemplates(pageCtx.ctx, scopedCompanyParam),
    listEmailCampaigns(pageCtx.ctx, scopedCompanyParam),
    listEmailSuppressions(pageCtx.ctx, scopedCompanyParam),
  ]);

  return (
    <EmailWorkspace
      initialConfig={config}
      initialMessages={messagesRes.items.map((m) => ({
        id: m.id,
        direction: m.direction,
        status: m.status,
        subject: m.subject,
        fromEmail: m.fromEmail,
        toEmail: m.toEmail,
        bodyText: m.bodyText,
        aiSummary: m.aiSummary,
        errorMessage: m.errorMessage,
        providerMessageId: m.providerMessageId,
        isAiGenerated: m.isAiGenerated,
        requiresApproval: m.requiresApproval,
        retryCount: m.retryCount,
        attachments: Array.isArray(m.attachmentsJson)
          ? (m.attachmentsJson as Array<{ filename: string; mimeType: string; sizeBytes: number }>)
          : [],
        scheduledAt: m.scheduledAt ? m.scheduledAt.toISOString() : null,
        sentAt: m.sentAt ? m.sentAt.toISOString() : null,
        deliveredAt: m.deliveredAt ? m.deliveredAt.toISOString() : null,
        openedAt: m.openedAt ? m.openedAt.toISOString() : null,
        clickedAt: m.clickedAt ? m.clickedAt.toISOString() : null,
        bouncedAt: m.bouncedAt ? m.bouncedAt.toISOString() : null,
        failedAt: m.failedAt ? m.failedAt.toISOString() : null,
        createdAt: m.createdAt.toISOString(),
        lead: m.lead,
        conversation: m.conversation,
        emailTemplate: m.emailTemplate,
        approvedByUser: m.approvedByUser,
      }))}
      initialCounts={messagesRes.counts}
      initialTemplates={templates.map((t) => ({
        ...t,
        variables: Array.isArray(t.variablesJson) ? (t.variablesJson as string[]) : [],
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      }))}
      initialCampaigns={campaigns.map((c) => ({
        ...c,
        scheduledAt: c.scheduledAt ? c.scheduledAt.toISOString() : null,
        startedAt: c.startedAt ? c.startedAt.toISOString() : null,
        completedAt: c.completedAt ? c.completedAt.toISOString() : null,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      }))}
      initialSuppressions={suppressions.map((s) => ({
        ...s,
        createdAt: s.createdAt.toISOString(),
      }))}
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      isSalesRep={pageCtx.isSalesRep}
      canManageIntegrations={hasPermission(pageCtx.ctx.role, "integrations:manage")}
      canManageTemplates={canManageWorkflows}
      tenantOptions={pageCtx.tenantOptions}
    />
  );
}
