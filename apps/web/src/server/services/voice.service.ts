import crypto from "node:crypto";
import { Prisma, VoiceCallStatus, VoiceHandoverStatus } from "@prisma/client";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { encryptSecret } from "@/server/security/crypto";
import {
  AuthContext,
  assertSameTenant,
  requirePermission,
} from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { emitAutomationEvent } from "@/server/workflows/events";
import { searchHybridProperties } from "@/server/ml/hybrid-search";
import { normalizePhone, resolveCrmScope } from "@/server/services/crm-helpers";
import { resolveDateRange } from "@/server/validation/dashboard";
import {
  DEFAULT_VOICE_GREETING_EN,
  DEFAULT_VOICE_GREETING_TA,
  DEFAULT_WORKING_HOURS,
} from "@/lib/voice-constants";
import {
  EmergencyVoiceControlInput,
  GlobalVoiceDndInput,
  OutboundCallInput,
  SimulateInboundVoiceInput,
  VoiceAgentSettingsInput,
  VoiceCallsQuery,
  VoiceConsentInput,
  VoiceHandoverInput,
  VoiceOptOutInput,
  VoiceProviderConfigInput,
  VoiceTurnInput,
} from "@/server/validation/voice";
import {
  VoiceProviderConfigJson,
  createVoiceProvider,
  parseVoiceCredentials,
} from "@/server/voice/provider";
import { runAiVoiceTurn } from "@/server/voice/ai-bridge";

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export interface WorkingHoursSchedule {
  enabled: boolean;
  startHour: number;
  endHour: number;
  weekdays: number[];
}

export function buildVoicePhoneCandidates(rawPhone: string): {
  canonical: string;
  candidates: string[];
} {
  const cleaned = normalizePhone(rawPhone) ?? rawPhone.trim();
  const digits = cleaned.replace(/\D/g, "");
  const canonical = digits.length >= 10 ? `+${digits}` : cleaned;
  const set = new Set<string>([rawPhone.trim(), cleaned]);
  if (digits) {
    set.add(digits);
    set.add(`+${digits}`);
  }
  return { canonical, candidates: Array.from(set) };
}

export function getTenantLocalClock(
  timezone: string,
  now: Date = new Date()
): { weekday: number; hour: number; minute: number; localDateStr: string } {
  const tz = timezone || "Asia/Kolkata";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const map = new Map(parts.map((p) => [p.type, p.value]));
  const weekday = WEEKDAY_MAP[map.get("weekday") ?? "Mon"] ?? 1;
  const hour = Number(map.get("hour") ?? 12);
  const minute = Number(map.get("minute") ?? 0);
  const localDateStr = `${map.get("year")}-${map.get("month")}-${map.get("day")}`;
  return { weekday, hour, minute, localDateStr };
}

export function isWithinTenantSchedule(
  timezone: string,
  schedule: Partial<WorkingHoursSchedule> | null | undefined,
  now: Date = new Date()
): boolean {
  const cfg: WorkingHoursSchedule = {
    enabled: schedule?.enabled ?? true,
    startHour: schedule?.startHour ?? 9,
    endHour: schedule?.endHour ?? 20,
    weekdays:
      Array.isArray(schedule?.weekdays) && schedule!.weekdays.length > 0
        ? schedule!.weekdays
        : [1, 2, 3, 4, 5, 6],
  };
  if (!cfg.enabled) return true;

  const { weekday, hour } = getTenantLocalClock(timezone, now);
  if (!cfg.weekdays.includes(weekday)) return false;
  return hour >= cfg.startHour && hour < cfg.endHour;
}

export function getStartOfTenantDayUtc(timezone: string, now: Date = new Date()): Date {
  const { hour, minute } = getTenantLocalClock(timezone, now);
  const elapsedMs = (hour * 60 + minute) * 60 * 1000 + now.getUTCSeconds() * 1000 + now.getUTCMilliseconds();
  return new Date(now.getTime() - elapsedMs);
}

function formatVoiceProviderConfig(
  integration: {
    status: string;
    provider: string;
    credentialsEnc: string | null;
    configJson: Prisma.JsonValue;
    lastSyncedAt: Date | null;
  } | null
) {
  if (!integration) {
    return {
      configured: true,
      status: "CONNECTED",
      provider: "EstateAI Simulated Voice",
      mode: "SIMULATED",
      callerIdNumber: null,
      apiEndpoint: null,
      hasApiKey: false,
      hasWebhookSecret: false,
      externalProvidersDisabled: true,
      lastSyncedAt: null,
    };
  }
  const creds = parseVoiceCredentials(integration.credentialsEnc);
  const cfg = (integration.configJson ?? {}) as VoiceProviderConfigJson;
  return {
    configured: true,
    status: integration.status,
    provider: integration.provider,
    mode: cfg.mode ?? "SIMULATED",
    callerIdNumber: cfg.callerIdNumber ?? null,
    apiEndpoint: cfg.apiEndpoint ?? null,
    hasApiKey: Boolean(creds.apiKey),
    hasWebhookSecret: Boolean(creds.webhookSecret),
    externalProvidersDisabled: true,
    lastSyncedAt: integration.lastSyncedAt ? integration.lastSyncedAt.toISOString() : null,
  };
}

function defaultAgentConfigPayload(companyId: string) {
  return {
    companyId,
    agentName: "Priya Voice Assistant",
    personality: "Professional, warm, concise real-estate advisor",
    language: "BILINGUAL" as const,
    greetingEn: DEFAULT_VOICE_GREETING_EN,
    greetingTa: DEFAULT_VOICE_GREETING_TA,
    instructions:
      "Qualify buyer/tenant intent, budget, preferred location, BHK, property type, and timeline. Recommend only verified AVAILABLE database properties. Never invent pricing, discounts, or confirmed appointments.",
    businessInfo: "",
    workingHoursJson: DEFAULT_WORKING_HOURS,
    callingScheduleJson: { enabled: true, startHour: 9, endHour: 19, weekdays: [1, 2, 3, 4, 5, 6] },
    escalationRulesJson: {
      autoEscalateOnNegotiation: true,
      autoEscalateOnLegalQuery: true,
      autoEscalateOnExplicitRequest: true,
    },
    maxCallDurationSec: 300,
    dailyCallLimit: 50,
    outboundCooldownMinutes: 180,
    silenceMaxRetries: 2,
    recordingEnabled: false,
    recordingRetentionDays: 30,
  };
}

export async function getPlatformVoiceControl() {
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.voice_global_read', 'true', true)`;
    return tx.platformVoiceControl.findUnique({ where: { id: "default" } });
  });
  const envSwitch = process.env.VOICE_GLOBAL_EMERGENCY_DISABLE === "true";
  return {
    outboundCallingDisabled: envSwitch || Boolean(row?.outboundCallingDisabled),
    allVoiceCallingDisabled: envSwitch || Boolean(row?.allVoiceCallingDisabled),
    envEmergencyLocked: envSwitch,
    reason: envSwitch ? "Locked via VOICE_GLOBAL_EMERGENCY_DISABLE environment flag." : row?.reason ?? null,
    updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

export async function updatePlatformVoiceControl(
  ctx: AuthContext,
  input: EmergencyVoiceControlInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "platform:tenants:manage");

  return runInTenantTransaction(ctx.companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const updated = await tx.platformVoiceControl.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        outboundCallingDisabled: input.outboundCallingDisabled,
        allVoiceCallingDisabled: input.allVoiceCallingDisabled,
        reason: input.reason ?? null,
        updatedByUserId: ctx.userId,
      },
      update: {
        outboundCallingDisabled: input.outboundCallingDisabled,
        allVoiceCallingDisabled: input.allVoiceCallingDisabled,
        reason: input.reason ?? null,
        updatedByUserId: ctx.userId,
      },
    });

    await writeAuditLog(
      {
        companyId: ctx.companyId,
        actorUserId: ctx.userId,
        action: "voice.emergency_control_updated",
        resourceType: "platform_voice_control",
        resourceId: "default",
        metadata: {
          outboundCallingDisabled: updated.outboundCallingDisabled,
          allVoiceCallingDisabled: updated.allVoiceCallingDisabled,
          reason: updated.reason,
        },
        ipAddress,
      },
      tx
    );

    return updated;
  });
}

