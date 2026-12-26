import { CommunicationChannel, LeadIntent, LeadStatus } from "@prisma/client";
import { renderEmailTemplateString } from "@/server/services/email.service";

type CampaignSegmentInput = {
  objective: string;
  statusCounts: Partial<Record<LeadStatus, number>>;
  locationCounts: Array<{ location: string; count: number }>;
  scoredLeadIds?: string[];
};

export function deriveCampaignAudienceFilter(input: CampaignSegmentInput): Record<string, unknown> {
  const objective = input.objective.toLowerCase();
  let leadStatuses: LeadStatus[];

  if (/\b(re-engage|reengage|inactive|follow.?up|win.?back)\b/.test(objective)) {
    leadStatuses = ["CONTACTED", "INTERESTED", "FOLLOW_UP"];
  } else if (/\b(close|convert|conversion|high.?intent|qualified|site visit|negotiat)\b/.test(objective)) {
    leadStatuses = ["QUALIFIED", "SITE_VISIT", "NEGOTIATION"];
  } else if (/\b(new|acqui|prospect|awareness)\b/.test(objective)) {
    leadStatuses = ["NEW", "CONTACTED"];
  } else {
    const activeStatuses: LeadStatus[] = ["NEW", "CONTACTED", "QUALIFIED"];
    leadStatuses = activeStatuses
      .filter((status) => (input.statusCounts[status] ?? 0) > 0)
      .sort((left, right) => (input.statusCounts[right] ?? 0) - (input.statusCounts[left] ?? 0))
      .slice(0, 2);
    if (leadStatuses.length === 0) {
      leadStatuses = ["NEW", "CONTACTED", "QUALIFIED"];
    }
  }

  const intent: LeadIntent | undefined = /\b(rent|rental|lease)\b/.test(objective)
    ? "RENT"
    : /\b(invest|investment)\b/.test(objective)
      ? "INVEST"
      : /\b(buy|buyers?|purchase|purchasers?)\b/.test(objective)
        ? "BUY"
        : undefined;
  const preferredLocation = input.locationCounts
    .map((item) => item.location.trim())
    .find((location) => location && objective.includes(location.toLowerCase()));
  const scoredLeadIds = [...new Set(input.scoredLeadIds ?? [])].slice(0, 50);

  return {
    leadStatuses,
    ...(intent ? { intent } : {}),
    ...(preferredLocation ? { preferredLocation } : {}),
    ...(scoredLeadIds.length ? { leadIds: scoredLeadIds } : {}),
  };
}

export function buildCampaignMessageDraft(
  channel: CommunicationChannel
): { subject?: string; bodyPreview: string; language: string } {
  if (channel === "EMAIL") {
    return {
      subject: "Property options for {{preferredLocation}}",
      bodyPreview:
        "Hi {{firstName}},\n\nWe have found options that may fit your {{intent}} search in {{preferredLocation}}. Reply if you would like a curated shortlist or a follow-up.\n\nYou can opt out at any time.",
      language: "en",
    };
  }

  if (channel === "VOICE") {
    return {
      bodyPreview:
        "Hello {{firstName}}. This is a simulated follow-up about your {{intent}} search in {{preferredLocation}}. Would you like to review a shortlist?",
      language: "en",
    };
  }

  return {
    bodyPreview:
      "Hi {{firstName}}, we have options aligned with your {{intent}} search in {{preferredLocation}}. Reply if you would like a curated shortlist.",
    language: "en",
  };
}

export function renderPersonalizedCampaignMessage(
  template: string,
  values: { fullName: string; preferredLocation?: string | null; intent?: string | null }
): string {
  const firstName = values.fullName.trim().split(/\s+/)[0] || "there";
  return renderEmailTemplateString(template, {
    firstName,
    fullName: values.fullName.trim() || "there",
    preferredLocation: values.preferredLocation?.trim() || "your preferred area",
    intent: values.intent?.toLowerCase() || "property",
  });
}

export function buildCampaignOptimizationRecommendations(metrics: {
  simulatedSent: number;
  suppressed: number;
  audienceSize: number;
  engagementEvents: number;
  historicalEngagementRate: number | null;
}) {
  const suppressionRate = metrics.audienceSize > 0 ? metrics.suppressed / metrics.audienceSize : 0;
  const engagementRate =
    metrics.simulatedSent > 0 ? metrics.engagementEvents / metrics.simulatedSent : 0;
  const recommendations: Array<{ title: string; explanation: string; priority: "HIGH" | "MEDIUM" | "LOW" }> = [];

  if (suppressionRate >= 0.15) {
    recommendations.push({
      title: "Refine the audience using current consent",
      explanation: `${Math.round(suppressionRate * 100)}% of materialized recipients were suppressed. Refresh the segment; execution-time consent and suppression checks remain authoritative.`,
      priority: "HIGH",
    });
  }

  if (metrics.simulatedSent > 0 && metrics.engagementEvents === 0) {
    recommendations.push({
      title: "Review the call to action",
      explanation: "No engagement events were recorded. Test a clearer, channel-appropriate call to action before requesting approval for another draft.",
      priority: "MEDIUM",
    });
  } else if (
    metrics.historicalEngagementRate !== null &&
    engagementRate < metrics.historicalEngagementRate
  ) {
    recommendations.push({
      title: "Compare against stronger campaign variants",
      explanation: "This campaign's observed engagement rate is below the tenant's same-channel historical rate.",
      priority: "MEDIUM",
    });
  }

  if (recommendations.length === 0) {
    recommendations.push({
      title: "Keep the current segment and review timing",
      explanation: "There is no strong negative signal in the available campaign events. Compare future SIMULATED outcomes before changing the workflow.",
      priority: "LOW",
    });
  }

  return {
    suppressionRate,
    engagementRate,
    recommendations,
  };
}
