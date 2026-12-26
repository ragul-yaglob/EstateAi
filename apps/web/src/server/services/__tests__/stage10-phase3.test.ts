import { describe, expect, it } from "vitest";
import {
  evaluateRecipientCompliance,
  isValidCampaignTransition,
} from "@/server/services/campaign.service";
import {
  campaignAudiencePreviewSchema,
  campaignListQuerySchema,
  campaignRecipientsQuerySchema,
  campaignAnalyticsQuerySchema,
  executeSimulatedCampaignSchema,
  materializeRecipientsSchema,
  updateCampaignSchema,
} from "@/server/validation/stage10";

describe("Stage 10 Phase 3 — Campaign Validation & Compliance", () => {
  it("validates campaign query, update, preview, and execution schemas", () => {
    expect(
      campaignAnalyticsQuerySchema.parse({
        from: "2026-01-01T00:00:00.000Z",
        to: "2026-01-31T23:59:59.000Z",
        channel: "EMAIL",
        status: "COMPLETED",
        compareIds: "123e4567-e89b-12d3-a456-426614174000,invalid",
      })
    ).toMatchObject({
      channel: "EMAIL",
      status: "COMPLETED",
      compareIds: ["123e4567-e89b-12d3-a456-426614174000"],
    });
    expect(
      campaignListQuerySchema.parse({
        search: "Villa",
        channel: "WHATSAPP",
        status: "DRAFT",
        page: "2",
        limit: "10",
      })
    ).toMatchObject({
      search: "Villa",
      channel: "WHATSAPP",
      status: "DRAFT",
      page: 2,
      limit: 10,
    });

    expect(
      updateCampaignSchema.parse({
        name: "Updated Campaign",
        audience: {
          name: "Qualified Buyers",
          filterJson: { leadStatuses: ["QUALIFIED"], intent: "BUY" },
        },
        message: {
          bodyPreview: "Updated message body",
        },
      }).name
    ).toBe("Updated Campaign");

    expect(
      campaignAudiencePreviewSchema.parse({
        channel: "EMAIL",
        filterJson: { preferredLocation: "Whitefield" },
      }).limit
    ).toBe(50);

    expect(materializeRecipientsSchema.parse({}).limit).toBe(50);
    expect(executeSimulatedCampaignSchema.parse({}).batchSize).toBe(25);
    expect(campaignRecipientsQuerySchema.parse({}).page).toBe(1);
  });

  it("enforces campaign lifecycle transitions", () => {
    expect(isValidCampaignTransition("DRAFT", "PENDING_APPROVAL")).toBe(true);
    expect(isValidCampaignTransition("PENDING_APPROVAL", "APPROVED")).toBe(true);
    expect(isValidCampaignTransition("APPROVED", "SCHEDULED")).toBe(true);
    expect(isValidCampaignTransition("DRAFT", "RUNNING")).toBe(false);
    expect(isValidCampaignTransition("COMPLETED", "RUNNING")).toBe(false);
  });

  it("enforces WhatsApp opt-in and phone presence", () => {
    const ctx = {
      channel: "WHATSAPP" as const,
      requireOptIn: true,
      suppressedEmails: new Set<string>(),
      voiceOptOutPhones: new Set<string>(),
      globalDndPhones: new Set<string>(),
      platformVoiceBlocked: false,
    };

    expect(evaluateRecipientCompliance({ phone: null, whatsappOptIn: true }, ctx)).toEqual({
      eligible: false,
      suppressionReason: "MISSING_PHONE",
    });
    expect(
      evaluateRecipientCompliance({ phone: "+919876543210", whatsappOptIn: false }, ctx)
    ).toEqual({
      eligible: false,
      suppressionReason: "WHATSAPP_OPT_OUT",
    });
    expect(evaluateRecipientCompliance({ phone: "+919876543210" }, ctx)).toEqual({
      eligible: false,
      suppressionReason: "WHATSAPP_OPT_OUT",
    });
    expect(
      evaluateRecipientCompliance(
        {
          phone: "+919876543210",
          whatsappOptIn: true,
          whatsappOptedOutAt: new Date(),
        },
        ctx
      )
    ).toEqual({
      eligible: false,
      suppressionReason: "WHATSAPP_OPT_OUT",
    });
    expect(
      evaluateRecipientCompliance({ phone: "+919876543210", whatsappOptIn: true }, ctx)
    ).toEqual({
      eligible: true,
      suppressionReason: null,
    });
    ctx.requireOptIn = false;
    expect(evaluateRecipientCompliance({ phone: "+919876543210" }, ctx)).toEqual({
      eligible: false,
      suppressionReason: "WHATSAPP_OPT_OUT",
    });
  });

  it("enforces Email suppression list and unsubscribe status", () => {
    const ctx = {
      channel: "EMAIL" as const,
      requireOptIn: true,
      suppressedEmails: new Set(["blocked@example.com"]),
      voiceOptOutPhones: new Set<string>(),
      globalDndPhones: new Set<string>(),
      platformVoiceBlocked: false,
    };

    expect(evaluateRecipientCompliance({ email: null }, ctx)).toEqual({
      eligible: false,
      suppressionReason: "MISSING_EMAIL",
    });
    expect(
      evaluateRecipientCompliance({ email: "Blocked@Example.com", emailOptIn: true }, ctx)
    ).toEqual({
      eligible: false,
      suppressionReason: "EMAIL_SUPPRESSION",
    });
    expect(
      evaluateRecipientCompliance(
        { email: "unsub@example.com", emailOptIn: true, emailUnsubscribedAt: new Date() },
        ctx
      )
    ).toEqual({
      eligible: false,
      suppressionReason: "EMAIL_UNSUBSCRIBED",
    });
    expect(
      evaluateRecipientCompliance({ email: "ok@example.com", emailOptIn: true }, ctx)
    ).toEqual({
      eligible: true,
      suppressionReason: null,
    });
    expect(evaluateRecipientCompliance({ email: "unknown@example.com" }, ctx)).toEqual({
      eligible: false,
      suppressionReason: "EMAIL_UNSUBSCRIBED",
    });
    ctx.requireOptIn = false;
    expect(evaluateRecipientCompliance({ email: "no-consent@example.com" }, ctx)).toEqual({
      eligible: false,
      suppressionReason: "EMAIL_UNSUBSCRIBED",
    });
  });

  it("enforces strict Voice opt-in, tenant opt-out, global DND, and platform switch", () => {
    const baseCtx = {
      channel: "VOICE" as const,
      requireOptIn: true,
      suppressedEmails: new Set<string>(),
      voiceOptOutPhones: new Set(["+919111111111"]),
      globalDndPhones: new Set(["+919222222222"]),
      platformVoiceBlocked: false,
    };

    expect(
      evaluateRecipientCompliance({ phone: "+919000000000", voiceOptIn: false }, baseCtx)
    ).toEqual({
      eligible: false,
      suppressionReason: "VOICE_OPT_IN_REQUIRED",
    });
    expect(
      evaluateRecipientCompliance({ phone: "+919111111111", voiceOptIn: true }, baseCtx)
    ).toEqual({
      eligible: false,
      suppressionReason: "TENANT_VOICE_OPT_OUT",
    });
    expect(
      evaluateRecipientCompliance({ phone: "+919222222222", voiceOptIn: true }, baseCtx)
    ).toEqual({
      eligible: false,
      suppressionReason: "GLOBAL_VOICE_DND",
    });
    expect(
      evaluateRecipientCompliance(
        { phone: "+919333333333", voiceOptIn: true },
        { ...baseCtx, platformVoiceBlocked: true }
      )
    ).toEqual({
      eligible: false,
      suppressionReason: "PLATFORM_VOICE_DISABLED",
    });
    expect(
      evaluateRecipientCompliance({ phone: "+919333333333", voiceOptIn: true }, baseCtx)
    ).toEqual({
      eligible: true,
      suppressionReason: null,
    });
  });
});
