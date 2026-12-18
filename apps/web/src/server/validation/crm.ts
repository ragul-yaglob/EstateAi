import { z } from "zod";
import { ServiceError } from "@/server/http/api-response";
import {
  FOLLOW_UP_STATUS_VALUES,
  FOLLOW_UP_TYPE_VALUES,
  LEAD_INTENT_VALUES,
  LEAD_PIPELINE_STAGES,
  LEAD_PRIORITY_VALUES,
  LEAD_SOURCE_VALUES,
  LEAD_STATUS_VALUES,
  PROPERTY_TYPE_VALUES,
} from "@/lib/crm-constants";

export {
  FOLLOW_UP_STATUS_VALUES,
  FOLLOW_UP_TYPE_VALUES,
  LEAD_INTENT_VALUES,
  LEAD_PIPELINE_STAGES,
  LEAD_PRIORITY_VALUES,
  LEAD_SOURCE_VALUES,
  LEAD_STATUS_VALUES,
  PROPERTY_TYPE_VALUES,
};

const optionalTrimmedString = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined));

const optionalEmail = z
  .string()
  .trim()
  .email("Enter a valid email address.")
  .toLowerCase()
  .optional()
  .or(z.literal("").transform(() => undefined));

const optionalPositiveDecimal = z.coerce
  .number()
  .min(0, "Amount must be non-negative.")
  .max(999999999999, "Amount is too large.")
  .optional();

export const leadListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  search: optionalTrimmedString(120),
  status: z.enum(LEAD_STATUS_VALUES).optional(),
  source: z.enum(LEAD_SOURCE_VALUES).optional(),
  priority: z.enum(LEAD_PRIORITY_VALUES).optional(),
  assignedToUserId: z.string().uuid().optional(),
  budgetMin: z.coerce.number().min(0).optional(),
  budgetMax: z.coerce.number().min(0).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(20),
});

export const createLeadSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    fullName: z.string().trim().min(2, "Full name is required.").max(140),
    email: optionalEmail,
    phone: optionalTrimmedString(32),
    source: z.enum(LEAD_SOURCE_VALUES).default("MANUAL"),
    status: z.enum(LEAD_STATUS_VALUES).default("NEW"),
    priority: z.enum(LEAD_PRIORITY_VALUES).default("MEDIUM"),
    intent: z.enum(LEAD_INTENT_VALUES).default("BUY"),
    budgetMin: optionalPositiveDecimal,
    budgetMax: optionalPositiveDecimal,
    preferredLocation: optionalTrimmedString(160),
    preferredPropertyType: z.enum(PROPERTY_TYPE_VALUES).optional(),
    preferredBhk: z.coerce.number().int().min(1).max(20).optional(),
    assignedToUserId: z.string().uuid().optional().nullable(),
    interestedPropertyId: z.string().uuid().optional().nullable(),
    nextAction: optionalTrimmedString(240),
    nextFollowUpAt: z.string().datetime({ offset: true }).optional().nullable(),
    notes: optionalTrimmedString(4000),
  })
  .superRefine((data, ctx) => {
    if (
      data.budgetMin !== undefined &&
      data.budgetMax !== undefined &&
      data.budgetMin > data.budgetMax
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["budgetMax"],
        message: "Maximum budget must be greater than or equal to minimum budget.",
      });
    }
  });

export const updateLeadSchema = z
  .object({
    fullName: z.string().trim().min(2).max(140).optional(),
    email: optionalEmail.nullable(),
    phone: optionalTrimmedString(32).nullable(),
    source: z.enum(LEAD_SOURCE_VALUES).optional(),
    status: z.enum(LEAD_STATUS_VALUES).optional(),
    priority: z.enum(LEAD_PRIORITY_VALUES).optional(),
    intent: z.enum(LEAD_INTENT_VALUES).optional(),
    budgetMin: optionalPositiveDecimal.nullable(),
    budgetMax: optionalPositiveDecimal.nullable(),
    preferredLocation: optionalTrimmedString(160).nullable(),
    preferredPropertyType: z.enum(PROPERTY_TYPE_VALUES).optional().nullable(),
    preferredBhk: z.coerce.number().int().min(1).max(20).optional().nullable(),
    assignedToUserId: z.string().uuid().optional().nullable(),
    interestedPropertyId: z.string().uuid().optional().nullable(),
    nextAction: optionalTrimmedString(240).nullable(),
    nextFollowUpAt: z.string().datetime({ offset: true }).optional().nullable(),
    notes: optionalTrimmedString(4000).nullable(),
    archived: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      typeof data.budgetMin === "number" &&
      typeof data.budgetMax === "number" &&
      data.budgetMin > data.budgetMax
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["budgetMax"],
        message: "Maximum budget must be greater than or equal to minimum budget.",
      });
    }
  });

