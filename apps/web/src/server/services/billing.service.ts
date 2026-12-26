import { Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, requirePermission } from "@/server/security/rbac";
import { resolveSelectedTenant } from "@/server/services/tenant-context.service";

export type ConfiguredLimit = number | null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractConfiguredLimit(settingsJson: unknown, keys: string[]): ConfiguredLimit {
  if (!isRecord(settingsJson)) return null;

  const candidates: unknown[] = [
    settingsJson.billingLimits,
    settingsJson.limits,
    settingsJson.planLimits,
  ];

  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    for (const key of keys) {
      const value = candidate[key];
      if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
        return value;
      }
    }
  }

  for (const key of keys) {
    const value = settingsJson[key];
    if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
      return value;
    }
  }

  return null;
}

export async function getBillingOverview(ctx: AuthContext, requestedCompanyId?: string) {
  requirePermission(ctx, "company:billing:manage");
  const selection = await resolveSelectedTenant(ctx, requestedCompanyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError(
      "TENANT_REQUIRED",
      "Select a tenant before viewing billing.",
      400
    );
  }
  const companyId = selection.selectedCompanyId;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const company = await tx.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        name: true,
        planTier: true,
        status: true,
        currency: true,
        settingsJson: true,
      },
    });
    if (!company) {
      throw new ServiceError("COMPANY_NOT_FOUND", "Tenant was not found.", 404);
    }

    const [
      users,
      leads,
      properties,
      campaigns,
      aiRuns,
      voiceConfig,
      aiConfigs,
    ] = await Promise.all([
      tx.user.count({ where: { companyId } }),
      tx.lead.count({ where: { companyId, archivedAt: null } }),
      tx.property.count({ where: { companyId } }),
      tx.campaign.count({ where: { companyId } }),
      tx.aiAgentRun.count({ where: { companyId } }),
      tx.voiceAgentConfig.findUnique({
        where: { companyId },
        select: { dailyCallLimit: true, recordingRetentionDays: true },
      }),
      tx.aiAgentConfig.findMany({
        where: { companyId },
        select: { dailyRunLimit: true, agentType: true, enabled: true },
      }),
    ]);

    const settings = company.settingsJson as Prisma.JsonValue;
    const applicationUsage = [
      { key: "users", label: "Team members", value: users },
      { key: "activeLeads", label: "Active leads", value: leads },
      { key: "properties", label: "Properties", value: properties },
      { key: "campaigns", label: "Campaigns", value: campaigns },
      { key: "aiAgentRuns", label: "AI agent runs", value: aiRuns },
    ];

    const configuredLimits = applicationUsage.map((item) => ({
      key: item.key,
      label: item.label,
      limit: extractConfiguredLimit(settings, [
        item.key,
        item.key === "users" ? "teamMembers" : item.key,
        item.key === "activeLeads" ? "leads" : item.key,
        item.key === "aiAgentRuns" ? "aiRuns" : item.key,
      ]),
    }));

    return {
      tenant: {
        id: company.id,
        name: company.name,
        planTier: company.planTier,
        status: company.status,
        currency: company.currency,
      },
      applicationUsage,
      configuredLimits,
      operationalLimits: {
        voiceDailyCallLimit:
          voiceConfig?.dailyCallLimit !== undefined
            ? voiceConfig.dailyCallLimit
            : null,
        voiceRecordingRetentionDays:
          voiceConfig?.recordingRetentionDays !== undefined
            ? voiceConfig.recordingRetentionDays
            : null,
        aiAgentDailyRunLimits: aiConfigs.map((config) => ({
          agentType: config.agentType,
          enabled: config.enabled,
          dailyRunLimit: config.dailyRunLimit,
        })),
      },
      externalSubscription: {
        status: "NOT_CONFIGURED",
        invoiceHistory: "NOT_CONFIGURED",
        renewalDate: "NOT_CONFIGURED",
        billingAmount: "NOT_CONFIGURED",
      },
    };
  });
}