export async function listGlobalVoiceDnds(ctx: AuthContext) {
  requirePermission(ctx, "platform:tenants:manage");
  return runInTenantTransaction(ctx.companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return tx.globalVoiceDnd.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  });
}

export async function addGlobalVoiceDnd(
  ctx: AuthContext,
  input: GlobalVoiceDndInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "platform:tenants:manage");
  const { canonical } = buildVoicePhoneCandidates(input.phone);

  return runInTenantTransaction(ctx.companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const row = await tx.globalVoiceDnd.upsert({
      where: { phone: canonical },
      create: {
        phone: canonical,
        reason: input.reason,
        source: input.source,
        addedByUserId: ctx.userId,
      },
      update: { reason: input.reason, source: input.source },
    });

    await writeAuditLog(
      {
        companyId: ctx.companyId,
        actorUserId: ctx.userId,
        action: "voice.global_dnd_added",
        resourceType: "global_voice_dnd",
        resourceId: row.id,
        metadata: { phone: canonical, reason: input.reason },
        ipAddress,
      },
      tx
    );

    return row;
  });
}

export async function removeGlobalVoiceDnd(
  ctx: AuthContext,
  dndId: string,
  ipAddress?: string | null
) {
  requirePermission(ctx, "platform:tenants:manage");
  return runInTenantTransaction(ctx.companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.globalVoiceDnd.findUnique({ where: { id: dndId } });
    if (!existing) {
      throw new ServiceError("GLOBAL_DND_NOT_FOUND", "Global DND entry not found.", 404);
    }
    await tx.globalVoiceDnd.delete({ where: { id: dndId } });
    await writeAuditLog(
      {
        companyId: ctx.companyId,
        actorUserId: ctx.userId,
        action: "voice.global_dnd_removed",
        resourceType: "global_voice_dnd",
        resourceId: dndId,
        metadata: { phone: existing.phone },
        ipAddress,
      },
      tx
    );
    return { removed: true };
  });
}

export async function getVoiceProviderConfig(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);
  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const integ = await tx.integration.findUnique({
      where: { companyId_channel: { companyId, channel: "VOICE" } },
    });
    return formatVoiceProviderConfig(integ);
  });
}

export async function saveVoiceProviderConfig(
  ctx: AuthContext,
  input: VoiceProviderConfigInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  if (input.mode !== "SIMULATED") {
    throw new ServiceError(
      "PROVIDER_DISABLED_UNVERIFIED",
      `${input.mode} adapter is disabled until real integration contracts and telecom approvals are verified. SIMULATED is the only enabled voice provider.`,
      400
    );
  }

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.integration.findUnique({
      where: { companyId_channel: { companyId, channel: "VOICE" } },
    });
    const prevCreds = parseVoiceCredentials(existing?.credentialsEnc ?? null);
    const nextCreds = {
      apiKey: input.apiKey || prevCreds.apiKey,
      webhookSecret: input.webhookSecret || prevCreds.webhookSecret,
    };
    const credentialsEnc =
      nextCreds.apiKey || nextCreds.webhookSecret
        ? encryptSecret(JSON.stringify(nextCreds))
        : existing?.credentialsEnc ?? null;

    const saved = await tx.integration.upsert({
      where: { companyId_channel: { companyId, channel: "VOICE" } },
      create: {
        companyId,
        channel: "VOICE",
        provider: input.provider,
        status: input.markConnected ? "CONNECTED" : "DISCONNECTED",
        credentialsEnc,
        configJson: {
          mode: "SIMULATED",
          apiEndpoint: input.apiEndpoint ?? null,
          callerIdNumber: input.callerIdNumber ?? null,
        },
        lastSyncedAt: new Date(),
      },
      update: {
        provider: input.provider,
        status: input.markConnected ? "CONNECTED" : "DISCONNECTED",
        credentialsEnc,
        configJson: {
          mode: "SIMULATED",
          apiEndpoint: input.apiEndpoint ?? null,
          callerIdNumber: input.callerIdNumber ?? null,
        },
        lastSyncedAt: new Date(),
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "voice.provider_config_updated",
        resourceType: "integration",
        resourceId: saved.id,
        metadata: { mode: "SIMULATED", status: saved.status },
        ipAddress,
      },
      tx
    );

    return formatVoiceProviderConfig(saved);
  });
}

export async function getVoiceAgentSettings(ctx: AuthContext, targetCompanyId?: string) {
  const scope = resolveCrmScope(ctx, targetCompanyId);
  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const [existing, company] = await Promise.all([
      tx.voiceAgentConfig.findUnique({ where: { companyId: scope.companyId } }),
      tx.company.findUnique({
        where: { id: scope.companyId },
        select: { timezone: true, name: true },
      }),
    ]);

    const base = existing ?? defaultAgentConfigPayload(scope.companyId);
    return {
      ...base,
      timezone: company?.timezone ?? "Asia/Kolkata",
      companyName: company?.name ?? ctx.companyName ?? "EstateAI",
    };
  });
}

export async function saveVoiceAgentSettings(
  ctx: AuthContext,
  input: VoiceAgentSettingsInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "ai_agents:manage");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const saved = await tx.voiceAgentConfig.upsert({
      where: { companyId },
      create: {
        companyId,
        agentName: input.agentName,
        personality: input.personality,
        language: input.language,
        greetingEn: input.greetingEn,
        greetingTa: input.greetingTa,
        instructions: input.instructions,
        businessInfo: input.businessInfo,
        workingHoursJson: input.workingHours,
        callingScheduleJson: input.callingSchedule,
        escalationRulesJson: input.escalationRules,
        maxCallDurationSec: input.maxCallDurationSec,
        dailyCallLimit: input.dailyCallLimit,
        outboundCooldownMinutes: input.outboundCooldownMinutes,
        silenceMaxRetries: input.silenceMaxRetries,
        recordingEnabled: input.recordingEnabled,
        recordingRetentionDays: input.recordingRetentionDays,
      },
      update: {
        agentName: input.agentName,
        personality: input.personality,
        language: input.language,
        greetingEn: input.greetingEn,
        greetingTa: input.greetingTa,
        instructions: input.instructions,
        businessInfo: input.businessInfo,
        workingHoursJson: input.workingHours,
        callingScheduleJson: input.callingSchedule,
        escalationRulesJson: input.escalationRules,
        maxCallDurationSec: input.maxCallDurationSec,
        dailyCallLimit: input.dailyCallLimit,
        outboundCooldownMinutes: input.outboundCooldownMinutes,
        silenceMaxRetries: input.silenceMaxRetries,
        recordingEnabled: input.recordingEnabled,
        recordingRetentionDays: input.recordingRetentionDays,
      },
    });

    const company = await tx.company.findUnique({
      where: { id: companyId },
      select: { timezone: true, name: true },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "voice.agent_settings_updated",
        resourceType: "voice_agent_config",
        resourceId: saved.id,
        metadata: {
          language: saved.language,
          dailyCallLimit: saved.dailyCallLimit,
          recordingEnabled: saved.recordingEnabled,
        },
        ipAddress,
      },
      tx
    );

    return {
      ...saved,
      timezone: company?.timezone ?? "Asia/Kolkata",
      companyName: company?.name ?? "EstateAI",
    };
  });
}

