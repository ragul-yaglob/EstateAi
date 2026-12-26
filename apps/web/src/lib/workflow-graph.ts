import { z } from "zod";
import {
  WORKFLOW_CONDITION_FIELDS,
  WORKFLOW_CONDITION_OPERATORS,
  WORKFLOW_EDGE_HANDLES,
  WORKFLOW_NODE_TYPES,
  WORKFLOW_TRIGGER_TYPES,
} from "@/lib/workflow-constants";

export const workflowConditionRuleSchema = z.object({
  field: z.enum(WORKFLOW_CONDITION_FIELDS),
  operator: z.enum(WORKFLOW_CONDITION_OPERATORS),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
});

export const workflowNodeSchema = z.object({
  id: z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/, "Invalid node ID characters."),
  type: z.enum(WORKFLOW_NODE_TYPES),
  label: z.string().trim().min(1).max(160),
  position: z.object({
    x: z.number().finite().min(-5000).max(20000),
    y: z.number().finite().min(-5000).max(20000),
  }),
  config: z.record(z.unknown()).default({}),
});

export const workflowEdgeSchema = z.object({
  id: z.string().trim().min(1).max(120),
  source: z.string().trim().min(1).max(120),
  target: z.string().trim().min(1).max(120),
  sourceHandle: z.enum(WORKFLOW_EDGE_HANDLES).default("default"),
  label: z.string().trim().max(60).optional(),
});

export const workflowGraphSchema = z.object({
  triggerType: z.enum(WORKFLOW_TRIGGER_TYPES),
  triggerConfig: z.record(z.unknown()).default({}),
  nodes: z.array(workflowNodeSchema).min(1).max(80),
  edges: z.array(workflowEdgeSchema).max(200),
  viewport: z
    .object({
      x: z.number().finite().default(0),
      y: z.number().finite().default(0),
      zoom: z.number().finite().min(0.4).max(2).default(1),
    })
    .default({ x: 0, y: 0, zoom: 1 }),
});

export type WorkflowConditionRule = z.infer<typeof workflowConditionRuleSchema>;
export type WorkflowNodeInput = z.infer<typeof workflowNodeSchema>;
export type WorkflowEdgeInput = z.infer<typeof workflowEdgeSchema>;
export type WorkflowGraphInput = z.infer<typeof workflowGraphSchema>;

export interface GraphValidationResult {
  valid: boolean;
  errors: string[];
  triggerNodeId: string | null;
}

/**
 * Validates that a workflow graph forms a single-root acyclic DAG
 * with valid node configs, branch handles, and full reachability from TRIGGER.
 */
