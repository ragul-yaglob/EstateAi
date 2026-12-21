import { z } from "zod";

export const AI_AGENT_TYPES = [
  "CUSTOMER_CONVERSATION",
  "LEAD_QUALIFICATION",
  "PROPERTY_RECOMMENDATION",
  "FOLLOW_UP",
  "APPOINTMENT",
  "LEAD_SCORING",
  "SALES_INTELLIGENCE",
  "MANAGER_ASSISTANT",
] as const;
export type AiAgentTypeValue = (typeof AI_AGENT_TYPES)[number];

export const AI_AGENT_RUN_STATUS_VALUES = [
  "RUNNING",
  "COMPLETED",
  "WAITING_APPROVAL",
  "ESCALATED",
  "FAILED",
] as const;

export const AI_KNOWLEDGE_SOURCE_TYPES = [
  "PROPERTY_CATALOG",
  "COMPANY_FAQ",
  "BROCHURE",
  "POLICY",
  "CUSTOM_TEXT",
] as const;

export const AI_KNOWLEDGE_STATUS_VALUES = [
  "PENDING",
  "INDEXED",
  "FAILED",
  "ARCHIVED",
] as const;

export const AI_SUPPORTED_MIME_TYPES = [
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
] as const;

export const AI_TOOL_ALLOWLIST = [
  "update_lead_requirements",
  "link_property_interest",
  "create_follow_up_suggestion",
  "propose_site_visit",
  "send_channel_reply_draft",
  "escalate_to_human",
  "search_available_properties",
  "lookup_appointment_slots",
  "persist_lead_score",
  "record_crm_activity",
] as const;
export type AiAllowedToolName = (typeof AI_TOOL_ALLOWLIST)[number];

export const updateAiAgentConfigSchema = z.object({
  companyId: z.string().uuid().optional(),
  enabled: z.boolean().optional(),
  allowOllama: z.boolean().optional(),
  modelName: z.string().trim().min(1).max(120).nullable().optional(),
  requireApprovalForWrites: z.boolean().optional(),
  allowedTools: z.array(z.enum(AI_TOOL_ALLOWLIST)).max(20).optional(),
  systemInstructions: z.string().trim().max(2000).nullable().optional(),
  dailyRunLimit: z.coerce.number().int().min(1).max(50000).optional(),
  retentionDays: z.coerce.number().int().min(7).max(365).optional(),
  defaultLanguage: z.enum(["en", "ta", "bilingual"]).optional(),
  escalationRules: z.record(z.unknown()).optional(),
});

export const createKnowledgeDocumentSchema = z.object({
  companyId: z.string().uuid().optional(),
  title: z.string().trim().min(2).max(200),
  sourceType: z.enum(AI_KNOWLEDGE_SOURCE_TYPES).default("COMPANY_FAQ"),
  propertyId: z.string().uuid().nullable().optional(),
  mimeType: z.enum(AI_SUPPORTED_MIME_TYPES).default("text/plain"),
  contentText: z.string().trim().min(10).max(50000),
});

export const syncKnowledgePropertiesSchema = z.object({
  companyId: z.string().uuid().optional(),
});

export const knowledgeQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  sourceType: z.enum(AI_KNOWLEDGE_SOURCE_TYPES).optional(),
  status: z.enum(AI_KNOWLEDGE_STATUS_VALUES).optional(),
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(20),
});

export const SAFE_AI_IDEMPOTENCY_REGEX = /^[a-zA-Z0-9:_.-]{4,180}$/;

