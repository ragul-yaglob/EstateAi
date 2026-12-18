export const EMAIL_PROVIDER_MODE_VALUES = [
  "SIMULATED",
  "SMTP",
  "GMAIL_API",
  "MICROSOFT_GRAPH",
] as const;
export type EmailProviderMode = (typeof EMAIL_PROVIDER_MODE_VALUES)[number];

export const EMAIL_TEMPLATE_PURPOSE_VALUES = [
  "WELCOME",
  "NEW_LEAD_ACK",
  "PROPERTY_ENQUIRY",
  "PROPERTY_RECOMMENDATION",
  "SITE_VISIT_CONFIRM",
  "FOLLOW_UP_REMINDER",
  "PAYMENT_ACK",
  "HUMAN_HANDOVER",
  "QUALIFICATION",
  "CUSTOM",
] as const;
export type EmailTemplatePurpose = (typeof EMAIL_TEMPLATE_PURPOSE_VALUES)[number];

export const EMAIL_TEMPLATE_STATUS_VALUES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
] as const;

export const EMAIL_CAMPAIGN_STATUS_VALUES = [
  "DRAFT",
  "SCHEDULED",
  "RUNNING",
  "COMPLETED",
  "PAUSED",
  "CANCELLED",
] as const;

export const EMAIL_SUPPRESSION_REASON_VALUES = [
  "UNSUBSCRIBE",
  "HARD_BOUNCE",
  "COMPLAINT",
  "MANUAL",
] as const;

export const EMAIL_FOLDER_VALUES = [
  "ALL",
  "INBOX",
  "PENDING_APPROVAL",
  "SENT",
  "DRAFTS",
  "SCHEDULED",
  "FAILED",
  "BOUNCED",
] as const;
export type EmailFolder = (typeof EMAIL_FOLDER_VALUES)[number];

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB per file
export const MAX_TOTAL_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB total
export const MAX_ATTACHMENTS_COUNT = 5;

export const ALLOWED_ATTACHMENT_MIMES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "text/plain",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;

export const BLOCKED_ATTACHMENT_EXTENSIONS = [
  ".exe",
  ".bat",
  ".cmd",
  ".sh",
  ".ps1",
  ".js",
  ".mjs",
  ".vbs",
  ".msi",
  ".dll",
  ".scr",
  ".html",
  ".htm",
  ".svg",
] as const;