export function validateWorkflowGraph(
  nodes: WorkflowNodeInput[],
  edges: WorkflowEdgeInput[]
): GraphValidationResult {
  const errors: string[] = [];
  const nodeMap = new Map<string, WorkflowNodeInput>();

  for (const node of nodes) {
    if (nodeMap.has(node.id)) {
      errors.push(`Duplicate node id '${node.id}'.`);
    } else {
      nodeMap.set(node.id, node);
    }
  }

  const triggers = nodes.filter((n) => n.type === "TRIGGER");
  if (triggers.length !== 1) {
    errors.push(`Workflow must contain exactly 1 TRIGGER node (found ${triggers.length}).`);
  }
  const triggerNode = triggers[0] ?? null;

  const outgoing = new Map<string, WorkflowEdgeInput[]>();
  const inDegree = new Map<string, number>();
  for (const node of nodes) {
    outgoing.set(node.id, []);
    inDegree.set(node.id, 0);
  }

  const edgeIds = new Set<string>();
  for (const edge of edges) {
    if (edgeIds.has(edge.id)) {
      errors.push(`Duplicate edge id '${edge.id}'.`);
    }
    edgeIds.add(edge.id);

    if (edge.source === edge.target) {
      errors.push(`Self-loop edge '${edge.id}' on node '${edge.source}' is forbidden.`);
      continue;
    }
    const src = nodeMap.get(edge.source);
    const dst = nodeMap.get(edge.target);
    if (!src || !dst) {
      errors.push(`Edge '${edge.id}' references missing source or target node.`);
      continue;
    }
    if (dst.type === "TRIGGER") {
      errors.push(`TRIGGER node '${dst.id}' cannot have incoming edges.`);
    }

    if (src.type === "CONDITION" && edge.sourceHandle !== "true" && edge.sourceHandle !== "false") {
      errors.push(
        `CONDITION node '${src.label}' edge '${edge.id}' must use 'true' or 'false' branch handle.`
      );
    }
    if (
      src.type === "WAIT_FOR_RESPONSE" &&
      edge.sourceHandle !== "responded" &&
      edge.sourceHandle !== "timed_out"
    ) {
      errors.push(
        `WAIT_FOR_RESPONSE node '${src.label}' edge '${edge.id}' must use 'responded' or 'timed_out' handle.`
      );
    }

    outgoing.get(src.id)!.push(edge);
    inDegree.set(dst.id, (inDegree.get(dst.id) ?? 0) + 1);
  }

  // Kahn's topological sort to detect cycles deterministically
  const queue: string[] = [];
  const tempIn = new Map(inDegree);
  for (const [id, deg] of tempIn.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visitedTopo = 0;
  while (queue.length > 0) {
    const curr = queue.shift()!;
    visitedTopo++;
    for (const edge of outgoing.get(curr) ?? []) {
      const nextDeg = (tempIn.get(edge.target) ?? 0) - 1;
      tempIn.set(edge.target, nextDeg);
      if (nextDeg === 0) queue.push(edge.target);
    }
  }
  if (visitedTopo !== nodeMap.size) {
    errors.push("Workflow graph contains a cycle; workflows must be acyclic (DAG).");
  }

  // Reachability from the single TRIGGER node
  if (triggerNode) {
    const reachable = new Set<string>([triggerNode.id]);
    const bfs = [triggerNode.id];
    while (bfs.length > 0) {
      const curr = bfs.shift()!;
      for (const edge of outgoing.get(curr) ?? []) {
        if (!reachable.has(edge.target)) {
          reachable.add(edge.target);
          bfs.push(edge.target);
        }
      }
    }
    for (const node of nodes) {
      if (!reachable.has(node.id)) {
        errors.push(`Orphan node '${node.label}' (${node.id}) is not reachable from the Trigger.`);
      }
    }
  }

  // Per-node config safety checks
  for (const node of nodes) {
    const cfg = node.config ?? {};
    if (node.type === "CONDITION") {
      const rules = Array.isArray(cfg.rules) ? cfg.rules : [];
      if (rules.length === 0) {
        errors.push(`Condition node '${node.label}' requires at least one rule.`);
      }
      for (const r of rules) {
        const parsedRule = workflowConditionRuleSchema.safeParse(r);
        if (!parsedRule.success) {
          errors.push(`Condition node '${node.label}' has an invalid rule configuration.`);
          break;
        }
      }
    }
    if (node.type === "DELAY") {
      const mins = Number(cfg.delayMinutes ?? cfg.minutes ?? 0);
      if (!Number.isFinite(mins) || mins < 1 || mins > 43200) {
        errors.push(`Delay node '${node.label}' must specify 1..43200 minutes.`);
      }
    }
    if (node.type === "WAIT_FOR_RESPONSE") {
      const mins = Number(cfg.timeoutMinutes ?? 60);
      if (!Number.isFinite(mins) || mins < 1 || mins > 43200) {
        errors.push(`Wait node '${node.label}' must specify timeoutMinutes between 1 and 43200.`);
      }
    }
    if (node.type === "CRM_UPDATE_STATUS") {
      const allowedStatuses = new Set([
        "NEW",
        "CONTACTED",
        "INTERESTED",
        "QUALIFIED",
        "SITE_VISIT",
        "NEGOTIATION",
        "FOLLOW_UP",
        "LOST",
      ]);
      const status = cfg.status ?? "INTERESTED";
      if (typeof status !== "string" || !allowedStatuses.has(status)) {
        errors.push(
          `CRM status node '${node.label}' must use a supported lead status; CONVERTED requires the customer conversion flow.`
        );
      }
    }
    if (node.type === "CRM_CREATE_FOLLOW_UP") {
      const dueHours = Number(cfg.dueHoursFromNow ?? 24);
      if (!Number.isInteger(dueHours) || dueHours < 1 || dueHours > 720) {
        errors.push(`Follow-up node '${node.label}' due hours must be between 1 and 720.`);
      }
      if (cfg.followUpType !== undefined && !["CALL", "WHATSAPP", "EMAIL", "SITE_VISIT", "MEETING", "OTHER"].includes(String(cfg.followUpType))) {
        errors.push(`Follow-up node '${node.label}' has an unsupported follow-up type.`);
      }
      if (cfg.priority !== undefined && !["LOW", "MEDIUM", "HIGH", "URGENT"].includes(String(cfg.priority))) {
        errors.push(`Follow-up node '${node.label}' has an unsupported priority.`);
      }
      if (cfg.title !== undefined && (typeof cfg.title !== "string" || cfg.title.trim().length < 2 || cfg.title.length > 200)) {
        errors.push(`Follow-up node '${node.label}' title must be 2 to 200 characters.`);
      }
    }
    if (cfg.approvalExpiryHours !== undefined) {
      const exp = Number(cfg.approvalExpiryHours);
      if (!Number.isFinite(exp) || exp < 1 || exp > 336) {
        errors.push(`Node '${node.label}' approvalExpiryHours must be between 1 and 336 hours.`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    triggerNodeId: triggerNode?.id ?? null,
  };
}