export async function updateLeadVoiceConsent(
  ctx: AuthContext,
  input: VoiceConsentInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const scope = resolveCrmScope(ctx, input.companyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const lead = await tx.lead.findFirst({
      where: {
        id: input.leadId,
        companyId: scope.companyId,
        archivedAt: null,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
    });
    if (!lead) {
      throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or access denied.", 404);
    }

    const now = new Date();
    const updated = await tx.lead.update({
      where: { id: lead.id },
      data: input.optIn
        ? {
            voiceOptIn: true,
            voiceConsentSource: input.source,
            voiceConsentEvidence: input.evidence ?? null,
            voiceConsentRecordedAt: now,
            voiceConsentRecordedByUserId: ctx.userId,
            voiceOptedOutAt: null,
          }
        : {
            voiceOptIn: false,
            voiceOptedOutAt: now,
          },
    });

    if (!input.optIn && lead.phone) {
      const { canonical } = buildVoicePhoneCandidates(lead.phone);
      await tx.voiceOptOut.upsert({
        where: { companyId_phone: { companyId: scope.companyId, phone: canonical } },
        create: {
          companyId: scope.companyId,
          phone: canonical,
          reason: "TENANT_OPT_OUT",
          source: input.source,
          evidence: input.evidence ?? null,
          leadId: lead.id,
        },
        update: {
          reason: "TENANT_OPT_OUT",
          source: input.source,
          evidence: input.evidence ?? null,
        },
      });
    } else if (input.optIn && lead.phone) {
      const { candidates } = buildVoicePhoneCandidates(lead.phone);
      await tx.voiceOptOut.deleteMany({
        where: { companyId: scope.companyId, phone: { in: candidates } },
      });
    }

    await tx.leadActivity.create({
      data: {
        companyId: scope.companyId,
        leadId: lead.id,
        actorUserId: ctx.userId,
        activityType: input.optIn ? "VOICE_CONSENT_GRANTED" : "VOICE_OPT_OUT",
        summary: input.optIn
          ? `Voice outbound consent granted (${input.source}: ${input.evidence})`
          : `Voice calling opted out (${input.source})`,
      },
    });

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: input.optIn ? "voice.consent_granted" : "voice.consent_revoked",
        resourceType: "lead",
        resourceId: lead.id,
        metadata: { source: input.source, hasEvidence: Boolean(input.evidence) },
        ipAddress,
      },
      tx
    );

    return updated;
  });
}

export async function listVoiceOptOuts(ctx: AuthContext, targetCompanyId?: string) {
  const scope = resolveCrmScope(ctx, targetCompanyId);
  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, (tx) =>
    tx.voiceOptOut.findMany({
      where: { companyId: scope.companyId },
      orderBy: { createdAt: "desc" },
      take: 200,
    })
  );
}

export async function addVoiceOptOut(
  ctx: AuthContext,
  input: VoiceOptOutInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const { canonical, candidates } = buildVoicePhoneCandidates(input.phone);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const matchedLead = await tx.lead.findFirst({
      where: { companyId, archivedAt: null, phone: { in: candidates } },
    });

    const row = await tx.voiceOptOut.upsert({
      where: { companyId_phone: { companyId, phone: canonical } },
      create: {
        companyId,
        phone: canonical,
        reason: input.reason,
        source: input.source,
        evidence: input.evidence ?? null,
        leadId: matchedLead?.id ?? input.leadId ?? null,
      },
      update: { reason: input.reason, source: input.source, evidence: input.evidence ?? null },
    });

    await tx.lead.updateMany({
      where: { companyId, phone: { in: candidates } },
      data: { voiceOptIn: false, voiceOptedOutAt: new Date() },
    });

    if (matchedLead) {
      await tx.leadActivity.create({
        data: {
          companyId,
          leadId: matchedLead.id,
          actorUserId: ctx.userId,
          activityType: "VOICE_OPT_OUT",
          summary: `Phone added to tenant DND/Opt-Out (${canonical}, reason=${input.reason})`,
        },
      });
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "voice.dnd_added",
        resourceType: "voice_opt_out",
        resourceId: row.id,
        metadata: { phone: canonical, reason: input.reason },
        ipAddress,
      },
      tx
    );

    return row;
  });
}

export async function removeVoiceOptOut(
  ctx: AuthContext,
  optOutId: string,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "integrations:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.voiceOptOut.findFirst({ where: { id: optOutId, companyId } });
    if (!existing) {
      throw new ServiceError("OPT_OUT_NOT_FOUND", "Voice DND record not found.", 404);
    }
    await tx.voiceOptOut.delete({ where: { id: optOutId } });
    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "voice.dnd_removed",
        resourceType: "voice_opt_out",
        resourceId: optOutId,
        metadata: { phone: existing.phone },
        ipAddress,
      },
      tx
    );
    // Note: Removing DND does NOT auto-enable voiceOptIn; explicit consent is still required!
    return { removed: true };
  });
}

export async function getVoiceDashboardMetrics(
  ctx: AuthContext,
  query: {
    companyId?: string;
    preset?: "today" | "yesterday" | "7d" | "30d" | "90d" | "custom";
    from?: string;
    to?: string;
  }
) {
  const scope = resolveCrmScope(ctx, query.companyId);
  const range = resolveDateRange({
    preset: query.preset ?? "30d",
    from: query.from,
    to: query.to,
  });

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const assigneeSql = scope.scopedUserId
      ? Prisma.sql`AND v.assigned_to_user_id = ${scope.scopedUserId}::uuid`
      : Prisma.empty;

    const [aggRows, integ] = await Promise.all([
      tx.$queryRaw<
        Array<{
          total_calls: number;
          answered_calls: number;
          missed_calls: number;
          failed_calls: number;
          total_duration_seconds: number;
          qualified_leads: number;
          inbound_calls: number;
          outbound_calls: number;
          handover_count: number;
          converted_from_voice: number;
        }>
      >`
        SELECT
          COUNT(*)::int AS total_calls,
          COUNT(*) FILTER (WHERE v.status IN ('ANSWERED', 'COMPLETED'))::int AS answered_calls,
          COUNT(*) FILTER (WHERE v.status IN ('NO_ANSWER', 'BUSY'))::int AS missed_calls,
          COUNT(*) FILTER (WHERE v.status = 'FAILED')::int AS failed_calls,
          COALESCE(SUM(v.duration_seconds), 0)::int AS total_duration_seconds,
          COUNT(*) FILTER (WHERE v.qualified_from_call = true)::int AS qualified_leads,
          COUNT(*) FILTER (WHERE v.direction = 'INBOUND')::int AS inbound_calls,
          COUNT(*) FILTER (WHERE v.direction = 'OUTBOUND')::int AS outbound_calls,
          COUNT(*) FILTER (WHERE v.handover_status <> 'NONE')::int AS handover_count,
          COUNT(DISTINCT v.lead_id) FILTER (
            WHERE v.lead_id IS NOT NULL
              AND EXISTS (SELECT 1 FROM leads l WHERE l.id = v.lead_id AND l.status = 'CONVERTED')
          )::int AS converted_from_voice
        FROM voice_call_logs v
        WHERE v.company_id = ${scope.companyId}::uuid
          AND v.created_at >= ${range.start}
          AND v.created_at <= ${range.end}
          ${assigneeSql}
      `,
      tx.integration.findUnique({
        where: { companyId_channel: { companyId: scope.companyId, channel: "VOICE" } },
      }),
    ]);

    const agg = aggRows[0] ?? {
      total_calls: 0,
      answered_calls: 0,
      missed_calls: 0,
      failed_calls: 0,
      total_duration_seconds: 0,
      qualified_leads: 0,
      inbound_calls: 0,
      outbound_calls: 0,
      handover_count: 0,
      converted_from_voice: 0,
    };

    const avgDurationSeconds =
      agg.answered_calls > 0 ? Math.round(agg.total_duration_seconds / agg.answered_calls) : 0;
    const conversionRate =
      agg.total_calls > 0
        ? Math.round((agg.qualified_leads / agg.total_calls) * 1000) / 10
        : 0;

    return {
      range: {
        preset: range.preset,
        start: range.start.toISOString(),
        end: range.end.toISOString(),
        label: range.label,
      },
      provider: formatVoiceProviderConfig(integ),
      metrics: {
        totalCalls: agg.total_calls,
        answeredCalls: agg.answered_calls,
        missedCalls: agg.missed_calls,
        failedCalls: agg.failed_calls,
        totalDurationSeconds: agg.total_duration_seconds,
        avgDurationSeconds,
        qualifiedLeads: agg.qualified_leads,
        convertedLeadsFromVoice: agg.converted_from_voice,
        conversionRate,
        inboundCalls: agg.inbound_calls,
        outboundCalls: agg.outbound_calls,
        handoverCount: agg.handover_count,
      },
    };
  });
}

