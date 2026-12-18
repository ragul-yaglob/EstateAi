export const LEAD_STATUS_VALUES = [
  "NEW",
  "CONTACTED",
  "INTERESTED",
  "QUALIFIED",
  "SITE_VISIT",
  "NEGOTIATION",
  "CONVERTED",
  "LOST",
  "FOLLOW_UP",
] as const;

export const LEAD_PIPELINE_STAGES: ReadonlyArray<{
  status: (typeof LEAD_STATUS_VALUES)[number];
  label: string;
}> = [
  { status: "NEW", label: "New" },
  { status: "CONTACTED", label: "Contacted" },
  { status: "INTERESTED", label: "Interested" },
  { status: "QUALIFIED", label: "Qualified" },
  { status: "SITE_VISIT", label: "Site Visit Scheduled" },
  { status: "NEGOTIATION", label: "Negotiation" },
  { status: "CONVERTED", label: "Converted" },
  { status: "LOST", label: "Lost" },
  { status: "FOLLOW_UP", label: "Follow-up" },
];

export const LEAD_SOURCE_VALUES = [
  "WEBSITE",
  "WHATSAPP",
  "FACEBOOK",
  "INSTAGRAM",
  "VOICE_CALL",
  "CSV_IMPORT",
  "REFERRAL",
  "MANUAL",
] as const;

export const LEAD_PRIORITY_VALUES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export const LEAD_INTENT_VALUES = ["BUY", "RENT", "INVEST"] as const;
export const PROPERTY_TYPE_VALUES = [
  "APARTMENT",
  "VILLA",
  "PLOT",
  "COMMERCIAL",
  "PENTHOUSE",
  "STUDIO",
] as const;
export const FOLLOW_UP_TYPE_VALUES = [
  "CALL",
  "WHATSAPP",
  "EMAIL",
  "SITE_VISIT",
  "MEETING",
  "OTHER",
] as const;
export const FOLLOW_UP_STATUS_VALUES = ["PENDING", "COMPLETED", "CANCELLED"] as const;
