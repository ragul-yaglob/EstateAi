import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { cookies } from "next/headers";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) redirect("/login");
  if (!hasPermission(ctx.role, "integrations:manage")) {
    return (
      <div>
        <PageHeader breadcrumb="Administration" title="Integrations" />
        <ErrorBanner title="Access Restricted" message={`Your role (${ctx.role}) cannot manage integrations.`} />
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
          title="Integrations"
          actions={
            ctx.role === "SUPER_ADMIN" ? (
              <TenantSelector tenants={tenantContext.tenantOptions} selectedCompanyId={null} basePath="/console/integrations" />
            ) : undefined
          }
        />
        <ErrorBanner title="Tenant Required" message="Select or create a tenant workspace before viewing integrations." />
      </div>
    );
  }

  const [tenantIntegrationData, platformVoice] = await Promise.all([
    runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
      const [records, voiceConfig] = await Promise.all([
        tx.integration.findMany({
          where: { companyId },
          select: { channel: true, provider: true, status: true, configJson: true, lastSyncedAt: true },
        }),
        tx.voiceAgentConfig.findUnique({
          where: { companyId },
          select: { agentName: true, language: true, recordingEnabled: true, dailyCallLimit: true },
        }),
      ]);
      return { records, voiceConfig };
    }),
    prisma.platformVoiceControl.findUnique({
      where: { id: "default" },
      select: { outboundCallingDisabled: true, allVoiceCallingDisabled: true, reason: true },
    }),
  ]);
  const { records, voiceConfig } = tenantIntegrationData;
  const byChannel = new Map(records.map((record) => [record.channel, record]));
  const whatsapp = byChannel.get("WHATSAPP");
  const email = byChannel.get("EMAIL");
  const voice = byChannel.get("VOICE");
  const whatsappConfig = whatsapp?.configJson && typeof whatsapp.configJson === "object" ? whatsapp.configJson as Record<string, unknown> : {};
  const emailConfig = email?.configJson && typeof email.configJson === "object" ? email.configJson as Record<string, unknown> : {};
  const voiceConfigJson = voice?.configJson && typeof voice.configJson === "object" ? voice.configJson as Record<string, unknown> : {};
  const externalVoiceModeConfigured = voiceConfigJson.mode === "LIVE_PROVIDER";

  const integrations = [
    {
      name: "WhatsApp",
      href: "/console/whatsapp",
      status: whatsapp?.status ?? "DISCONNECTED",
      mode: whatsappConfig.mode === "CLOUD_API" ? "CLOUD API CONFIGURED" : "SIMULATED",
      requirements: whatsapp?.status === "CONNECTED" ? "Connection record available" : "Phone Number ID, WABA ID and encrypted credentials may be missing",
      provider: whatsapp?.provider ?? "SIMULATED",
    },
    {
      name: "Email",
      href: "/console/email",
      status: email?.status ?? "DISCONNECTED",
      mode: emailConfig.mode === "SMTP" ? "SMTP CONFIGURED" : "SIMULATED",
      requirements: email?.status === "CONNECTED" ? "SMTP configuration record available" : "SMTP host, port and sender are configured in the Email workspace",
      provider: email?.provider ?? "SIMULATED",
    },
    {
      name: "Voice",
      href: "/console/voice",
      status:
        platformVoice?.allVoiceCallingDisabled ||
        platformVoice?.outboundCallingDisabled ||
        externalVoiceModeConfigured
          ? "DISCONNECTED"
          : (voice?.status ?? "DISCONNECTED"),
      mode: externalVoiceModeConfigured ? "EXTERNAL ADAPTER DISABLED" : "SIMULATED",
      requirements: externalVoiceModeConfigured
        ? "External voice providers are disabled; switch to SIMULATED mode."
        : voiceConfig?.agentName
          ? `Agent: ${voiceConfig.agentName}; daily limit ${voiceConfig.dailyCallLimit}`
          : "Voice agent configuration is missing",
      provider: "SIMULATED",
    },
  ];

  return (
    <div className="space-y-6">
      {ctx.role === "SUPER_ADMIN" && (
        <div className="flex justify-end">
          <TenantSelector
            tenants={tenantContext.tenantOptions}
            selectedCompanyId={companyId}
            basePath="/console/integrations"
          />
        </div>
      )}
      <PageHeader
        breadcrumb="Administration"
        title="Integrations"
        description="Manage EstateAI communication integrations and verify the active operating mode."
      />
      <div className="grid gap-4 md:grid-cols-3">
        {integrations.map((integration) => (
          <Panel key={integration.name}>
            <PanelHeader>
              <PanelTitle>{integration.name}</PanelTitle>
            </PanelHeader>
            <PanelContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Badge variant={integration.status === "CONNECTED" ? "success" : "warning"}>{integration.status}</Badge>
                <Badge variant="neutral">{integration.mode}</Badge>
              </div>
              <p className="text-xs text-slate-600">Provider: {integration.provider}</p>
              <p className="text-xs text-slate-600">
                {integration.requirements}
              </p>
              <Button asChild size="sm" variant="secondary">
                <Link href={integration.href}>Open Configuration</Link>
              </Button>
            </PanelContent>
          </Panel>
        ))}
      </div>
    </div>
  );
}
