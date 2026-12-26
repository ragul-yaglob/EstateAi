import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { cookies } from "next/headers";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";
import { getBillingOverview } from "@/server/services/billing.service";

export const dynamic = "force-dynamic";

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) redirect("/login");
  if (!hasPermission(ctx.role, "company:billing:manage")) {
    return (
      <div>
        <PageHeader breadcrumb="Administration" title="Billing" />
        <ErrorBanner title="Access Restricted" message={`Your role (${ctx.role}) cannot manage billing.`} />
      </div>
    );
  }
  const cookieStore = await cookies();
  const sp = await searchParams;
  const tenantContext = await resolveSelectedTenant(
    ctx,
    sp.companyId,
    cookieStore.get(TENANT_SELECTION_COOKIE)?.value
  );
  const companyId = tenantContext.selectedCompanyId;
  if (!companyId) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="Billing"
          actions={
            ctx.role === "SUPER_ADMIN" ? (
              <TenantSelector tenants={tenantContext.tenantOptions} selectedCompanyId={null} basePath="/console/billing" />
            ) : undefined
          }
        />
        <ErrorBanner title="Tenant Required" message="Select or create a tenant workspace before viewing billing." />
      </div>
    );
  }

  const billing = await getBillingOverview(ctx, companyId);

  return (
    <div className="space-y-6">
      {ctx.role === "SUPER_ADMIN" && (
        <div className="flex justify-end">
          <TenantSelector
            tenants={tenantContext.tenantOptions}
            selectedCompanyId={companyId}
            basePath="/console/billing"
          />
        </div>
      )}
      <PageHeader breadcrumb="Administration" title="Billing" description="Tenant plan and currency overview" />
      <Panel>
        <PanelHeader><PanelTitle>Plan Summary</PanelTitle></PanelHeader>
        <PanelContent className="grid gap-3 text-sm sm:grid-cols-2">
          <div><p className="text-slate-500">Tenant</p><p className="mt-1 font-medium">{billing.tenant.name}</p></div>
          <div><p className="text-slate-500">Application Plan</p><p className="mt-1"><Badge variant="neutral">{billing.tenant.planTier}</Badge></p></div>
          <div><p className="text-slate-500">Tenant Status</p><p className="mt-1">{billing.tenant.status}</p></div>
          <div><p className="text-slate-500">Reporting Currency</p><p className="mt-1">{billing.tenant.currency}</p></div>
        </PanelContent>
      </Panel>

      <Panel>
        <PanelHeader><PanelTitle>Current Application Usage</PanelTitle></PanelHeader>
        <PanelContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {billing.applicationUsage.map((item) => {
              return (
                <div key={item.label} className="rounded border border-slate-200 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-800">{item.label}</span>
                    <span className="text-slate-500">{item.value}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </PanelContent>
      </Panel>

      <Panel>
        <PanelHeader><PanelTitle>Configured Application Limits</PanelTitle></PanelHeader>
        <PanelContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {billing.configuredLimits.map((item) => (
              <div key={item.key} className="rounded border border-slate-200 p-3 text-xs">
                <p className="font-medium text-slate-800">{item.label}</p>
                <p className="mt-1 text-slate-500">{item.limit === null ? "Not configured" : item.limit}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded border border-slate-200 p-3 text-xs">
              <p className="font-medium text-slate-800">Voice daily call limit</p>
              <p className="mt-1 text-slate-500">
                {billing.operationalLimits.voiceDailyCallLimit === null
                  ? "Not configured"
                  : billing.operationalLimits.voiceDailyCallLimit}
              </p>
            </div>
            <div className="rounded border border-slate-200 p-3 text-xs">
              <p className="font-medium text-slate-800">Voice recording retention</p>
              <p className="mt-1 text-slate-500">
                {billing.operationalLimits.voiceRecordingRetentionDays === null
                  ? "Not configured"
                  : `${billing.operationalLimits.voiceRecordingRetentionDays} days`}
              </p>
            </div>
          </div>
          {billing.operationalLimits.aiAgentDailyRunLimits.length > 0 && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {billing.operationalLimits.aiAgentDailyRunLimits.map((config) => (
                <div key={config.agentType} className="rounded border border-slate-200 p-3 text-xs">
                  <p className="font-medium text-slate-800">{config.agentType}</p>
                  <p className="mt-1 text-slate-500">
                    {config.dailyRunLimit} runs/day · {config.enabled ? "Enabled" : "Disabled"}
                  </p>
                </div>
              ))}
            </div>
          )}
        </PanelContent>
      </Panel>

      <Panel>
        <PanelHeader><PanelTitle>External Payment-Provider Subscription</PanelTitle></PanelHeader>
        <PanelContent className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div><p className="text-slate-500">Subscription status</p><p className="mt-1">Not configured</p></div>
          <div><p className="text-slate-500">Invoices / payment history</p><p className="mt-1">Not configured</p></div>
          <div><p className="text-slate-500">Renewal date</p><p className="mt-1">Not configured</p></div>
          <div><p className="text-slate-500">Billing amount</p><p className="mt-1">Not configured</p></div>
        </PanelContent>
      </Panel>
    </div>
  );
}
