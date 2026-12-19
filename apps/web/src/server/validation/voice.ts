import { z } from "zod";
import {
  DATE_PRESET_VALUES,
  VOICE_CALL_DIRECTION_VALUES,
  VOICE_CALL_STATUS_VALUES,
  VOICE_DND_SCOPE_VALUES,
  VOICE_LANGUAGE_VALUES,
  VOICE_PROVIDER_MODE_VALUES,
  VOICE_TURN_EVENT_VALUES,
} from "@/lib/voice-constants";

const phoneSchema = z
  .string()
  .trim()
  .min(7, "Enter a valid phone number.")
  .max(32)
  .regex(/^\+?[\d\-\s()]{7,32}$/, "Phone number contains invalid characters.");

export const workingHoursScheduleSchema = z
  .object({
    enabled: z.boolean().default(true),
    startHour: z.coerce.number().int().min(0).max(23).default(9),
    endHour: z.coerce.number().int().min(1).max(24).default(20),
    weekdays: z.array(z.coerce.number().int().min(0).max(6)).min(1).max(7).default([1, 2, 3, 4, 5, 6]),
  })
  .superRefine((val, ctx) => {
    if (val.endHour <= val.startHour) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endHour"],
        message: "End hour must be later than start hour.",
      });
    }
  });

export const voiceProviderConfigSchema = z.object({
  companyId: z.string().uuid().optional(),
  mode: z.enum(VOICE_PROVIDER_MODE_VALUES).default("SIMULATED"),
  provider: z.string().trim().min(2).max(80).default("EstateAI Simulated Voice"),
  apiEndpoint: z.string().trim().max(240).optional().nullable(),
  callerIdNumber: phoneSchema.optional().nullable(),
  apiKey: z.string().max(500).optional(),
  webhookSecret: z.string().max(500).optional(),
  markConnected: z.boolean().default(true),
});

export const voiceAgentSettingsSchema = z.object({
  companyId: z.string().uuid().optional(),
  agentName: z.string().trim().min(2).max(100),
  personality: z.string().trim().min(5).max(240),
  language: z.enum(VOICE_LANGUAGE_VALUES).default("BILINGUAL"),
  greetingEn: z.string().trim().min(5).max(1000),
  greetingTa: z.string().trim().min(5).max(1000),
  instructions: z.string().trim().min(5).max(4000),
  businessInfo: z.string().trim().max(2000).default(""),
  workingHours: workingHoursScheduleSchema.default({
    enabled: true,
    startHour: 9,
    endHour: 20,
    weekdays: [1, 2, 3, 4, 5, 6],
  }),
  callingSchedule: workingHoursScheduleSchema.default({
    enabled: true,
    startHour: 9,
    endHour: 19,
    weekdays: [1, 2, 3, 4, 5, 6],
  }),
  escalationRules: z
    .object({
      autoEscalateOnNegotiation: z.boolean().default(true),
      autoEscalateOnLegalQuery: z.boolean().default(true),
      autoEscalateOnExplicitRequest: z.boolean().default(true),
    })
    .default({}),
  maxCallDurationSec: z.coerce.number().int().min(30).max(1800).default(300),
  dailyCallLimit: z.coerce.number().int().min(1).max(2000).default(50),
  outboundCooldownMinutes: z.coerce.number().int().min(5).max(10080).default(180),
  silenceMaxRetries: z.coerce.number().int().min(1).max(5).default(2),
  recordingEnabled: z.boolean().default(false),
  recordingRetentionDays: z.coerce.number().int().min(1).max(365).default(30),
});

export const voiceConsentSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    leadId: z.string().uuid(),
    optIn: z.boolean(),
    source: z.string().trim().min(2).max(120),
    evidence: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.optIn && (!data.evidence || data.evidence.length < 4)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["evidence"],
        message: "Consent evidence (e.g. form submission ID or recorded timestamp reference) is required to opt in.",
      });
    }
  });

