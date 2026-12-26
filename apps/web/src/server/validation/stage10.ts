import { z } from "zod";
import {
  AppointmentParticipantRole,
  AppointmentStatus,
  AppointmentType,
  CampaignStatus,
  CommunicationChannel,
} from "@prisma/client";

export const ALLOWED_APPOINTMENT_TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  SCHEDULED: ["CONFIRMED", "IN_PROGRESS", "CANCELLED", "NO_SHOW"],
  CONFIRMED: ["IN_PROGRESS", "COMPLETED", "CANCELLED", "NO_SHOW"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED", "NO_SHOW"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export const ALLOWED_CAMPAIGN_TRANSITIONS: Record<CampaignStatus, readonly CampaignStatus[]> = {
  DRAFT: ["PENDING_APPROVAL", "CANCELLED"],
  PENDING_APPROVAL: ["APPROVED", "DRAFT", "CANCELLED"],
  APPROVED: ["SCHEDULED", "CANCELLED"],
  SCHEDULED: ["RUNNING", "PAUSED", "CANCELLED"],
  RUNNING: ["PAUSED", "COMPLETED", "CANCELLED", "FAILED"],
  PAUSED: ["RUNNING", "CANCELLED"],
  FAILED: ["DRAFT", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export const appointmentListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  status: z.nativeEnum(AppointmentStatus).optional(),
  appointmentType: z.nativeEnum(AppointmentType).optional(),
  leadId: z.string().uuid().optional(),
  assignedToUserId: z.string().uuid().optional(),
  search: z.string().trim().max(120).optional(),
  fromDate: z.string().datetime().optional(),
  toDate: z.string().datetime().optional(),
  sortBy: z.enum(["startsAt", "createdAt", "status"]).default("startsAt"),
  sortDir: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const createAppointmentSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    idempotencyKey: z.string().trim().min(4).max(180).optional(),
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().max(2000).optional(),
    appointmentType: z.nativeEnum(AppointmentType).default("PROPERTY_SITE_VISIT"),
    leadId: z.string().uuid().optional(),
    customerId: z.string().uuid().optional(),
    propertyId: z.string().uuid().optional(),
    assignedToUserId: z.string().uuid().optional(),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    timezone: z.string().trim().min(2).max(64).default("Asia/Kolkata"),
    location: z.string().trim().max(240).optional(),
    meetingUrl: z.string().url().max(500).optional(),
    participants: z
      .array(
        z.object({
          participantRole: z.nativeEnum(AppointmentParticipantRole).default("GUEST"),
          userId: z.string().uuid().optional(),
          leadId: z.string().uuid().optional(),
          customerId: z.string().uuid().optional(),
          displayName: z.string().trim().min(1).max(140),
        })
      )
      .max(20)
      .optional(),
    reminders: z
      .array(
        z.object({
          channel: z.nativeEnum(CommunicationChannel).default("WHATSAPP"),
          remindAt: z.string().datetime(),
        })
      )
      .max(5)
      .optional(),
  })
  .refine((v) => new Date(v.endsAt).getTime() > new Date(v.startsAt).getTime(), {
    message: "endsAt must be after startsAt.",
    path: ["endsAt"],
  });

export const updateAppointmentSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    location: z.string().trim().max(240).nullable().optional(),
    meetingUrl: z.string().url().max(500).nullable().optional(),
    assignedToUserId: z.string().uuid().nullable().optional(),
    startsAt: z.string().datetime().optional(),
    endsAt: z.string().datetime().optional(),
    timezone: z.string().trim().min(2).max(64).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine(
    (v) =>
      !(v.startsAt && v.endsAt) ||
      new Date(v.endsAt).getTime() > new Date(v.startsAt).getTime(),
    { message: "endsAt must be after startsAt.", path: ["endsAt"] }
  );

export const transitionAppointmentStatusSchema = z.object({
  companyId: z.string().uuid().optional(),
  status: z.nativeEnum(AppointmentStatus),
  reason: z.string().trim().max(500).optional(),
});

export const campaignListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  channel: z.nativeEnum(CommunicationChannel).optional(),
  status: z.nativeEnum(CampaignStatus).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const campaignAudienceFilterSchema = z.object({
  leadStatuses: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
  leadSources: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
  leadIds: z.array(z.string().uuid()).max(50).optional(),
  intent: z.enum(["BUY", "RENT", "INVEST"]).optional(),
  preferredLocation: z.string().trim().max(160).optional(),
});

export const campaignAiAssistSchema = z.object({
  companyId: z.string().uuid().optional(),
  objective: z.string().trim().min(8).max(1000),
  channel: z.nativeEnum(CommunicationChannel),
  idempotencyKey: z.string().trim().regex(/^[a-zA-Z0-9:_.-]{4,180}$/).optional(),
});