export async function startOutboundVoiceCall(
  ctx: AuthContext,
  input: OutboundCallInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const scope = resolveCrmScope(ctx, input.companyId);

  // 1. Check Global Emergency Calling Disable Switch
  const emergency = await getPlatformVoiceControl();
  if (emergency.outboundCallingDisabled || emergency.allVoiceCallingDisabled) {
    await writeAuditLog({
      companyId: scope.companyId,
      actorUserId: ctx.userId,
      action: "voice.outbound_blocked_emergency",
      resourceType: "lead",
      resourceId: input.leadId,
      metadata: { reason: emergency.reason },
      ipAddress,
    });
    throw new ServiceError(
      "VOICE_EMERGENCY_DISABLED",
      `Voice calling is disabled globally by platform emergency control${emergency.reason ? `: ${emergency.reason}` : "."}`,
      503
    );
  }

  // Pre-check Global DND cleanly outside RLS tenant scope after resolving lead phone inside transaction
  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const [lead, company, agentCfgRaw, integ] = await Promise.all([
      tx.lead.findFirst({
        where: {
          id: input.leadId,
          companyId: scope.companyId,
          archivedAt: null,
          ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
        },
        include: { customer: { select: { id: true, fullName: true } } },
      }),
      tx.company.findUnique({
        where: { id: scope.companyId },
        select: { id: true, name: true, timezone: true },
      }),
      tx.voiceAgentConfig.findUnique({ where: { companyId: scope.companyId } }),
      tx.integration.findUnique({
        where: { companyId_channel: { companyId: scope.companyId, channel: "VOICE" } },
      }),
    ]);

    if (!lead || !company) {
      throw new ServiceError("LEAD_NOT_FOUND", "Lead not found or access denied.", 404);
    }
    if (!lead.phone) {
      throw new ServiceError("MISSING_LEAD_PHONE", "Lead does not have a phone number.", 400);
    }

    const provider = createVoiceProvider(integ);
    if (!provider.isEnabled) {
      throw new ServiceError(
        "PROVIDER_DISABLED_UNVERIFIED",
        `${provider.mode} provider is disabled until real integration contract is approved.`,
        400
      );
    }

    const { canonical: targetPhone, candidates } = buildVoicePhoneCandidates(lead.phone);

    // 2. Enforce Tenant DND + Global DND checks before consent/dialing (DND always wins)
    const [tenantOptOut, globalDnd] = await Promise.all([
      tx.voiceOptOut.findFirst({
        where: { companyId: scope.companyId, phone: { in: candidates } },
      }),
      tx.globalVoiceDnd.findFirst({
        where: { phone: { in: candidates } },
        select: { id: true, reason: true },
      }),
    ]);
    if (tenantOptOut || globalDnd) {
      throw new ServiceError(
        "VOICE_DND_BLOCKED",
        globalDnd
          ? `Outbound calling blocked by Global Do Not Call registry (${globalDnd.reason}).`
          : `Outbound calling blocked by tenant opt-out/DND (${tenantOptOut?.reason}).`,
        403
      );
    }

    // 3. Enforce explicit voice consent (voiceOptIn must be true WITH evidence)
    if (!lead.voiceOptIn || !lead.voiceConsentEvidence) {
      throw new ServiceError(
        "VOICE_CONSENT_REQUIRED",
        "Outbound calling blocked: lead lacks explicit recorded voice consent.",
        403
      );
    }

    const agentCfg = agentCfgRaw ?? defaultAgentConfigPayload(scope.companyId);

    // 4. Enforce Tenant Timezone Working Hours / Outbound Schedule
    const callingSchedule = (agentCfg.callingScheduleJson ?? agentCfg.workingHoursJson) as Partial<WorkingHoursSchedule>;
    if (!isWithinTenantSchedule(company.timezone, callingSchedule)) {
      throw new ServiceError(
        "OUTSIDE_WORKING_HOURS",
        `Outbound call blocked outside tenant calling hours (${company.timezone}).`,
        400
      );
    }

    // 5. Enforce Duplicate Outbound Call Prevention
    const cooldownSince = new Date(
      Date.now() - (agentCfg.outboundCooldownMinutes ?? 180) * 60 * 1000
    );
    const duplicate = await tx.voiceCallLog.findFirst({
      where: {
        companyId: scope.companyId,
        direction: "OUTBOUND",
        OR: [{ leadId: lead.id }, { toNumber: { in: candidates } }],
        AND: [
          {
            OR: [
              { status: { in: ["INITIATED", "IN_PROGRESS"] } },
              { createdAt: { gte: cooldownSince } },
            ],
          },
        ],
      },
      select: { id: true, status: true },
    });
    if (duplicate) {
      throw new ServiceError(
        "DUPLICATE_CALL_BLOCKED",
        "An active or recent outbound call already exists within the cooldown window for this lead.",
        409
      );
    }

    // 6. Enforce Tenant Daily Calling Limit
    const startOfToday = getStartOfTenantDayUtc(company.timezone);
    const todaysCalls = await tx.voiceCallLog.count({
      where: {
        companyId: scope.companyId,
        direction: "OUTBOUND",
        createdAt: { gte: startOfToday },
      },
    });
    if (todaysCalls >= agentCfg.dailyCallLimit) {
      throw new ServiceError(
        "VOICE_DAILY_LIMIT_REACHED",
        `Tenant daily outbound call limit (${agentCfg.dailyCallLimit}) reached for today.`,
        429
      );
    }

    const activeLang =
      input.language ??
      (agentCfg.language === "TA" ? "ta" : "en");

    const initResult = await provider.initiateOutboundCall({
      toNumber: targetPhone,
      fromNumber: (integ?.configJson as VoiceProviderConfigJson | null)?.callerIdNumber ?? null,
      language: activeLang,
    });

    const now = new Date();
    const recordConsent =
      agentCfg.recordingEnabled &&
      input.recordingConsentGranted &&
      Boolean(input.recordingConsentEvidence);
    const retentionUntil = recordConsent
      ? new Date(now.getTime() + agentCfg.recordingRetentionDays * 24 * 60 * 60 * 1000)
      : null;

    const greeting =
      activeLang === "ta" ? agentCfg.greetingTa : agentCfg.greetingEn;

    const verifiedCrmSnapshot = {
      leadId: lead.id,
      full_name: lead.fullName,
      email: lead.email,
      phone: lead.phone,
      status: lead.status,
      intent: lead.intent,
      preferred_location: lead.preferredLocation,
      preferred_property_type: lead.preferredPropertyType,
      preferred_bhk: lead.preferredBhk,
      budget_min: lead.budgetMin ? Number(lead.budgetMin) : null,
      budget_max: lead.budgetMax ? Number(lead.budgetMax) : null,
      voiceConsentSource: lead.voiceConsentSource,
    };

    const call = await tx.voiceCallLog.create({
      data: {
        companyId: scope.companyId,
        leadId: lead.id,
        customerId: lead.customerId,
        assignedToUserId: lead.assignedToUserId ?? ctx.userId,
        direction: "OUTBOUND",
        status: initResult.ok ? "IN_PROGRESS" : "FAILED",
        providerCallId: initResult.providerCallId ?? null,
        providerMode: provider.mode,
        fromNumber: (integ?.configJson as VoiceProviderConfigJson | null)?.callerIdNumber ?? "SIM-DESK",
        toNumber: targetPhone,
        language: agentCfg.language,
        activeLanguage: activeLang,
        durationSeconds: 0,
        customerClaimedDataJson: {},
        verifiedCrmDataJson: verifiedCrmSnapshot,
        aiSummary: `Outbound simulated voice session initiated (${activeLang.toUpperCase()}).`,
        consentRecorded: recordConsent,
        recordingConsentEvidence: recordConsent ? input.recordingConsentEvidence! : null,
        recordingStorageKey: recordConsent ? `sim-rec/${scope.companyId}/${crypto.randomBytes(6).toString("hex")}.wav` : null,
        recordingRetentionUntil: retentionUntil,
        errorMessage: initResult.errorMessage ?? null,
        startedAt: now,
      },
    });

    await tx.voiceCallTurn.create({
      data: {
        companyId: scope.companyId,
        callId: call.id,
        turnIndex: 0,
        speaker: "AI_AGENT",
        language: activeLang,
        utteranceText: greeting,
      },
    });

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "voice.outbound_call_initiated",
        resourceType: "voice_call_log",
        resourceId: call.id,
        metadata: {
          leadId: lead.id,
          language: activeLang,
          consentRecorded: recordConsent,
          providerMode: provider.mode,
        },
        ipAddress,
      },
      tx
    );

    return {
      call,
      initialGreeting: greeting,
    };
  });
}

