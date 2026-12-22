import { describe, expect, it } from "vitest";
import { isValidAppointmentTransition } from "@/server/services/appointment.service";
import { isValidCampaignTransition } from "@/server/services/campaign.service";
import {
  createAppointmentSchema,
  createCampaignSchema,
} from "@/server/validation/stage10";

describe("Stage 10 Phase 1 — Appointment & Campaign Foundation", () => {
  it("enforces valid and invalid appointment status transitions", () => {
    expect(isValidAppointmentTransition("SCHEDULED", "CONFIRMED")).toBe(true);
    expect(isValidAppointmentTransition("CONFIRMED", "IN_PROGRESS")).toBe(true);
    expect(isValidAppointmentTransition("IN_PROGRESS", "COMPLETED")).toBe(true);
    expect(isValidAppointmentTransition("SCHEDULED", "CANCELLED")).toBe(true);
    expect(isValidAppointmentTransition("COMPLETED", "SCHEDULED")).toBe(false);
    expect(isValidAppointmentTransition("CANCELLED", "CONFIRMED")).toBe(false);
    expect(isValidAppointmentTransition("NO_SHOW", "IN_PROGRESS")).toBe(false);
  });

  it("enforces valid and invalid campaign status transitions", () => {
    expect(isValidCampaignTransition("DRAFT", "PENDING_APPROVAL")).toBe(true);
    expect(isValidCampaignTransition("PENDING_APPROVAL", "APPROVED")).toBe(true);
    expect(isValidCampaignTransition("APPROVED", "SCHEDULED")).toBe(true);
    expect(isValidCampaignTransition("SCHEDULED", "RUNNING")).toBe(true);
    expect(isValidCampaignTransition("RUNNING", "PAUSED")).toBe(true);
    expect(isValidCampaignTransition("PAUSED", "RUNNING")).toBe(true);
    expect(isValidCampaignTransition("RUNNING", "COMPLETED")).toBe(true);
    expect(isValidCampaignTransition("DRAFT", "RUNNING")).toBe(false);
    expect(isValidCampaignTransition("COMPLETED", "RUNNING")).toBe(false);
    expect(isValidCampaignTransition("CANCELLED", "APPROVED")).toBe(false);
  });

  it("validates appointment time ranges and campaign schemas via Zod", () => {
    expect(() =>
      createAppointmentSchema.parse({
        title: "Invalid range visit",
        startsAt: "2026-12-25T10:00:00.000Z",
        endsAt: "2026-12-25T09:00:00.000Z",
      })
    ).toThrow();

    const okAppt = createAppointmentSchema.parse({
      title: "ECR Villa Site Visit",
      appointmentType: "PROPERTY_SITE_VISIT",
      startsAt: "2026-12-25T10:00:00.000Z",
      endsAt: "2026-12-25T11:00:00.000Z",
    });
    expect(okAppt.timezone).toBe("Asia/Kolkata");

    const okCamp = createCampaignSchema.parse({
      name: "Q1 WhatsApp Launch",
      channel: "WHATSAPP",
      audience: { name: "Qualified Buyers", includeLeads: true },
      message: { bodyPreview: "New beachfront residences available." },
    });
    expect(okCamp.channel).toBe("WHATSAPP");
    expect(okCamp.audience?.requireOptIn).toBe(true);
  });
});