export const campaignAiOptimizationSchema = z.object({
  companyId: z.string().uuid().optional(),
  idempotencyKey: z.string().trim().regex(/^[a-zA-Z0-9:_.-]{4,180}$/).optional(),
});

export const campaignAnalyticsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  channel: z.nativeEnum(CommunicationChannel).optional(),
  status: z.nativeEnum(CampaignStatus).optional(),
  campaignId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(25),
  compareIds: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(",")
            .map((id) => id.trim())
            .filter((id) => /^[0-9a-fA-F-]{36}$/.test(id))
            .slice(0, 10)
        : []
    ),
});

export const campaignAiAssistanceMetadataSchema = z.object({
  objective: z.string().trim().min(8).max(1000),
  agentRunId: z.string().uuid(),
});

export const updateCampaignSchema = z.object({
  companyId: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(180).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  timezone: z.string().trim().min(2).max(64).optional(),
  scheduledAt: z.string().datetime().nullable().optional(),
  templateRefType: z.string().trim().max(48).nullable().optional(),
  templateRefId: z.string().uuid().nullable().optional(),
  audience: z
    .object({
      name: z.string().trim().min(2).max(140),
      filterJson: z.record(z.unknown()).default({}),
      includeLeads: z.boolean().default(true),
      includeCustomers: z.boolean().default(false),
      requireOptIn: z.boolean().default(true),
    })
    .optional(),
  message: z
    .object({
      variantKey: z.string().trim().min(1).max(64).default("default"),
      subject: z.string().trim().max(240).nullable().optional(),
      bodyPreview: z.string().trim().min(1).max(2000),
      templateRefId: z.string().uuid().nullable().optional(),
      language: z.string().trim().min(2).max(16).default("en"),
    })
    .optional(),
});

export const campaignAudiencePreviewSchema = z.object({
  companyId: z.string().uuid().optional(),
  channel: z.nativeEnum(CommunicationChannel),
  filterJson: campaignAudienceFilterSchema.default({}),
  includeLeads: z.boolean().default(true),
  includeCustomers: z.boolean().default(false),
  requireOptIn: z.boolean().default(true),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const materializeRecipientsSchema = z.object({
  companyId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const executeSimulatedCampaignSchema = z.object({
  companyId: z.string().uuid().optional(),
  batchSize: z.coerce.number().int().min(1).max(50).default(25),
});

export const campaignRecipientsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

export const createCampaignSchema = z.object({
  companyId: z.string().uuid().optional(),
  idempotencyKey: z.string().trim().min(4).max(180).optional(),
  name: z.string().trim().min(2).max(180),
  description: z.string().trim().max(2000).optional(),
  channel: z.nativeEnum(CommunicationChannel),
  timezone: z.string().trim().min(2).max(64).default("Asia/Kolkata"),
  scheduledAt: z.string().datetime().optional(),
  templateRefType: z.string().trim().max(48).optional(),
  templateRefId: z.string().uuid().optional(),
  aiAssistance: campaignAiAssistanceMetadataSchema.optional(),
  audience: z
    .object({
      name: z.string().trim().min(2).max(140),
      filterJson: z.record(z.unknown()).default({}),
      includeLeads: z.boolean().default(true),
      includeCustomers: z.boolean().default(false),
      requireOptIn: z.boolean().default(true),
    })
    .optional(),
  message: z
    .object({
      variantKey: z.string().trim().min(1).max(64).default("default"),
      subject: z.string().trim().max(240).optional(),
      bodyPreview: z.string().trim().min(1).max(2000),
      templateRefId: z.string().uuid().optional(),
      language: z.string().trim().min(2).max(16).default("en"),
    })
    .optional(),
});

export const transitionCampaignStatusSchema = z.object({
  companyId: z.string().uuid().optional(),
  status: z.nativeEnum(CampaignStatus),
  notes: z.string().trim().max(500).optional(),
});

export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;
export type UpdateAppointmentInput = z.infer<typeof updateAppointmentSchema>;
export type AppointmentListQuery = z.infer<typeof appointmentListQuerySchema>;
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;
export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>;
export type CampaignListQuery = z.infer<typeof campaignListQuerySchema>;
export type CampaignAudiencePreviewInput = z.infer<typeof campaignAudiencePreviewSchema>;
export type MaterializeRecipientsInput = z.infer<typeof materializeRecipientsSchema>;
export type ExecuteSimulatedCampaignInput = z.infer<typeof executeSimulatedCampaignSchema>;
export type CampaignRecipientsQuery = z.infer<typeof campaignRecipientsQuerySchema>;
export type CampaignAiAssistInput = z.infer<typeof campaignAiAssistSchema>;
export type CampaignAiOptimizationInput = z.infer<typeof campaignAiOptimizationSchema>;
export type CampaignAnalyticsQuery = z.infer<typeof campaignAnalyticsQuerySchema>;