export const voiceOptOutSchema = z.object({
  companyId: z.string().uuid().optional(),
  phone: phoneSchema,
  reason: z.enum(VOICE_DND_SCOPE_VALUES).default("TENANT_DND"),
  source: z.string().trim().min(2).max(120).default("console"),
  evidence: z.string().trim().max(300).optional(),
  leadId: z.string().uuid().optional(),
});

export const globalVoiceDndSchema = z.object({
  phone: phoneSchema,
  reason: z.string().trim().min(2).max(120).default("GLOBAL_DND"),
  source: z.string().trim().min(2).max(120).default("platform_admin"),
});

export const emergencyVoiceControlSchema = z.object({
  outboundCallingDisabled: z.boolean(),
  allVoiceCallingDisabled: z.boolean().default(false),
  reason: z.string().trim().max(300).optional().nullable(),
});

export const outboundCallSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    leadId: z.string().uuid(),
    language: z.enum(["en", "ta"]).optional(),
    recordingConsentGranted: z.boolean().default(false),
    recordingConsentEvidence: z.string().trim().max(300).optional(),
    ignoreWorkingHoursForTest: z.never().optional(),
  })
  .superRefine((val, ctx) => {
    if (
      val.recordingConsentGranted &&
      (!val.recordingConsentEvidence || val.recordingConsentEvidence.length < 4)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["recordingConsentEvidence"],
        message: "Explicit recording consent evidence is required when enabling call recording.",
      });
    }
  });

export const simulateInboundVoiceSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    fromNumber: phoneSchema,
    initialUtterance: z.string().trim().max(2000).optional(),
    language: z.enum(["en", "ta"]).optional(),
    recordingConsentGranted: z.boolean().default(false),
    recordingConsentEvidence: z.string().trim().max(300).optional(),
  })
  .superRefine((val, ctx) => {
    if (
      val.recordingConsentGranted &&
      (!val.recordingConsentEvidence || val.recordingConsentEvidence.length < 4)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["recordingConsentEvidence"],
        message: "Explicit recording consent evidence is required when enabling recording.",
      });
    }
  });

export const voiceTurnInputSchema = z.object({
  turnEvent: z.enum(VOICE_TURN_EVENT_VALUES).default("SPEECH"),
  utteranceText: z.string().trim().max(4000).default(""),
  language: z.enum(["en", "ta"]).optional(),
  durationDeltaSeconds: z.coerce.number().int().min(1).max(300).default(18),
  endCall: z.boolean().default(false),
});

export const voiceHandoverSchema = z.object({
  reason: z.string().trim().min(3).max(240),
  preferLiveTransfer: z.boolean().default(false),
});

export const voiceCallsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  direction: z.enum(VOICE_CALL_DIRECTION_VALUES).optional(),
  status: z.enum(VOICE_CALL_STATUS_VALUES).optional(),
  language: z.enum(VOICE_LANGUAGE_VALUES).optional(),
  search: z.string().trim().max(120).optional(),
  preset: z.enum(DATE_PRESET_VALUES).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(25),
});

export type VoiceProviderConfigInput = z.infer<typeof voiceProviderConfigSchema>;
export type VoiceAgentSettingsInput = z.infer<typeof voiceAgentSettingsSchema>;
export type VoiceConsentInput = z.infer<typeof voiceConsentSchema>;
export type VoiceOptOutInput = z.infer<typeof voiceOptOutSchema>;
export type GlobalVoiceDndInput = z.infer<typeof globalVoiceDndSchema>;
export type EmergencyVoiceControlInput = z.infer<typeof emergencyVoiceControlSchema>;
export type OutboundCallInput = z.infer<typeof outboundCallSchema>;
export type SimulateInboundVoiceInput = z.infer<typeof simulateInboundVoiceSchema>;
export type VoiceTurnInput = z.infer<typeof voiceTurnInputSchema>;
export type VoiceHandoverInput = z.infer<typeof voiceHandoverSchema>;
export type VoiceCallsQuery = z.infer<typeof voiceCallsQuerySchema>;