export const executeAgentSchema = z.object({
  companyId: z.string().uuid().optional(),
  agentType: z.enum(AI_AGENT_TYPES).default("CUSTOMER_CONVERSATION"),
  leadId: z.string().uuid(),
  channel: z.enum(["WHATSAPP", "EMAIL", "VOICE"]).default("WHATSAPP"),
  threadId: z.string().trim().min(1).max(180).optional(),
  messageText: z.string().trim().min(1).max(4000),
  activeLanguage: z.enum(["en", "ta"]).default("en"),
  allowOllama: z.boolean().optional(),
  modelName: z.string().trim().min(1).max(120).optional(),
  idempotencyKey: z
    .string()
    .trim()
    .regex(SAFE_AI_IDEMPOTENCY_REGEX, "Invalid idempotencyKey format.")
    .optional(),
  workflowRunId: z.string().uuid().optional(),
});

export const leadAssistSchema = z.object({
  companyId: z.string().uuid().optional(),
  allowOllama: z.boolean().optional(),
  modelName: z.string().trim().min(1).max(120).optional(),
  idempotencyKey: z
    .string()
    .trim()
    .regex(SAFE_AI_IDEMPOTENCY_REGEX, "Invalid idempotencyKey format.")
    .optional(),
});

export const leadScoreExecuteSchema = z.object({
  companyId: z.string().uuid().optional(),
  leadId: z.string().uuid().optional(),
  idempotencyKey: z
    .string()
    .trim()
    .regex(SAFE_AI_IDEMPOTENCY_REGEX, "Invalid idempotencyKey format.")
    .optional(),
});

export const managerAssistantQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  question: z.string().trim().min(2).max(2000),
  allowOllama: z.boolean().optional(),
  modelName: z.string().trim().min(1).max(120).optional(),
  idempotencyKey: z
    .string()
    .trim()
    .regex(SAFE_AI_IDEMPOTENCY_REGEX, "Invalid idempotencyKey format.")
    .optional(),
});

export const agentRunsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  agentType: z.enum(AI_AGENT_TYPES).optional(),
  status: z.enum(AI_AGENT_RUN_STATUS_VALUES).optional(),
  leadId: z.string().uuid().optional(),
  from: z.string().trim().min(4).max(40).optional(),
  to: z.string().trim().min(4).max(40).optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(20),
});

export const clearLeadMemorySchema = z.object({
  companyId: z.string().uuid().optional(),
  channel: z.enum(["WHATSAPP", "EMAIL", "VOICE"]).optional(),
  fullOptOutOrErasure: z.boolean().default(true),
});

// Strict per-tool argument Zod schemas (zero untrusted arbitrary fields)
export const updateLeadRequirementsArgsSchema = z
  .object({
    lead_id: z.string().uuid(),
    updates: z
      .object({
        budgetMin: z.coerce.number().nonnegative().max(10_000_000_000).optional(),
        budgetMax: z.coerce.number().nonnegative().max(10_000_000_000).optional(),
        preferredLocation: z.string().trim().min(2).max(160).optional(),
        preferredPropertyType: z
          .enum(["APARTMENT", "VILLA", "PLOT", "COMMERCIAL", "PENTHOUSE", "STUDIO"])
          .optional(),
        preferredBhk: z.coerce.number().int().min(1).max(20).optional(),
        intent: z.enum(["BUY", "RENT", "INVEST"]).optional(),
        purchaseTimeline: z.string().trim().min(2).max(80).optional(),
        status: z
          .enum([
            "NEW",
            "CONTACTED",
            "INTERESTED",
            "QUALIFIED",
            "SITE_VISIT",
            "NEGOTIATION",
            "FOLLOW_UP",
          ])
          .optional(),
      })
      .strict(),
  })
  .strict();

export const linkPropertyInterestArgsSchema = z
  .object({
    lead_id: z.string().uuid(),
    property_id: z.string().uuid(),
    notes: z.string().trim().max(280).optional(),
  })
  .strict();

export const createFollowUpSuggestionArgsSchema = z
  .object({
    lead_id: z.string().uuid(),
    channel: z.enum(["WHATSAPP", "EMAIL", "CALL", "TASK_ONLY"]).default("TASK_ONLY"),
    delay_hours: z.coerce.number().int().min(1).max(720).default(24),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
    reason: z.string().trim().min(2).max(300),
    title: z.string().trim().min(2).max(200).optional(),
  })
  .strict();

