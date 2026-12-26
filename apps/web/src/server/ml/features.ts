import type { Prisma } from "@prisma/client";

export const FEATURE_SCHEMA_VERSION = "FEAT_V1";
export const DEFAULT_ML_SNAPSHOT_RETENTION_DAYS = 180;
export const DEFAULT_ML_FORECAST_RETENTION_DAYS = 90;
export const MIN_ML_RETENTION_DAYS = 30;
export const MAX_ML_RETENTION_DAYS = 365;

/** A prediction's feature vector is stale as soon as its source lead or event signals change. */
export function isFeatureSnapshotFreshForLead(
  featureCutoffAt: Date | null | undefined,
  latestSignalAt: Date
): boolean {
  return featureCutoffAt instanceof Date && featureCutoffAt.getTime() >= latestSignalAt.getTime();
}

export function maxSignalDate(...dates: Array<Date | null | undefined>): Date | null {
  let latest: Date | null = null;
  for (const d of dates) {
    if (d instanceof Date && (!latest || d.getTime() > latest.getTime())) {
      latest = d;
    }
  }
  return latest;
}

/**
 * Computes the latest timestamp across a lead's record and its event-derived signal tables
 * (`communication_logs`, `voice_call_logs`, `follow_ups`, `lead_property_interests`,
 * and `lead_activities`) so batch prediction freshness invalidates when new events arrive.
 */
