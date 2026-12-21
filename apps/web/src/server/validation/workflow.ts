import crypto from "node:crypto";
import { z } from "zod";
import {
  WORKFLOW_RUN_STATUS_VALUES,
  WORKFLOW_STATUS_VALUES,
  WORKFLOW_TRIGGER_TYPES,
} from "@/lib/workflow-constants";
import {
  workflowConditionRuleSchema,
  workflowNodeSchema,
  workflowEdgeSchema,
  workflowGraphSchema,
  validateWorkflowGraph,
  type WorkflowConditionRule,
  type WorkflowNodeInput,
  type WorkflowEdgeInput,
  type WorkflowGraphInput,
  type GraphValidationResult,
} from "@/lib/workflow-graph";

export {
  workflowConditionRuleSchema,
  workflowNodeSchema,
  workflowEdgeSchema,
  workflowGraphSchema,
  validateWorkflowGraph,
  type WorkflowConditionRule,
  type WorkflowNodeInput,
  type WorkflowEdgeInput,
  type WorkflowGraphInput,
  type GraphValidationResult,
};

export const createWorkflowSchema = z.object({
  companyId: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(500).optional().nullable(),
  presetKey: z.string().trim().max(80).optional(),
  graph: workflowGraphSchema.optional(),
});

export const updateWorkflowSchema = z.object({
  companyId: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  graph: workflowGraphSchema.optional(),
});

export const workflowStatusToggleSchema = z.object({
  companyId: z.string().uuid().optional(),
  status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]),
});

export const workflowDryRunSchema = z.object({
  companyId: z.string().uuid().optional(),
  leadId: z.string().uuid().optional(),
  persistPreviewRun: z.boolean().default(true),
  simulatedSignals: z
    .object({
      customerResponded: z.boolean().default(false),
      voiceAnswered: z.boolean().default(true),
      voiceQualified: z.boolean().default(true),
    })
    .default({}),
});

export const workflowApprovalDecisionSchema = z.object({
  companyId: z.string().uuid().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const workflowReconcileSchema = z.object({
  companyId: z.string().uuid().optional(),
  dispatchId: z.string().uuid(),
  resolution: z.enum(["CONFIRMED_SENT", "CONFIRMED_NOT_SENT", "PROVIDER_LOOKUP"]),
  notes: z.string().trim().min(3).max(500),
});

export const workflowListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  status: z.enum(WORKFLOW_STATUS_VALUES).optional(),
  triggerType: z.enum(WORKFLOW_TRIGGER_TYPES).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(25),
});

export const workflowRunsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  workflowId: z.string().uuid().optional(),
  status: z.enum(WORKFLOW_RUN_STATUS_VALUES).optional(),
  includeDryRuns: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(25),
});

export const workflowApprovalsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "EXPIRED"]).optional(),
});

export const workflowEventsQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  eventStatus: z.enum(["PENDING", "PROCESSING", "COMPLETED", "FAILED"]).optional(),
  dispatchStatus: z
    .enum(["INTENT_RECORDED", "DISPATCHING", "SENT", "FAILED", "UNKNOWN_RECONCILE"])
    .optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(25),
});

export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;
export type WorkflowDryRunInput = z.infer<typeof workflowDryRunSchema>;
export type WorkflowApprovalDecisionInput = z.infer<typeof workflowApprovalDecisionSchema>;
export type WorkflowReconcileInput = z.infer<typeof workflowReconcileSchema>;
export type WorkflowListQuery = z.infer<typeof workflowListQuerySchema>;
export type WorkflowRunsQuery = z.infer<typeof workflowRunsQuerySchema>;

export function computeWorkflowGraphHash(params: {
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
}): string {
  const canonical = JSON.stringify({
    triggerType: params.triggerType,
    triggerConfig: params.triggerConfig,
    nodes: [...params.nodes].sort((a, b) => a.id.localeCompare(b.id)),
    edges: [...params.edges].sort((a, b) => a.id.localeCompare(b.id)),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}