export const proposeSiteVisitArgsSchema = z
  .object({
    lead_id: z.string().uuid(),
    property_id: z.string().uuid().nullable().optional(),
    suggested_slots: z.array(z.string().trim().max(80)).max(5).default([]),
    follow_up_type: z.literal("SITE_VISIT").default("SITE_VISIT"),
    notes: z.string().trim().max(300).optional(),
  })
  .strict();

export const sendChannelReplyDraftArgsSchema = z
  .object({
    lead_id: z.string().uuid(),
    channel: z.enum(["WHATSAPP", "EMAIL", "VOICE"]),
    reply_text: z.string().trim().min(1).max(2000),
  })
  .strict();

export const escalateToHumanArgsSchema = z
  .object({
    lead_id: z.string().uuid(),
    reason: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

export const searchAvailablePropertiesArgsSchema = z
  .object({
    location: z.string().trim().max(160).optional(),
    property_type: z
      .enum(["APARTMENT", "VILLA", "PLOT", "COMMERCIAL", "PENTHOUSE", "STUDIO"])
      .optional(),
    bhk: z.coerce.number().int().min(1).max(20).optional(),
    budget_max: z.coerce.number().nonnegative().max(10_000_000_000).optional(),
    limit: z.coerce.number().int().min(1).max(10).default(5),
  })
  .strict();

export const lookupAppointmentSlotsArgsSchema = z
  .object({
    lead_id: z.string().uuid(),
    property_id: z.string().uuid().optional(),
    days_ahead: z.coerce.number().int().min(1).max(14).default(3),
  })
  .strict();

export const persistLeadScoreArgsSchema = z
  .object({
    lead_id: z.string().uuid(),
    scoring_engine: z.string().trim().min(2).max(64).default("DETERMINISTIC_V1"),
    total_score: z.coerce.number().int().min(0).max(100),
    fit_score: z.coerce.number().int().min(0).max(100),
    engagement_score: z.coerce.number().int().min(0).max(100),
    intent_score: z.coerce.number().int().min(0).max(100),
    temperature: z.enum(["HOT", "WARM", "COLD"]),
    factors: z.record(z.unknown()).default({}),
  })
  .strict();

export const recordCrmActivityArgsSchema = z
  .object({
    lead_id: z.string().uuid(),
    activity_type: z
      .enum(["AI_QUALIFIED", "HUMAN_HANDOVER", "NOTE_ADDED", "FOLLOW_UP_CREATED", "PROPERTY_INTEREST_LINKED"])
      .default("AI_QUALIFIED"),
    summary: z.string().trim().min(2).max(300),
    metadata: z.record(z.unknown()).optional(),
  })
  .strict();

export const toolCallProposalSchema = z.object({
  tool_name: z.string().trim().min(1).max(120),
  arguments: z.record(z.unknown()).default({}),
  requires_approval: z.boolean().default(true),
  reason: z.string().trim().max(300).default(""),
});

export type UpdateAiAgentConfigInput = z.infer<typeof updateAiAgentConfigSchema>;
export type CreateKnowledgeDocumentInput = z.infer<typeof createKnowledgeDocumentSchema>;
export type KnowledgeQueryInput = z.infer<typeof knowledgeQuerySchema>;
export type ExecuteAgentInput = z.infer<typeof executeAgentSchema>;
export type LeadAssistInput = z.infer<typeof leadAssistSchema>;
export type LeadScoreExecuteInput = z.infer<typeof leadScoreExecuteSchema>;
export type ManagerAssistantQueryInput = z.infer<typeof managerAssistantQuerySchema>;
export type AgentRunsQueryInput = z.infer<typeof agentRunsQuerySchema>;
export type ClearLeadMemoryInput = z.infer<typeof clearLeadMemorySchema>;
export type ToolCallProposalInput = z.infer<typeof toolCallProposalSchema>;
