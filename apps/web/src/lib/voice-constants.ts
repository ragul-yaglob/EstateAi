export const VOICE_PROVIDER_MODE_VALUES = [
  "SIMULATED",
  "THUNAIVI",
  "ASTERISK_ARI",
] as const;
export type VoiceProviderMode = (typeof VOICE_PROVIDER_MODE_VALUES)[number];

export const VOICE_LANGUAGE_VALUES = ["EN", "TA", "BILINGUAL"] as const;
export type VoiceLanguageMode = (typeof VOICE_LANGUAGE_VALUES)[number];

export const VOICE_CALL_STATUS_VALUES = [
  "INITIATED",
  "IN_PROGRESS",
  "ANSWERED",
  "COMPLETED",
  "NO_ANSWER",
  "BUSY",
  "CANCELLED",
  "FAILED",
] as const;

export const VOICE_CALL_DIRECTION_VALUES = ["INBOUND", "OUTBOUND"] as const;

export const VOICE_HANDOVER_STATUS_VALUES = [
  "NONE",
  "REQUESTED",
  "CALLBACK_SCHEDULED",
  "TRANSFERRED",
  "COMPLETED",
  "FAILED",
] as const;

export const VOICE_DND_SCOPE_VALUES = [
  "TENANT_OPT_OUT",
  "TENANT_DND",
  "GLOBAL_DND",
  "COMPLAINT",
  "MANUAL",
] as const;

export const VOICE_TURN_EVENT_VALUES = ["SPEECH", "INTERRUPTION", "SILENCE"] as const;
export type VoiceTurnEvent = (typeof VOICE_TURN_EVENT_VALUES)[number];

export const DATE_PRESET_VALUES = ["today", "yesterday", "7d", "30d", "90d", "custom"] as const;

export const DEFAULT_WORKING_HOURS = {
  enabled: true,
  startHour: 9,
  endHour: 20,
  weekdays: [1, 2, 3, 4, 5, 6], // Monday–Saturday
};

export const DEFAULT_VOICE_GREETING_EN =
  "Hello, thank you for connecting with our property advisory desk. How may I assist you with your home or investment search today?";

export const DEFAULT_VOICE_GREETING_TA =
  "வணக்கம்! எங்கள் சொத்து ஆலோசனை மையத்தை தொடர்பு கொண்டதற்கு நன்றி. இன்று உங்களுக்கு எந்த வகையான வீடு அல்லது சொத்து தேவை என்பதை கூற முடியுமா?";
