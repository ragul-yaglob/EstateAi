import { describe, expect, it } from "vitest";
import { WORKFLOW_PRESET_BLUEPRINTS } from "@/lib/workflow-constants";
import {
  buildCampaignMessageDraft,
  buildCampaignOptimizationRecommendations,
  deriveCampaignAudienceFilter,
  renderPersonalizedCampaignMessage,
} from "@/server/services/campaign-ai";

describe("Stage 10 Phase 4 campaign assistance", () => {
  it("uses objective, CRM and ML signals to build a bounded audience filter", () => {
    expect(
      deriveCampaignAudienceFilter({
        objective: "Convert qualified buyers interested in Whitefield",
        statusCounts: { QUALIFIED: 8, NEW: 3 },
        locationCounts: [
          { location: "Whitefield", count: 6 },
          { location: "Indiranagar", count: 4 },
        ],
        scoredLeadIds: ["lead-1", "lead-1", ...Array.from({ length: 60 }, (_, i) => `lead-${i + 2}`)],
      })
    ).toEqual({
      leadStatuses: ["QUALIFIED", "SITE_VISIT", "NEGOTIATION"],
      intent: "BUY",
      preferredLocation: "Whitefield",
      leadIds: Array.from({ length: 50 }, (_, i) => `lead-${i + 1}`),
    });
  });

  it("produces editable channel copy and renders recipient-specific fields", () => {
    const draft = buildCampaignMessageDraft("WHATSAPP");
    expect(draft.bodyPreview).toContain("{{firstName}}");
    expect(
      renderPersonalizedCampaignMessage(draft.bodyPreview, {
        fullName: "Asha Rao",
        preferredLocation: "Whitefield",
        intent: "BUY",
      })
    ).toContain("Hi Asha,");
    expect(
      renderPersonalizedCampaignMessage(draft.bodyPreview, { fullName: "Ravi" })
    ).toContain("your preferred area");
    expect(buildCampaignMessageDraft("EMAIL").subject).toContain("{{preferredLocation}}");
    expect(buildCampaignMessageDraft("VOICE").bodyPreview).toContain("simulated");
  });

  it("returns measurable performance recommendations without treating simulation as delivery", () => {
    const result = buildCampaignOptimizationRecommendations({
      simulatedSent: 10,
      suppressed: 3,
      audienceSize: 10,
      engagementEvents: 0,
      historicalEngagementRate: 0.2,
    });

    expect(result.suppressionRate).toBe(0.3);
    expect(result.engagementRate).toBe(0);
    expect(result.recommendations.map((item) => item.title)).toEqual([
      "Refine the audience using current consent",
      "Review the call to action",
    ]);
  });

  it("keeps the recommended follow-up workflow draft limited to CRM task creation", () => {
    const preset = WORKFLOW_PRESET_BLUEPRINTS.find(
      (item) => item.key === "campaign-lead-follow-up"
    );

    expect(preset).toBeDefined();
    expect(preset?.nodes.map((node) => node.type)).toEqual(["TRIGGER", "CRM_CREATE_FOLLOW_UP"]);
    expect(preset?.description).toContain("does not send communications");
  });
});