export async function simulateInboundVoiceCall(
  ctx: AuthContext,
  input: SimulateInboundVoiceInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  const emergency = await getPlatformVoiceControl();
  if (emergency.allVoiceCallingDisabled) {
    throw new ServiceError(
      "VOICE_EMERGENCY_DISABLED",
      "All automated voice sessions are temporarily paused by platform emergency switch.",
      503
    );
  }

  const { canonical: fromPhone, candidates } = buildVoicePhoneCandidates(input.fromNumber);

  const setup = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [company, agentCfgRaw, hybridProperties, existingLead, existingCustomer] =
      await Promise.all([
        tx.company.findUnique({
          where: { id: companyId },
          select: { id: true, name: true, timezone: true },
        }),
        tx.voiceAgentConfig.findUnique({ where: { companyId } }),
        searchHybridProperties(tx, {
          companyId,
          query: input.initialUtterance ?? null,
          limit: 25,
        }),
        tx.lead.findFirst({
          where: { companyId, archivedAt: null, phone: { in: candidates } },
        }),
        tx.customer.findFirst({
          where: { companyId, archivedAt: null, phone: { in: candidates } },
        }),
      ]);
    const availableProperties = hybridProperties.items;

    if (!company) {
      throw new ServiceError("COMPANY_NOT_FOUND", "Company not found.", 404);
    }

    const agentCfg = agentCfgRaw ?? defaultAgentConfigPayload(companyId);
    const activeLang =
      input.language ?? (agentCfg.language === "TA" ? "ta" : "en");

    // Link existing Lead or create new Lead with strict voiceOptIn = false!
    let lead = existingLead;
    if (!lead) {
      lead = await tx.lead.create({
        data: {
          companyId,
          customerId: existingCustomer?.id ?? null,
          assignedToUserId: ctx.role === "SALES_REP" ? ctx.userId : null,
          fullName: existingCustomer?.fullName ?? `Inbound Caller (${fromPhone})`,
          phone: fromPhone,
          email: existingCustomer?.email ?? null,
          source: "VOICE_CALL",
          status: "NEW",
          voiceOptIn: false,
        },
      });
      await tx.leadActivity.create({
        data: {
          companyId,
          leadId: lead.id,
          customerId: existingCustomer?.id ?? null,
          actorUserId: ctx.userId,
          activityType: "CREATED",
          summary: `Lead created automatically from simulated inbound voice call (${fromPhone})`,
        },
      });
    }

    const withinHours = isWithinTenantSchedule(
      company.timezone,
      agentCfg.workingHoursJson as Partial<WorkingHoursSchedule>
    );

    const now = new Date();
    const recordConsent =
      agentCfg.recordingEnabled &&
      input.recordingConsentGranted &&
      Boolean(input.recordingConsentEvidence);
    const retentionUntil = recordConsent
      ? new Date(now.getTime() + agentCfg.recordingRetentionDays * 24 * 60 * 60 * 1000)
      : null;

    const verifiedCrm = {
      leadId: lead.id,
      full_name: lead.fullName,
      email: lead.email,
      phone: lead.phone,
      status: lead.status,
      intent: lead.intent,
      preferred_location: lead.preferredLocation,
      preferred_property_type: lead.preferredPropertyType,
      preferred_bhk: lead.preferredBhk,
      budget_min: lead.budgetMin ? Number(lead.budgetMin) : null,
      budget_max: lead.budgetMax ? Number(lead.budgetMax) : null,
    };

    const greeting =
      activeLang === "ta" ? agentCfg.greetingTa : agentCfg.greetingEn;

    const call = await tx.voiceCallLog.create({
      data: {
        companyId,
        leadId: lead.id,
        customerId: lead.customerId ?? existingCustomer?.id ?? null,
        assignedToUserId: lead.assignedToUserId ?? ctx.userId,
        direction: "INBOUND",
        status: "IN_PROGRESS",
        providerCallId: `vcall.sim_${crypto.randomBytes(10).toString("hex")}`,
        providerMode: "SIMULATED",
        fromNumber: fromPhone,
        toNumber: "SIM-INBOUND",
        language: agentCfg.language,
        activeLanguage: activeLang,
        durationSeconds: 15,
        customerClaimedDataJson: {},
        verifiedCrmDataJson: verifiedCrm,
        aiSummary: withinHours
          ? `Inbound voice call started (${activeLang.toUpperCase()}).`
          : `Inbound voice call received outside working hours (${company.timezone}).`,
        consentRecorded: recordConsent,
        recordingConsentEvidence: recordConsent ? input.recordingConsentEvidence! : null,
        recordingStorageKey: recordConsent
          ? `sim-rec/${companyId}/${crypto.randomBytes(6).toString("hex")}.wav`
          : null,
        recordingRetentionUntil: retentionUntil,
        startedAt: now,
      },
    });

    await tx.voiceCallTurn.create({
      data: {
        companyId,
        callId: call.id,
        turnIndex: 0,
        speaker: "AI_AGENT",
        language: activeLang,
        utteranceText: greeting,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "voice.inbound_call_simulated",
        resourceType: "voice_call_log",
        resourceId: call.id,
        metadata: { fromPhone, leadId: lead.id, withinHours, consentRecorded: recordConsent },
        ipAddress,
      },
      tx
    );

    return {
      callId: call.id,
      companyName: company.name,
      leadId: lead.id,
      agentCfg,
      activeLang,
      verifiedCrm,
      withinHours,
      availableProperties: availableProperties.map((p) => ({
        id: p.id,
        title: p.title,
        location: p.location,
        propertyType: p.propertyType,
        bhk: p.bhk,
        price: p.price ? Number(p.price) : null,
        status: p.status,
      })),
    };
  });

  if (input.initialUtterance && input.initialUtterance.trim().length > 0) {
    return processVoiceTurn(
      ctx,
      setup.callId,
      {
        turnEvent: "SPEECH",
        utteranceText: input.initialUtterance,
        language: setup.activeLang,
        durationDeltaSeconds: 20,
        endCall: false,
      },
      ipAddress,
      companyId
    );
  }

  return getVoiceCallDetail(ctx, setup.callId, companyId);
}

