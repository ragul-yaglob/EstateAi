import { z } from "zod";
import {
  CONVERSATION_STATUS_VALUES,
  TEMPLATE_CATEGORY_VALUES,
  TEMPLATE_PURPOSE_VALUES,
  TEMPLATE_STATUS_VALUES,
  WHATSAPP_MODE_VALUES,
} from "@/lib/whatsapp-constants";

export const whatsappConfigSchema = z.object({
  companyId: z.string().uuid().optional(),
  mode: z.enum(WHATSAPP_MODE_VALUES).default("SIMULATED"),
  provider: z.string().trim().min(2).max(80).default("Meta WhatsApp Cloud API"),
  phoneNumberId: z.string().trim().max(80).optional().nullable(),
  wabaId: z.string().trim().max(80).optional().nullable(),
  accessToken: z.string().trim().max(1000).optional(),
  appSecret: z.string().trim().max(500).optional(),
  verifyToken: z.string().trim().max(200).optional(),
  autoReplyEnabled: z.boolean().default(true),
  humanHandoverEnabled: z.boolean().default(true),
  markConnected: z.boolean().default(true),
});

export const conversationListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  status: z.enum(CONVERSATION_STATUS_VALUES).optional(),
  search: z.string().trim().max(120).optional(),
  assignedToUserId: z.string().uuid().optional(),
  unreadOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(25),
});

export const updateConversationSchema = z.object({
  status: z.enum(CONVERSATION_STATUS_VALUES).optional(),
  aiEnabled: z.boolean().optional(),
  assignedToUserId: z.string().uuid().nullable().optional(),
  handoverReason: z.string().trim().max(240).nullable().optional(),
});

export const sendMessageSchema = z
  .object({
    type: z.enum(["TEXT", "TEMPLATE"]).default("TEXT"),
    text: z.string().trim().max(4096).optional(),
    templateId: z.string().uuid().optional(),
    variables: z.record(z.string().max(500)).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "TEXT" && (!data.text || data.text.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["text"],
        message: "Message text is required.",
      });
    }
    if (data.type === "TEMPLATE" && !data.templateId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["templateId"],
        message: "Select an approved WhatsApp template.",
      });
    }
  });

export const createTemplateSchema = z.object({
  companyId: z.string().uuid().optional(),
  name: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9_]+$/, "Template name must be lowercase alphanumeric with underscores."),
  category: z.enum(TEMPLATE_CATEGORY_VALUES).default("UTILITY"),
  language: z.string().trim().min(2).max(16).default("en"),
  purpose: z.enum(TEMPLATE_PURPOSE_VALUES).default("CUSTOM"),
  bodyText: z.string().trim().min(5).max(2000),
  variables: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  status: z.enum(TEMPLATE_STATUS_VALUES).default("DRAFT"),
});

export const updateTemplateSchema = z.object({
  bodyText: z.string().trim().min(5).max(2000).optional(),
  status: z.enum(TEMPLATE_STATUS_VALUES).optional(),
  category: z.enum(TEMPLATE_CATEGORY_VALUES).optional(),
  purpose: z.enum(TEMPLATE_PURPOSE_VALUES).optional(),
  variables: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
});

export const simulateInboundSchema = z.object({
  companyId: z.string().uuid().optional(),
  fromPhone: z.string().trim().min(6).max(32),
  contactName: z.string().trim().min(1).max(140).optional(),
  text: z.string().trim().min(1).max(4000),
  externalMessageId: z.string().trim().max(180).optional(),
});

export type WhatsAppConfigInput = z.infer<typeof whatsappConfigSchema>;
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>;
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;
export type SendMessageInput = z.infer<typeof sendMessageSchema>;
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;
