import { z } from "zod";
import {
  ALLOWED_ATTACHMENT_MIMES,
  BLOCKED_ATTACHMENT_EXTENSIONS,
  EMAIL_CAMPAIGN_STATUS_VALUES,
  EMAIL_FOLDER_VALUES,
  EMAIL_PROVIDER_MODE_VALUES,
  EMAIL_SUPPRESSION_REASON_VALUES,
  EMAIL_TEMPLATE_PURPOSE_VALUES,
  EMAIL_TEMPLATE_STATUS_VALUES,
  MAX_ATTACHMENTS_COUNT,
  MAX_ATTACHMENT_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES,
} from "@/lib/email-constants";
import { LEAD_STATUS_VALUES } from "@/lib/crm-constants";

export function hasHeaderInjection(value?: string | null): boolean {
  if (!value) return false;
  return /[\r\n\0]/.test(value);
}

const safeHeaderString = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !hasHeaderInjection(v), {
      message: "Header value contains invalid control characters (CR/LF).",
    });

const safeEmailAddress = z
  .string()
  .trim()
  .email("Enter a valid email address.")
  .max(255)
  .refine((v) => !hasHeaderInjection(v), {
    message: "Email address contains invalid control characters.",
  });

export const emailAttachmentSchema = z
  .object({
    filename: safeHeaderString(180),
    mimeType: z
      .string()
      .trim()
      .refine(
        (m) => (ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(m.toLowerCase()),
        { message: "Unsupported attachment MIME type." }
      ),
    sizeBytes: z
      .number()
      .int()
      .min(1, "Attachment cannot be empty.")
      .max(MAX_ATTACHMENT_BYTES, "Each attachment must be 5 MB or smaller."),
    sha256: z.string().trim().max(128).optional(),
  })
  .superRefine((att, ctx) => {
    const lowerName = att.filename.toLowerCase();
    if (BLOCKED_ATTACHMENT_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["filename"],
        message: "Executable or script file extensions are blocked.",
      });
    }
  });

export const emailConfigSchema = z.object({
  companyId: z.string().uuid().optional(),
  mode: z.enum(EMAIL_PROVIDER_MODE_VALUES).default("SIMULATED"),
  provider: safeHeaderString(80).default("EstateAI Simulated Email"),
  fromEmail: safeEmailAddress.optional().nullable(),
  fromName: safeHeaderString(140).optional().nullable(),
  replyToEmail: safeEmailAddress.optional().nullable(),
  smtpHost: safeHeaderString(160).optional().nullable(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional().nullable(),
  smtpSecure: z.boolean().default(true),
  smtpUser: safeHeaderString(160).optional().nullable(),
  smtpPassword: z.string().max(500).optional(),
  oauthAccessToken: z.string().max(2000).optional(),
  oauthRefreshToken: z.string().max(2000).optional(),
  webhookSecret: z.string().max(500).optional(),
  trackOpensClicks: z.boolean().default(false),
  autoDraftAiReplies: z.boolean().default(true),
  markConnected: z.boolean().default(true),
});

export const emailMessageListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  folder: z.enum(EMAIL_FOLDER_VALUES).default("ALL"),
  search: z.string().trim().max(120).optional(),
  leadId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(25),
});

export const emailComposeSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    leadId: z.string().uuid().optional(),
    conversationId: z.string().uuid().optional(),
    toEmail: safeEmailAddress,
    ccEmails: z.array(safeEmailAddress).max(10).default([]),
    subject: safeHeaderString(240),
    bodyText: z.string().trim().min(1, "Email body is required.").max(20000),
    htmlBody: z.string().max(40000).optional().nullable(),
    templateId: z.string().uuid().optional(),
    templateVariables: z.record(z.string().max(500)).optional(),
    attachments: z.array(emailAttachmentSchema).max(MAX_ATTACHMENTS_COUNT).default([]),
    action: z.enum(["SEND_NOW", "SAVE_DRAFT", "SCHEDULE"]).default("SEND_NOW"),
    scheduledAt: z.string().datetime().optional().nullable(),
  })
  .superRefine((data, ctx) => {
    const totalSize = data.attachments.reduce((acc, a) => acc + a.sizeBytes, 0);
    if (totalSize > MAX_TOTAL_ATTACHMENT_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["attachments"],
        message: "Total attachment size exceeds 10 MB limit.",
      });
    }
    if (data.action === "SCHEDULE" && !data.scheduledAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["scheduledAt"],
        message: "Scheduled date/time is required when scheduling an email.",
      });
    }
  });