export async function processVoiceTurn(
  ctx: AuthContext,
  callId: string,
  input: VoiceTurnInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "leads:write");
  const scope = resolveCrmScope(ctx, targetCompanyId);

  const pre = await runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const call = await tx.voiceCallLog.findFirst({
      where: {
        id: callId,
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
      include: {
        turns: { orderBy: { turnIndex: "asc" } },
        lead: {
          select: {
            preferredLocation: true,
            preferredPropertyType: true,
            preferredBhk: true,
            budgetMin: true,
            budgetMax: true,
            intent: true,
          },
        },
      },
    });
    if (!call) {
      throw new ServiceError("CALL_NOT_FOUND", "Voice call not found or access denied.", 404);
    }

    const [company, agentCfgRaw, hybridProperties] = await Promise.all([
      tx.company.findUnique({ where: { id: scope.companyId }, select: { name: true } }),
      tx.voiceAgentConfig.findUnique({ where: { companyId: scope.companyId } }),
      searchHybridProperties(tx, {
        companyId: scope.companyId,
        leadId: call.leadId,
        query: input.utteranceText ?? null,
        location: call.lead?.preferredLocation,
        propertyType: call.lead?.preferredPropertyType,
        bhk: call.lead?.preferredBhk,
        budgetMin: call.lead?.budgetMin ? Number(call.lead.budgetMin) : null,
        budgetMax: call.lead?.budgetMax ? Number(call.lead.budgetMax) : null,
        intent: call.lead?.intent,
        limit: 25,
        strictStructuredFilters: false,
      }),
    ]);
    const availableProperties = hybridProperties.items;

    const agentCfg = agentCfgRaw ?? defaultAgentConfigPayload(scope.companyId);
    let silenceCount = 0;
    for (let i = call.turns.length - 1; i >= 0; i--) {
      if (call.turns[i].speaker === "CUSTOMER") {
        if (call.turns[i].wasSilenceTimeout) silenceCount++;
        else break;
      }
    }

    const requestedLang =
      input.language ?? (call.activeLanguage === "ta" ? "ta" : "en");

    return {
      call,
      companyName: company?.name ?? "EstateAI",
      agentCfg,
      silenceCount,
      requestedLang: requestedLang as "en" | "ta",
      availableProperties: availableProperties.map((p) => ({
        id: p.id,
        title: p.title,
        location: p.location,
        propertyType: p.propertyType,
        bhk: p.bhk,
        price: p.price ? Number(p.price) : null,
        status: p.status,
      })),
    };
  });

  const aiResult = await runAiVoiceTurn({
    companyId: scope.companyId,
    companyName: pre.companyName,
    callId: pre.call.id,
    agentName: pre.agentCfg.agentName,
    personality: pre.agentCfg.personality,
    businessInfo: pre.agentCfg.businessInfo,
    instructions: pre.agentCfg.instructions,
    configuredLanguage: pre.agentCfg.language,
    activeLanguage: pre.requestedLang,
    turnEvent: input.turnEvent,
    silenceCount: pre.silenceCount,
    silenceMaxRetries: pre.agentCfg.silenceMaxRetries,
    utteranceText: input.utteranceText,
    verifiedCrm: (pre.call.verifiedCrmDataJson ?? {}) as Record<string, unknown>,
    customerClaimed: (pre.call.customerClaimedDataJson ?? {}) as Record<string, unknown>,
    recentTurns: pre.call.turns.slice(-6).map((t) => ({
      speaker: t.speaker,
      utteranceText: t.utteranceText,
    })),
    availableProperties: pre.availableProperties,
  });

  await runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const baseIndex = pre.call.turns.length;

    await tx.voiceCallTurn.create({
      data: {
        companyId: scope.companyId,
        callId: pre.call.id,
        turnIndex: baseIndex,
        speaker: "CUSTOMER",
        language: aiResult.active_language,
        utteranceText:
          input.turnEvent === "SILENCE" ? "[Caller Silence / No Speech Detected]" : input.utteranceText,
        wasInterrupted: input.turnEvent === "INTERRUPTION",
        wasSilenceTimeout: input.turnEvent === "SILENCE",
        customerClaimedSignalsJson: aiResult.new_claimed_signals as Prisma.InputJsonValue,
      },
    });

    await tx.voiceCallTurn.create({
      data: {
        companyId: scope.companyId,
        callId: pre.call.id,
        turnIndex: baseIndex + 1,
        speaker: "AI_AGENT",
        language: aiResult.active_language,
        utteranceText: aiResult.reply_text,
      },
    });

    const isEnding = input.endCall || aiResult.should_end_call || aiResult.escalate_to_human;
    const nextStatus: VoiceCallStatus = isEnding
      ? aiResult.silence_count >= pre.agentCfg.silenceMaxRetries && input.turnEvent === "SILENCE"
        ? "NO_ANSWER"
        : "ANSWERED"
      : "ANSWERED";

    const nextHandoverStatus: VoiceHandoverStatus = aiResult.escalate_to_human
      ? "CALLBACK_SCHEDULED"
      : pre.call.handoverStatus;

    await tx.voiceCallLog.update({
      where: { id: pre.call.id },
      data: {
        status: nextStatus,
        activeLanguage: aiResult.active_language,
        durationSeconds: { increment: input.durationDeltaSeconds },
        qualifiedFromCall: pre.call.qualifiedFromCall || aiResult.qualified_from_call,
        customerClaimedDataJson: aiResult.customer_claimed as Prisma.InputJsonValue,
        recommendedPropertyIdsJson: aiResult.recommended_property_ids,
        aiSummary: aiResult.call_summary,
        handoverStatus: nextHandoverStatus,
        handoverReason: aiResult.handover_reason ?? pre.call.handoverReason,
        ...(isEnding ? { endedAt: new Date() } : {}),
      },
    });

    // Update CRM Lead qualification & property interests WITHOUT overwriting verified identity
    if (pre.call.leadId) {
      const claimed = aiResult.customer_claimed as Record<string, unknown>;
      const validMatchedPropId = aiResult.recommended_property_ids[0] ?? null;

      await tx.lead.update({
        where: { id: pre.call.leadId },
        data: {
          ...(typeof claimed.intent === "string"
            ? { intent: claimed.intent as "BUY" | "RENT" | "INVEST" }
            : {}),
          ...(typeof claimed.budget_min === "number" ? { budgetMin: claimed.budget_min } : {}),
          ...(typeof claimed.budget_max === "number" ? { budgetMax: claimed.budget_max } : {}),
          ...(typeof claimed.preferred_location === "string"
            ? { preferredLocation: claimed.preferred_location }
            : {}),
          ...(typeof claimed.preferred_property_type === "string"
            ? {
                preferredPropertyType: claimed.preferred_property_type as
                  | "APARTMENT"
                  | "VILLA"
                  | "PLOT"
                  | "COMMERCIAL"
                  | "PENTHOUSE"
                  | "STUDIO",
              }
            : {}),
          ...(typeof claimed.preferred_bhk === "number"
            ? { preferredBhk: claimed.preferred_bhk }
            : {}),
          ...(typeof claimed.purchase_timeline === "string"
            ? { purchaseTimeline: claimed.purchase_timeline }
            : {}),
          ...(validMatchedPropId ? { interestedPropertyId: validMatchedPropId } : {}),
          ...(aiResult.qualified_from_call
            ? { status: "QUALIFIED", qualifiedAt: new Date() }
            : {}),
          ...(aiResult.voice_opt_out_detected
            ? { voiceOptIn: false, voiceOptedOutAt: new Date() }
            : {}),
        },
      });

      for (const propId of aiResult.recommended_property_ids) {
        await tx.leadPropertyInterest.upsert({
          where: { leadId_propertyId: { leadId: pre.call.leadId, propertyId: propId } },
          create: {
            companyId: scope.companyId,
            leadId: pre.call.leadId,
            propertyId: propId,
            notes: "Recommended during AI Voice call",
          },
          update: {},
        });
      }

      if (aiResult.voice_opt_out_detected) {
        const phoneToSuppress =
          pre.call.direction === "INBOUND" ? pre.call.fromNumber : pre.call.toNumber;
        if (phoneToSuppress) {
          const { canonical } = buildVoicePhoneCandidates(phoneToSuppress);
          await tx.voiceOptOut.upsert({
            where: { companyId_phone: { companyId: scope.companyId, phone: canonical } },
            create: {
              companyId: scope.companyId,
              phone: canonical,
              reason: "TENANT_OPT_OUT",
              source: "voice_call_verbal",
              evidence: `Call ${pre.call.id}: "${input.utteranceText.slice(0, 180)}"`,
              leadId: pre.call.leadId,
            },
            update: { reason: "TENANT_OPT_OUT", source: "voice_call_verbal" },
          });
        }
        await tx.leadActivity.create({
          data: {
            companyId: scope.companyId,
            leadId: pre.call.leadId,
            actorUserId: ctx.userId,
            activityType: "VOICE_OPT_OUT",
            summary: "Caller opted out of voice calls verbally during conversation",
          },
        });
      }

      if (aiResult.schedule_follow_up) {
        const dueAt = new Date(
          Date.now() + aiResult.schedule_follow_up.due_hours_from_now * 60 * 60 * 1000
        );
        await tx.followUp.create({
          data: {
            companyId: scope.companyId,
            leadId: pre.call.leadId,
            assignedToUserId: pre.call.assignedToUserId ?? ctx.userId,
            title: aiResult.schedule_follow_up.title,
            followUpType: aiResult.schedule_follow_up.follow_up_type,
            priority: aiResult.schedule_follow_up.priority,
            dueAt,
            notes: aiResult.call_summary,
          },
        });
        await tx.leadActivity.create({
          data: {
            companyId: scope.companyId,
            leadId: pre.call.leadId,
            actorUserId: ctx.userId,
            activityType: aiResult.escalate_to_human ? "CALLBACK_REQUESTED" : "FOLLOW_UP_CREATED",
            summary: `Voice AI scheduled ${aiResult.schedule_follow_up.follow_up_type}: ${aiResult.schedule_follow_up.title}`,
          },
        });
      }

      if (isEnding) {
        await tx.leadActivity.create({
          data: {
            companyId: scope.companyId,
            leadId: pre.call.leadId,
            actorUserId: ctx.userId,
            activityType: nextStatus === "NO_ANSWER" ? "VOICE_CALL_MISSED" : "VOICE_CALL_COMPLETED",
            summary: aiResult.call_summary.slice(0, 295),
          },
        });
        await emitAutomationEvent(tx, {
          companyId: scope.companyId,
          eventType: nextStatus === "NO_ANSWER" ? "voice.call_missed" : "voice.call_completed",
          aggregateType: "lead",
          aggregateId: pre.call.leadId,
          idempotencyKey: `voice:end:${pre.call.id}`,
          payload: {
            leadId: pre.call.leadId,
            callId: pre.call.id,
            status: nextStatus,
            qualifiedFromCall: pre.call.qualifiedFromCall || aiResult.qualified_from_call,
          },
        });
      }

      if (aiResult.escalate_to_human) {
        await emitAutomationEvent(tx, {
          companyId: scope.companyId,
          eventType: "voice.handover_requested",
          aggregateType: "lead",
          aggregateId: pre.call.leadId,
          idempotencyKey: `voice:handover:${pre.call.id}:t${baseIndex}`,
          payload: {
            leadId: pre.call.leadId,
            callId: pre.call.id,
            reason: aiResult.handover_reason,
          },
        });
      }
    }

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "voice.turn_processed",
        resourceType: "voice_call_log",
        resourceId: pre.call.id,
        metadata: {
          turnEvent: input.turnEvent,
          activeLanguage: aiResult.active_language,
          qualified: aiResult.qualified_from_call,
          escalated: aiResult.escalate_to_human,
        },
        ipAddress,
      },
      tx
    );
  });

  return getVoiceCallDetail(ctx, callId, targetCompanyId);
}