export const bulkLeadActionSchema = z.object({
  companyId: z.string().uuid().optional(),
  leadIds: z.array(z.string().uuid()).min(1, "Select at least one lead.").max(50),
  action: z.enum(["UPDATE_STATUS", "ASSIGN", "ARCHIVE"]),
  status: z.enum(LEAD_STATUS_VALUES).optional(),
  assignedToUserId: z.string().uuid().nullable().optional(),
});

export const createLeadNoteSchema = z.object({
  note: z.string().trim().min(1, "Note cannot be empty.").max(2000),
});

export const linkPropertyInterestSchema = z.object({
  propertyId: z.string().uuid("Select a valid property."),
  notes: optionalTrimmedString(300),
});

export const convertLeadSchema = z.object({
  existingCustomerId: z.string().uuid().optional(),
  companyName: optionalTrimmedString(160),
  address: optionalTrimmedString(240),
  notes: optionalTrimmedString(2000),
});

export const pipelineQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  search: optionalTrimmedString(120),
  assignedToUserId: z.string().uuid().optional(),
  source: z.enum(LEAD_SOURCE_VALUES).optional(),
});

export const customerListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  search: optionalTrimmedString(120),
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(20),
});

export const createCustomerSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    fullName: z.string().trim().min(2, "Customer name is required.").max(140),
    email: optionalEmail,
    phone: optionalTrimmedString(32),
    companyName: optionalTrimmedString(160),
    address: optionalTrimmedString(240),
    preferredLocation: optionalTrimmedString(160),
    budgetMin: optionalPositiveDecimal,
    budgetMax: optionalPositiveDecimal,
    notes: optionalTrimmedString(4000),
  })
  .superRefine((data, ctx) => {
    if (
      data.budgetMin !== undefined &&
      data.budgetMax !== undefined &&
      data.budgetMin > data.budgetMax
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["budgetMax"],
        message: "Maximum budget must be greater than or equal to minimum budget.",
      });
    }
  });

export const updateCustomerSchema = z.object({
  fullName: z.string().trim().min(2).max(140).optional(),
  email: optionalEmail.nullable(),
  phone: optionalTrimmedString(32).nullable(),
  companyName: optionalTrimmedString(160).nullable(),
  address: optionalTrimmedString(240).nullable(),
  preferredLocation: optionalTrimmedString(160).nullable(),
  budgetMin: optionalPositiveDecimal.nullable(),
  budgetMax: optionalPositiveDecimal.nullable(),
  notes: optionalTrimmedString(4000).nullable(),
  archived: z.boolean().optional(),
});

export const followUpListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  tab: z.enum(["today", "overdue", "upcoming", "completed", "all"]).default("today"),
  priority: z.enum(LEAD_PRIORITY_VALUES).optional(),
  followUpType: z.enum(FOLLOW_UP_TYPE_VALUES).optional(),
  assignedToUserId: z.string().uuid().optional(),
  leadId: z.string().uuid().optional(),
  search: optionalTrimmedString(120),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(20),
});

export const createFollowUpSchema = z.object({
  companyId: z.string().uuid().optional(),
  leadId: z.string().uuid("Select a valid lead."),
  customerId: z.string().uuid().optional().nullable(),
  assignedToUserId: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(2, "Follow-up title is required.").max(200),
  followUpType: z.enum(FOLLOW_UP_TYPE_VALUES).default("CALL"),
  priority: z.enum(LEAD_PRIORITY_VALUES).default("MEDIUM"),
  dueAt: z.string().datetime({ offset: true, message: "Provide a valid ISO due date/time." }),
  notes: optionalTrimmedString(2000),
});

export const updateFollowUpSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  followUpType: z.enum(FOLLOW_UP_TYPE_VALUES).optional(),
  priority: z.enum(LEAD_PRIORITY_VALUES).optional(),
  dueAt: z.string().datetime({ offset: true }).optional(),
  assignedToUserId: z.string().uuid().optional().nullable(),
  status: z.enum(FOLLOW_UP_STATUS_VALUES).optional(),
  notes: optionalTrimmedString(2000).nullable(),
  outcome: optionalTrimmedString(2000).nullable(),
});

export function validateDateBounds(from?: string, to?: string): { start?: Date; end?: Date } {
  const start = from ? new Date(`${from}T00:00:00.000Z`) : undefined;
  const end = to ? new Date(`${to}T23:59:59.999Z`) : undefined;
  if (start && end && start > end) {
    throw new ServiceError("INVALID_DATE_RANGE", "Start date must be on or before end date.", 400);
  }
  return { start, end };
}

export type LeadListQuery = z.infer<typeof leadListQuerySchema>;
export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;
export type BulkLeadActionInput = z.infer<typeof bulkLeadActionSchema>;
export type PipelineQuery = z.infer<typeof pipelineQuerySchema>;
export type CustomerListQuery = z.infer<typeof customerListQuerySchema>;
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type FollowUpListQuery = z.infer<typeof followUpListQuerySchema>;
export type CreateFollowUpInput = z.infer<typeof createFollowUpSchema>;
export type UpdateFollowUpInput = z.infer<typeof updateFollowUpSchema>;