export const approveEmailDraftSchema = z.object({
  subject: safeHeaderString(240).optional(),
  bodyText: z.string().trim().min(1).max(20000).optional(),
  scheduledAt: z.string().datetime().optional().nullable(),
});

export const createEmailTemplateSchema = z.object({
  companyId: z.string().uuid().optional(),
  name: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9_]+$/, "Template name must be lowercase alphanumeric with underscores."),
  purpose: z.enum(EMAIL_TEMPLATE_PURPOSE_VALUES).default("CUSTOM"),
  subjectTemplate: safeHeaderString(240),
  bodyText: z.string().trim().min(5).max(15000),
  bodyHtml: z.string().max(30000).optional().nullable(),
  variables: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  status: z.enum(EMAIL_TEMPLATE_STATUS_VALUES).default("DRAFT"),
  triggerEvent: safeHeaderString(80).optional().nullable(),
});

export const updateEmailTemplateSchema = z.object({
  subjectTemplate: safeHeaderString(240).optional(),
  bodyText: z.string().trim().min(5).max(15000).optional(),
  bodyHtml: z.string().max(30000).optional().nullable(),
  purpose: z.enum(EMAIL_TEMPLATE_PURPOSE_VALUES).optional(),
  status: z.enum(EMAIL_TEMPLATE_STATUS_VALUES).optional(),
  variables: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  triggerEvent: safeHeaderString(80).optional().nullable(),
});

export const createEmailCampaignSchema = z.object({
  companyId: z.string().uuid().optional(),
  name: safeHeaderString(160),
  subject: safeHeaderString(240),
  templateId: z.string().uuid(),
  leadStatuses: z.array(z.enum(LEAD_STATUS_VALUES)).max(9).default([]),
  scheduledAt: z.string().datetime().optional().nullable(),
});

export const updateEmailCampaignSchema = z.object({
  action: z.enum(["LAUNCH", "SCHEDULE", "PAUSE", "CANCEL"]),
  scheduledAt: z.string().datetime().optional().nullable(),
});

export const emailSuppressionSchema = z.object({
  companyId: z.string().uuid().optional(),
  email: safeEmailAddress,
  reason: z.enum(EMAIL_SUPPRESSION_REASON_VALUES).default("MANUAL"),
  source: safeHeaderString(120).optional(),
});

export const simulateEmailEventSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("INBOUND"),
    companyId: z.string().uuid().optional(),
    fromEmail: safeEmailAddress,
    fromName: safeHeaderString(140).optional(),
    subject: safeHeaderString(240),
    bodyText: z.string().trim().min(1).max(15000),
    externalEventId: safeHeaderString(180).optional(),
  }),
  z.object({
    kind: z.literal("STATUS"),
    companyId: z.string().uuid().optional(),
    providerMessageId: safeHeaderString(160),
    status: z.enum(["delivered", "opened", "clicked", "bounced", "failed"]),
    errorMessage: z.string().trim().max(500).optional(),
    externalEventId: safeHeaderString(180).optional(),
  }),
]);

export type EmailConfigInput = z.infer<typeof emailConfigSchema>;
export type EmailMessageListQuery = z.infer<typeof emailMessageListQuerySchema>;
export type EmailComposeInput = z.infer<typeof emailComposeSchema>;
export type ApproveEmailDraftInput = z.infer<typeof approveEmailDraftSchema>;
export type CreateEmailTemplateInput = z.infer<typeof createEmailTemplateSchema>;
export type UpdateEmailTemplateInput = z.infer<typeof updateEmailTemplateSchema>;
export type CreateEmailCampaignInput = z.infer<typeof createEmailCampaignSchema>;
export type UpdateEmailCampaignInput = z.infer<typeof updateEmailCampaignSchema>;
export type EmailSuppressionInput = z.infer<typeof emailSuppressionSchema>;
export type SimulateEmailEventInput = z.infer<typeof simulateEmailEventSchema>;
export type EmailCampaignStatusType = (typeof EMAIL_CAMPAIGN_STATUS_VALUES)[number];