export async function computeLatestSignalAtByLead(
  tx: Prisma.TransactionClient,
  companyId: string,
  leads: Array<{ id: string; updatedAt: Date }>,
  now: Date = new Date()
): Promise<Map<string, Date>> {
  const latestByLead = new Map<string, Date>(
    leads.map((lead) => [lead.id, lead.updatedAt])
  );
  if (leads.length === 0) return latestByLead;

  const leadIds = leads.map((lead) => lead.id);
  const bump = (leadId: string | null | undefined, ...candidates: Array<Date | null | undefined>) => {
    if (!leadId) return;
    const current = latestByLead.get(leadId);
    const next = maxSignalDate(current, ...candidates);
    if (next) latestByLead.set(leadId, next);
  };

  const [comms, voiceCalls, followUps, overdueFollowUps, interests, activities] = await Promise.all([
    tx.communicationLog.groupBy({
      by: ["leadId"],
      where: { companyId, leadId: { in: leadIds } },
      _max: { createdAt: true, openedAt: true, clickedAt: true },
    }),
    tx.voiceCallLog.groupBy({
      by: ["leadId"],
      where: { companyId, leadId: { in: leadIds } },
      _max: { createdAt: true },
    }),
    tx.followUp.groupBy({
      by: ["leadId"],
      where: { companyId, leadId: { in: leadIds } },
      _max: { createdAt: true, updatedAt: true, completedAt: true },
    }),
    tx.followUp.groupBy({
      by: ["leadId"],
      where: {
        companyId,
        leadId: { in: leadIds },
        status: "PENDING",
        dueAt: { lte: now },
      },
      _max: { dueAt: true },
    }),
    tx.leadPropertyInterest.groupBy({
      by: ["leadId"],
      where: { companyId, leadId: { in: leadIds } },
      _max: { createdAt: true },
    }),
    tx.leadActivity.groupBy({
      by: ["leadId"],
      where: { companyId, leadId: { in: leadIds } },
      _max: { createdAt: true },
    }),
  ]);

  for (const row of comms) {
    bump(row.leadId, row._max.createdAt, row._max.openedAt, row._max.clickedAt);
  }
  for (const row of voiceCalls) {
    bump(row.leadId, row._max.createdAt);
  }
  for (const row of followUps) {
    bump(row.leadId, row._max.createdAt, row._max.updatedAt, row._max.completedAt);
  }
  for (const row of overdueFollowUps) {
    bump(row.leadId, row._max?.dueAt);
  }
  for (const row of interests) {
    bump(row.leadId, row._max.createdAt);
  }
  for (const row of activities) {
    bump(row.leadId, row._max.createdAt);
  }

  return latestByLead;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RawTemporalLeadSignals {
  companyId: string;
  leadId: string;
  cutoffAt: Date;
  leadCreatedAt: Date;
  source: string;
  intent: string;
  priority: string;
  preferredPropertyType: string | null;
  preferredBhk: number | null;
  budgetMin: number | null;
  budgetMax: number | null;
  hasPreferredLocation: boolean;
  hasPurchaseTimeline: boolean;
  whatsappOptIn: boolean;
  emailOptIn: boolean;
  voiceOptIn: boolean;
  outboundMessages7d: number;
  inboundReplies7d: number;
  inboundReplies30d: number;
  emailOpens30d: number;
  emailClicks30d: number;
  voiceCallsAnswered30d: number;
  voiceCallsMissed30d: number;
  voiceQualifiedCalls30d: number;
  followupsCompleted30d: number;
  followupsOverdueAtCutoff: number;
  propertyInterestsCount: number;
  activitiesCount30d: number;
  daysSinceLastInbound: number | null;
  siteVisitActivityCount: number;
}

export interface LeadFeatureSnapshotPayload {
  companyId: string;
  leadId: string;
  cutoffAt: Date;
  featureSchemaVersion: string;
  leadSource: string;
  leadIntent: string;
  leadPriority: string;
  preferredPropertyType: string | null;
  preferredBhk: number | null;
  hasBudgetRange: boolean;
  budgetMidpointBucket: string;
  hasPreferredLocation: boolean;
  hasPurchaseTimeline: boolean;
  whatsappOptIn: boolean;
  emailOptIn: boolean;
  voiceOptIn: boolean;
  leadAgeDays: number;
  outboundMessages7d: number;
  inboundReplies7d: number;
  inboundReplies30d: number;
  emailOpens30d: number;
  emailClicks30d: number;
  voiceCallsAnswered30d: number;
  voiceCallsMissed30d: number;
  voiceQualifiedCalls30d: number;
  followupsCompleted30d: number;
  followupsOverdueAtCutoff: number;
  propertyInterestsCount: number;
  activitiesCount30d: number;
  daysSinceLastInbound: number | null;
  siteVisitActivityCount: number;
  featuresJson: Record<string, string | number | boolean | null>;
}

/**
 * Resolves a bounded retention expiration timestamp (clamped to [30, 365] days).
 */
export function resolveMlRetentionExpiry(
  now: Date = new Date(),
  retentionDays: number = DEFAULT_ML_SNAPSHOT_RETENTION_DAYS
): Date {
  const safeDays = Math.max(
    MIN_ML_RETENTION_DAYS,
    Math.min(MAX_ML_RETENTION_DAYS, Math.trunc(retentionDays))
  );
  return new Date(now.getTime() + safeDays * DAY_MS);
}

/**
 * Maps numeric budget bounds into coarse non-PII INR buckets.
 */
export function bucketBudgetMidpoint(
  budgetMin: number | null,
  budgetMax: number | null
): string {
  const vals = [budgetMin, budgetMax].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0
  );
  if (vals.length === 0) return "UNSPECIFIED";
  const midpoint = vals.reduce((sum, n) => sum + n, 0) / vals.length;
  if (midpoint < 2_500_000) return "UNDER_25L";
  if (midpoint < 5_000_000) return "25L_TO_50L";
  if (midpoint < 10_000_000) return "50L_TO_1CR";
  if (midpoint < 20_000_000) return "1CR_TO_2CR";
  return "OVER_2CR";
}

function clampNonNegativeInt(n: number | null | undefined): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return 0;
  return Math.max(0, Math.trunc(n));
}

/**
 * Builds a strictly allowlisted, PII-free numeric/boolean/coarse-categorical snapshot payload.
 * Never reads live `lead.status`, `convertedAt`, `lostAt`, or raw text/PII fields.
 */
