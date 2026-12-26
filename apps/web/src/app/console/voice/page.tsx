import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { hasPermission } from "@/server/security/rbac";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import {
  getPlatformVoiceControl,
  getVoiceAgentSettings,
  getVoiceDashboardMetrics,
  getVoiceProviderConfig,
  listGlobalVoiceDnds,
  listVoiceCalls,
  listVoiceEligibleLeads,
  listVoiceOptOuts,
} from "@/server/services/voice.service";
import { voiceCallsQuerySchema } from "@/server/validation/voice";
import { VoiceWorkspace } from "@/app/console/voice/voice-workspace";

export const dynamic = "force-dynamic";

export default async function VoicePage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied) {
    return (
      <div>
        <PageHeader breadcrumb="Automation & Channels" title="AI Voice Automation" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${resolved.role}) cannot access AI Voice automation.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;
  const scopedCompanyParam = pageCtx.isSuperAdmin ? pageCtx.companyId : undefined;
  const canManageIntegrations = hasPermission(pageCtx.ctx.role, "integrations:manage");

  const [
    dashboard,
    callsRes,
    agentSettings,
    providerConfig,
    optOuts,
    eligibleLeads,
    emergencyControl,
    globalDnds,
  ] = await Promise.all([
    getVoiceDashboardMetrics(pageCtx.ctx, { companyId: scopedCompanyParam, preset: "30d" }),
    listVoiceCalls(
      pageCtx.ctx,
      voiceCallsQuerySchema.parse({ companyId: scopedCompanyParam, page: 1, pageSize: 25 })
    ),
    getVoiceAgentSettings(pageCtx.ctx, scopedCompanyParam),
    canManageIntegrations
      ? getVoiceProviderConfig(pageCtx.ctx, scopedCompanyParam)
      : Promise.resolve({
          configured: false,
          status: "DISCONNECTED",
          provider: "SIMULATED",
          mode: "SIMULATED",
          callerIdNumber: null,
          apiEndpoint: null,
          hasApiKey: false,
          hasWebhookSecret: false,
          externalProvidersDisabled: true,
          lastSyncedAt: null,
        }),
    listVoiceOptOuts(pageCtx.ctx, scopedCompanyParam),
    listVoiceEligibleLeads(pageCtx.ctx, scopedCompanyParam),
    getPlatformVoiceControl(),
    pageCtx.isSuperAdmin ? listGlobalVoiceDnds(pageCtx.ctx) : Promise.resolve([]),
  ]);

  return (
    <VoiceWorkspace
      initialDashboard={dashboard}
      initialCalls={callsRes.items.map((c) => ({
        id: c.id,
        direction: c.direction,
        status: c.status,
        providerMode: c.providerMode,
        fromNumber: c.fromNumber,
        toNumber: c.toNumber,
        language: c.language,
        activeLanguage: c.activeLanguage,
        durationSeconds: c.durationSeconds,
        qualifiedFromCall: c.qualifiedFromCall,
        handoverStatus: c.handoverStatus,
        handoverReason: c.handoverReason,
        consentRecorded: c.consentRecorded,
        aiSummary: c.aiSummary,
        createdAt: c.createdAt.toISOString(),
        lead: c.lead,
        assignedToUser: c.assignedToUser,
      }))}
      initialAgentSettings={{
        agentName: agentSettings.agentName,
        personality: agentSettings.personality,
        language: agentSettings.language,
        greetingEn: agentSettings.greetingEn,
        greetingTa: agentSettings.greetingTa,
        instructions: agentSettings.instructions,
        businessInfo: agentSettings.businessInfo,
        workingHours: agentSettings.workingHoursJson as {
          enabled: boolean;
          startHour: number;
          endHour: number;
          weekdays: number[];
        },
        callingSchedule: agentSettings.callingScheduleJson as {
          enabled: boolean;
          startHour: number;
          endHour: number;
          weekdays: number[];
        },
        escalationRules: agentSettings.escalationRulesJson as {
          autoEscalateOnNegotiation: boolean;
          autoEscalateOnLegalQuery: boolean;
          autoEscalateOnExplicitRequest: boolean;
        },
        maxCallDurationSec: agentSettings.maxCallDurationSec,
        dailyCallLimit: agentSettings.dailyCallLimit,
        outboundCooldownMinutes: agentSettings.outboundCooldownMinutes,
        silenceMaxRetries: agentSettings.silenceMaxRetries,
        recordingEnabled: agentSettings.recordingEnabled,
        recordingRetentionDays: agentSettings.recordingRetentionDays,
        timezone: agentSettings.timezone,
        companyName: agentSettings.companyName,
      }}
      initialProviderConfig={providerConfig}
      initialOptOuts={optOuts.map((o) => ({
        ...o,
        createdAt: o.createdAt.toISOString(),
      }))}
      initialLeads={eligibleLeads.map((l) => ({
        ...l,
        voiceConsentRecordedAt: l.voiceConsentRecordedAt
          ? l.voiceConsentRecordedAt.toISOString()
          : null,
      }))}
      initialEmergencyControl={emergencyControl}
      initialGlobalDnds={globalDnds.map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
      }))}
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      isSalesRep={pageCtx.isSalesRep}
      canManageIntegrations={hasPermission(pageCtx.ctx.role, "integrations:manage")}
      canManageVoiceAgent={hasPermission(pageCtx.ctx.role, "ai_agents:manage")}
      tenantOptions={pageCtx.tenantOptions}
    />
  );
}