export async function requestVoiceHandover(
  ctx: AuthContext,
  callId: string,
  input: VoiceHandoverInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "leads:write");
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const call = await tx.voiceCallLog.findFirst({
      where: {
        id: callId,
        companyId: scope.companyId,
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
    });
    if (!call) {
      throw new ServiceError("CALL_NOT_FOUND", "Voice call not found or access denied.", 404);
    }

    const integ = await tx.integration.findUnique({
      where: { companyId_channel: { companyId: scope.companyId, channel: "VOICE" } },
    });
    const provider = createVoiceProvider(integ);
    const transfer =
      input.preferLiveTransfer && call.providerCallId
        ? await provider.transferCall({ providerCallId: call.providerCallId })
        : {
            supported: false,
            transferred: false,
            detail: "Callback request created for assigned advisor.",
          };

    const nextHandoverStatus: VoiceHandoverStatus = transfer.transferred
      ? "TRANSFERRED"
      : "CALLBACK_SCHEDULED";

    const updated = await tx.voiceCallLog.update({
      where: { id: call.id },
      data: {
        handoverStatus: nextHandoverStatus,
        handoverReason: input.reason,
        status: call.status === "INITIATED" || call.status === "IN_PROGRESS" ? "ANSWERED" : call.status,
        endedAt: call.endedAt ?? new Date(),
      },
    });

    if (call.leadId) {
      await tx.followUp.create({
        data: {
          companyId: scope.companyId,
          leadId: call.leadId,
          assignedToUserId: call.assignedToUserId ?? ctx.userId,
          title: `Human callback requested: ${input.reason}`.slice(0, 190),
          followUpType: "CALL",
          priority: "HIGH",
          dueAt: new Date(Date.now() + 30 * 60 * 1000),
          notes: transfer.detail,
        },
      });
      await tx.leadActivity.create({
        data: {
          companyId: scope.companyId,
          leadId: call.leadId,
          actorUserId: ctx.userId,
          activityType: "CALLBACK_REQUESTED",
          summary: `Voice handover (${nextHandoverStatus}): ${input.reason}`,
        },
      });
      await emitAutomationEvent(tx, {
        companyId: scope.companyId,
        eventType: "voice.handover_requested",
        aggregateType: "lead",
        aggregateId: call.leadId,
        idempotencyKey: `voice:handover:manual:${call.id}:${nextHandoverStatus}`,
        payload: {
          leadId: call.leadId,
          callId: call.id,
          handoverStatus: nextHandoverStatus,
          reason: input.reason,
        },
      });
    }

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "voice.handover_requested",
        resourceType: "voice_call_log",
        resourceId: call.id,
        metadata: {
          handoverStatus: nextHandoverStatus,
          liveTransferSupported: transfer.supported,
          reason: input.reason,
        },
        ipAddress,
      },
      tx
    );

    return { call: updated, transfer };
  });
}