export function buildFeatureSnapshotPayload(
  signals: RawTemporalLeadSignals
): LeadFeatureSnapshotPayload {
  const leadAgeDays = Math.max(
    0,
    Math.floor((signals.cutoffAt.getTime() - signals.leadCreatedAt.getTime()) / DAY_MS)
  );
  const hasBudgetRange = signals.budgetMin !== null || signals.budgetMax !== null;
  const budgetMidpointBucket = bucketBudgetMidpoint(signals.budgetMin, signals.budgetMax);
  const daysSinceLastInbound =
    signals.daysSinceLastInbound !== null && Number.isFinite(signals.daysSinceLastInbound)
      ? Math.max(0, Math.trunc(signals.daysSinceLastInbound))
      : null;

  const normalized = {
    lead_source: signals.source,
    lead_intent: signals.intent,
    lead_priority: signals.priority,
    preferred_property_type: signals.preferredPropertyType,
    preferred_bhk: signals.preferredBhk,
    has_budget_range: hasBudgetRange,
    budget_midpoint_bucket: budgetMidpointBucket,
    has_preferred_location: signals.hasPreferredLocation,
    has_purchase_timeline: signals.hasPurchaseTimeline,
    whatsapp_opt_in: signals.whatsappOptIn,
    email_opt_in: signals.emailOptIn,
    voice_opt_in: signals.voiceOptIn,
    lead_age_days: leadAgeDays,
    outbound_messages_7d: clampNonNegativeInt(signals.outboundMessages7d),
    inbound_replies_7d: clampNonNegativeInt(signals.inboundReplies7d),
    inbound_replies_30d: clampNonNegativeInt(signals.inboundReplies30d),
    email_opens_30d: clampNonNegativeInt(signals.emailOpens30d),
    email_clicks_30d: clampNonNegativeInt(signals.emailClicks30d),
    voice_calls_answered_30d: clampNonNegativeInt(signals.voiceCallsAnswered30d),
    voice_calls_missed_30d: clampNonNegativeInt(signals.voiceCallsMissed30d),
    voice_qualified_calls_30d: clampNonNegativeInt(signals.voiceQualifiedCalls30d),
    followups_completed_30d: clampNonNegativeInt(signals.followupsCompleted30d),
    followups_overdue_at_cutoff: clampNonNegativeInt(signals.followupsOverdueAtCutoff),
    property_interests_count: clampNonNegativeInt(signals.propertyInterestsCount),
    activities_count_30d: clampNonNegativeInt(signals.activitiesCount30d),
    days_since_last_inbound: daysSinceLastInbound,
    site_visit_activity_count: clampNonNegativeInt(signals.siteVisitActivityCount),
  };

  return {
    companyId: signals.companyId,
    leadId: signals.leadId,
    cutoffAt: signals.cutoffAt,
    featureSchemaVersion: FEATURE_SCHEMA_VERSION,
    leadSource: normalized.lead_source,
    leadIntent: normalized.lead_intent,
    leadPriority: normalized.lead_priority,
    preferredPropertyType: normalized.preferred_property_type,
    preferredBhk: normalized.preferred_bhk,
    hasBudgetRange: normalized.has_budget_range,
    budgetMidpointBucket: normalized.budget_midpoint_bucket,
    hasPreferredLocation: normalized.has_preferred_location,
    hasPurchaseTimeline: normalized.has_purchase_timeline,
    whatsappOptIn: normalized.whatsapp_opt_in,
    emailOptIn: normalized.email_opt_in,
    voiceOptIn: normalized.voice_opt_in,
    leadAgeDays: normalized.lead_age_days,
    outboundMessages7d: normalized.outbound_messages_7d,
    inboundReplies7d: normalized.inbound_replies_7d,
    inboundReplies30d: normalized.inbound_replies_30d,
    emailOpens30d: normalized.email_opens_30d,
    emailClicks30d: normalized.email_clicks_30d,
    voiceCallsAnswered30d: normalized.voice_calls_answered_30d,
    voiceCallsMissed30d: normalized.voice_calls_missed_30d,
    voiceQualifiedCalls30d: normalized.voice_qualified_calls_30d,
    followupsCompleted30d: normalized.followups_completed_30d,
    followupsOverdueAtCutoff: normalized.followups_overdue_at_cutoff,
    propertyInterestsCount: normalized.property_interests_count,
    activitiesCount30d: normalized.activities_count_30d,
    daysSinceLastInbound: normalized.days_since_last_inbound,
    siteVisitActivityCount: normalized.site_visit_activity_count,
    featuresJson: normalized,
  };
}

/**
 * Extracts leakage-safe temporal features strictly bounded by `createdAt <= cutoffAt`
 * (and completed/opened/clicked timestamps `<= cutoffAt`) within a tenant transaction.
 * Returns null if the lead does not belong to `companyId` or was created after `cutoffAt`.
 */
export async function extractLeakageSafeLeadFeatures(
  tx: Prisma.TransactionClient,
  companyId: string,
  leadId: string,
  cutoffAt: Date = new Date()
): Promise<LeadFeatureSnapshotPayload | null> {
  const lead = await tx.lead.findFirst({
    where: { id: leadId, companyId },
    select: {
      id: true,
      companyId: true,
      createdAt: true,
      source: true,
      intent: true,
      priority: true,
      preferredPropertyType: true,
      preferredBhk: true,
      budgetMin: true,
      budgetMax: true,
      preferredLocation: true,
      purchaseTimeline: true,
      whatsappOptIn: true,
      emailOptIn: true,
      voiceOptIn: true,
    },
  });

  if (!lead || lead.createdAt.getTime() > cutoffAt.getTime()) {
    return null;
  }

  const window7d = new Date(cutoffAt.getTime() - 7 * DAY_MS);
  const window30d = new Date(cutoffAt.getTime() - 30 * DAY_MS);

  const [
    outboundMessages7d,
    inboundReplies7d,
    inboundReplies30d,
    emailOpens30d,
    emailClicks30d,
    voiceCallsAnswered30d,
    voiceCallsMissed30d,
    voiceQualifiedCalls30d,
    followupsCompleted30d,
    followupsOverdueAtCutoff,
    propertyInterestsCount,
    activitiesCount30d,
    siteVisitActivityCount,
    lastInbound,
  ] = await Promise.all([
    tx.communicationLog.count({
      where: {
        companyId,
        leadId,
        direction: "OUTBOUND",
        createdAt: { gte: window7d, lte: cutoffAt },
      },
    }),
    tx.communicationLog.count({
      where: {
        companyId,
        leadId,
        direction: "INBOUND",
        createdAt: { gte: window7d, lte: cutoffAt },
      },
    }),
    tx.communicationLog.count({
      where: {
        companyId,
        leadId,
        direction: "INBOUND",
        createdAt: { gte: window30d, lte: cutoffAt },
      },
    }),
    tx.communicationLog.count({
      where: {
        companyId,
        leadId,
        channel: "EMAIL",
        createdAt: { lte: cutoffAt },
        openedAt: { gte: window30d, lte: cutoffAt },
      },
    }),
    tx.communicationLog.count({
      where: {
        companyId,
        leadId,
        channel: "EMAIL",
        createdAt: { lte: cutoffAt },
        clickedAt: { gte: window30d, lte: cutoffAt },
      },
    }),
    tx.voiceCallLog.count({
      where: {
        companyId,
        leadId,
        status: { in: ["ANSWERED", "COMPLETED"] },
        createdAt: { gte: window30d, lte: cutoffAt },
      },
    }),
    tx.voiceCallLog.count({
      where: {
        companyId,
        leadId,
        status: { in: ["NO_ANSWER", "BUSY", "FAILED", "CANCELLED"] },
        createdAt: { gte: window30d, lte: cutoffAt },
      },
    }),
    tx.voiceCallLog.count({
      where: {
        companyId,
        leadId,
        qualifiedFromCall: true,
        createdAt: { gte: window30d, lte: cutoffAt },
      },
    }),
    tx.followUp.count({
      where: {
        companyId,
        leadId,
        status: "COMPLETED",
        createdAt: { lte: cutoffAt },
        completedAt: { gte: window30d, lte: cutoffAt },
      },
    }),
    tx.followUp.count({
      where: {
        companyId,
        leadId,
        createdAt: { lte: cutoffAt },
        dueAt: { lt: cutoffAt },
        status: { not: "CANCELLED" },
        OR: [{ completedAt: null }, { completedAt: { gt: cutoffAt } }],
      },
    }),
    tx.leadPropertyInterest.count({
      where: {
        companyId,
        leadId,
        createdAt: { lte: cutoffAt },
      },
    }),
    tx.leadActivity.count({
      where: {
        companyId,
        leadId,
        activityType: { notIn: ["CONVERTED", "STATUS_CHANGED"] },
        createdAt: { gte: window30d, lte: cutoffAt },
      },
    }),
    tx.followUp.count({
      where: {
        companyId,
        leadId,
        followUpType: "SITE_VISIT",
        createdAt: { lte: cutoffAt },
      },
    }),
    tx.communicationLog.findFirst({
      where: {
        companyId,
        leadId,
        direction: "INBOUND",
        createdAt: { lte: cutoffAt },
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);

  const daysSinceLastInbound = lastInbound
    ? Math.max(0, Math.floor((cutoffAt.getTime() - lastInbound.createdAt.getTime()) / DAY_MS))
    : null;

  return buildFeatureSnapshotPayload({
    companyId,
    leadId,
    cutoffAt,
    leadCreatedAt: lead.createdAt,
    source: lead.source,
    intent: lead.intent,
    priority: lead.priority,
    preferredPropertyType: lead.preferredPropertyType,
    preferredBhk: lead.preferredBhk,
    budgetMin: lead.budgetMin !== null ? Number(lead.budgetMin) : null,
    budgetMax: lead.budgetMax !== null ? Number(lead.budgetMax) : null,
    hasPreferredLocation: Boolean(lead.preferredLocation?.trim()),
    hasPurchaseTimeline: Boolean(lead.purchaseTimeline?.trim()),
    whatsappOptIn: lead.whatsappOptIn,
    emailOptIn: lead.emailOptIn,
    voiceOptIn: lead.voiceOptIn,
    outboundMessages7d,
    inboundReplies7d,
    inboundReplies30d,
    emailOpens30d,
    emailClicks30d,
    voiceCallsAnswered30d,
    voiceCallsMissed30d,
    voiceQualifiedCalls30d,
    followupsCompleted30d,
    followupsOverdueAtCutoff,
    propertyInterestsCount,
    activitiesCount30d,
    daysSinceLastInbound,
    siteVisitActivityCount,
  });
}

/**
 * Persists a point-in-time feature snapshot idempotently into `ai_lead_feature_snapshots`.
 */
export async function persistLeadFeatureSnapshot(
  tx: Prisma.TransactionClient,
  snapshot: LeadFeatureSnapshotPayload,
  options?: {
    labelConverted?: boolean | null;
    labelHorizonDays?: number | null;
    retentionDays?: number;
    now?: Date;
  }
) {
  const expiresAt = resolveMlRetentionExpiry(
    options?.now ?? new Date(),
    options?.retentionDays ?? DEFAULT_ML_SNAPSHOT_RETENTION_DAYS
  );

  return tx.aiLeadFeatureSnapshot.upsert({
    where: {
      companyId_leadId_cutoffAt_featureSchemaVersion: {
        companyId: snapshot.companyId,
        leadId: snapshot.leadId,
        cutoffAt: snapshot.cutoffAt,
        featureSchemaVersion: snapshot.featureSchemaVersion,
      },
    },
    create: {
      companyId: snapshot.companyId,
      leadId: snapshot.leadId,
      cutoffAt: snapshot.cutoffAt,
      featureSchemaVersion: snapshot.featureSchemaVersion,
      leadSource: snapshot.leadSource,
      leadIntent: snapshot.leadIntent,
      leadPriority: snapshot.leadPriority,
      preferredPropertyType: snapshot.preferredPropertyType,
      preferredBhk: snapshot.preferredBhk,
      hasBudgetRange: snapshot.hasBudgetRange,
      budgetMidpointBucket: snapshot.budgetMidpointBucket,
      hasPreferredLocation: snapshot.hasPreferredLocation,
      hasPurchaseTimeline: snapshot.hasPurchaseTimeline,
      whatsappOptIn: snapshot.whatsappOptIn,
      emailOptIn: snapshot.emailOptIn,
      voiceOptIn: snapshot.voiceOptIn,
      leadAgeDays: snapshot.leadAgeDays,
      outboundMessages7d: snapshot.outboundMessages7d,
      inboundReplies7d: snapshot.inboundReplies7d,
      inboundReplies30d: snapshot.inboundReplies30d,
      emailOpens30d: snapshot.emailOpens30d,
      emailClicks30d: snapshot.emailClicks30d,
      voiceCallsAnswered30d: snapshot.voiceCallsAnswered30d,
      voiceCallsMissed30d: snapshot.voiceCallsMissed30d,
      voiceQualifiedCalls30d: snapshot.voiceQualifiedCalls30d,
      followupsCompleted30d: snapshot.followupsCompleted30d,
      followupsOverdueAtCutoff: snapshot.followupsOverdueAtCutoff,
      propertyInterestsCount: snapshot.propertyInterestsCount,
      activitiesCount30d: snapshot.activitiesCount30d,
      daysSinceLastInbound: snapshot.daysSinceLastInbound,
      siteVisitActivityCount: snapshot.siteVisitActivityCount,
      featuresJson: snapshot.featuresJson as Prisma.InputJsonValue,
      labelConverted: options?.labelConverted ?? null,
      labelHorizonDays: options?.labelHorizonDays ?? null,
      expiresAt,
    },
    update: {
      featuresJson: snapshot.featuresJson as Prisma.InputJsonValue,
      labelConverted: options?.labelConverted ?? undefined,
      labelHorizonDays: options?.labelHorizonDays ?? undefined,
      expiresAt,
    },
  });
}