export async function listVoiceCalls(ctx: AuthContext, query: VoiceCallsQuery) {
  const scope = resolveCrmScope(ctx, query.companyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const clauses: Prisma.VoiceCallLogWhereInput[] = [{ companyId: scope.companyId }];
    if (scope.scopedUserId) {
      clauses.push({
        OR: [
          { assignedToUserId: scope.scopedUserId },
          { lead: { assignedToUserId: scope.scopedUserId } },
        ],
      });
    }
    if (query.direction) clauses.push({ direction: query.direction });
    if (query.status) clauses.push({ status: query.status });
    if (query.language) clauses.push({ language: query.language });
    if (query.preset || query.from || query.to) {
      const range = resolveDateRange({
        preset: query.preset ?? "30d",
        from: query.from,
        to: query.to,
      });
      clauses.push({ createdAt: { gte: range.start, lte: range.end } });
    }
    if (query.search) {
      const term = query.search.trim();
      clauses.push({
        OR: [
          { fromNumber: { contains: term, mode: "insensitive" } },
          { toNumber: { contains: term, mode: "insensitive" } },
          { aiSummary: { contains: term, mode: "insensitive" } },
          { lead: { fullName: { contains: term, mode: "insensitive" } } },
        ],
      });
    }

    const where: Prisma.VoiceCallLogWhereInput = { AND: clauses };
    const [items, total] = await Promise.all([
      tx.voiceCallLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          lead: {
            select: { id: true, fullName: true, phone: true, status: true, voiceOptIn: true },
          },
          assignedToUser: { select: { id: true, fullName: true, role: true } },
        },
      }),
      tx.voiceCallLog.count({ where }),
    ]);

    return { items, total, page: query.page, pageSize: query.pageSize };
  });
}

export async function getVoiceCallDetail(
  ctx: AuthContext,
  callId: string,
  targetCompanyId?: string
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const call = await tx.voiceCallLog.findFirst({
      where: {
        id: callId,
        companyId: scope.companyId,
        ...(scope.scopedUserId
          ? {
              OR: [
                { assignedToUserId: scope.scopedUserId },
                { lead: { assignedToUserId: scope.scopedUserId } },
              ],
            }
          : {}),
      },
      include: {
        lead: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            email: true,
            status: true,
            intent: true,
            budgetMin: true,
            budgetMax: true,
            preferredLocation: true,
            preferredPropertyType: true,
            preferredBhk: true,
            purchaseTimeline: true,
            voiceOptIn: true,
            voiceConsentSource: true,
            voiceConsentRecordedAt: true,
            customer: { select: { id: true, fullName: true } },
          },
        },
        assignedToUser: { select: { id: true, fullName: true, role: true } },
        turns: { orderBy: { turnIndex: "asc" } },
      },
    });
    if (!call) {
      throw new ServiceError("CALL_NOT_FOUND", "Voice call not found or access denied.", 404);
    }

    const recommendedIds = Array.isArray(call.recommendedPropertyIdsJson)
      ? (call.recommendedPropertyIdsJson as string[])
      : [];
    const recommendedProperties =
      recommendedIds.length > 0
        ? await tx.property.findMany({
            where: { companyId: scope.companyId, id: { in: recommendedIds }, status: "AVAILABLE" },
            select: {
              id: true,
              title: true,
              location: true,
              propertyType: true,
              bhk: true,
              price: true,
              status: true,
            },
          })
        : [];

    return {
      ...call,
      // Recording storage key is NEVER exposed on general call detail payload
      recordingStorageKey: undefined,
      hasRecording: Boolean(call.consentRecorded && call.recordingStorageKey),
      recommendedProperties,
    };
  });
}

export async function getVoiceCallRecording(
  ctx: AuthContext,
  callId: string,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "leads:write");
  const scope = resolveCrmScope(ctx, targetCompanyId);

  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, async (tx) => {
    const call = await tx.voiceCallLog.findFirst({
      where: {
        id: callId,
        companyId: scope.companyId,
        ...(scope.scopedUserId
          ? {
              OR: [
                { assignedToUserId: scope.scopedUserId },
                { lead: { assignedToUserId: scope.scopedUserId } },
              ],
            }
          : {}),
      },
    });
    if (!call) {
      throw new ServiceError("CALL_NOT_FOUND", "Voice call not found or access denied.", 404);
    }
    if (!call.consentRecorded || !call.recordingStorageKey) {
      throw new ServiceError(
        "RECORDING_NOT_AVAILABLE",
        "No consented call recording is available for this call.",
        404
      );
    }
    if (call.recordingRetentionUntil && call.recordingRetentionUntil <= new Date()) {
      await tx.voiceCallLog.update({
        where: { id: call.id },
        data: { recordingStorageKey: null },
      });
      throw new ServiceError(
        "RECORDING_EXPIRED",
        "Call recording has exceeded its retention period and has been purged.",
        410
      );
    }

    await writeAuditLog(
      {
        companyId: scope.companyId,
        actorUserId: ctx.userId,
        action: "voice.recording_accessed",
        resourceType: "voice_call_log",
        resourceId: call.id,
        metadata: { retentionUntil: call.recordingRetentionUntil?.toISOString() ?? null },
        ipAddress,
      },
      tx
    );

    return {
      callId: call.id,
      consentRecorded: true,
      consentEvidence: call.recordingConsentEvidence,
      retentionUntil: call.recordingRetentionUntil?.toISOString() ?? null,
      providerMode: call.providerMode,
      privateMediaDescriptor: `internal-vault:${call.id}`,
      notice: "Simulated call mode produces metadata-only vault descriptors; zero external audio stored.",
    };
  });
}

export async function listVoiceEligibleLeads(ctx: AuthContext, targetCompanyId?: string) {
  const scope = resolveCrmScope(ctx, targetCompanyId);
  return runInTenantTransaction(scope.companyId, scope.isSuperAdmin, (tx) =>
    tx.lead.findMany({
      where: {
        companyId: scope.companyId,
        archivedAt: null,
        phone: { not: null },
        ...(scope.scopedUserId ? { assignedToUserId: scope.scopedUserId } : {}),
      },
      orderBy: [{ voiceOptIn: "desc" }, { createdAt: "desc" }],
      take: 50,
      select: {
        id: true,
        fullName: true,
        phone: true,
        status: true,
        voiceOptIn: true,
        voiceConsentSource: true,
        voiceConsentRecordedAt: true,
      },
    })
  );
}
