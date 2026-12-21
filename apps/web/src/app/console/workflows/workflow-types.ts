import type {
  WorkflowConditionRule,
  WorkflowEdgeInput,
  WorkflowNodeInput,
} from "@/lib/workflow-graph";
import type {
  WorkflowEdgeHandle,
  WorkflowNodeType,
  WorkflowPresetBlueprint,
  WorkflowRunStatusValue,
  WorkflowStatusValue,
  WorkflowTriggerType,
} from "@/lib/workflow-constants";

export type {
  WorkflowConditionRule,
  WorkflowEdgeHandle,
  WorkflowEdgeInput,
  WorkflowNodeInput,
  WorkflowNodeType,
  WorkflowPresetBlueprint,
  WorkflowRunStatusValue,
  WorkflowStatusValue,
  WorkflowTriggerType,
};

export interface WorkflowOverviewMetrics {
  totalWorkflows: number;
  activeWorkflows: number;
  draftWorkflows: number;
  pausedWorkflows: number;
  runsRunning: number;
  runsWaiting: number;
  runsCompleted: number;
  runsFailed: number;
  pendingApprovals: number;
  unknownReconcileCount: number;
  deadLetterEvents: number;
  pendingOutboxEvents: number;
}

export interface WorkflowVersionSummary {
  id: string;
  version: number;
  publishedAt: string;
  validationHash: string;
}

export interface WorkflowVersionFull extends WorkflowVersionSummary {
  triggerType: string;
  triggerConfigJson: Record<string, unknown>;
  nodesJson: WorkflowNodeInput[];
  edgesJson: WorkflowEdgeInput[];
}

export interface WorkflowListItem {
  id: string;
  companyId: string;
  name: string;
  description: string | null;
  status: WorkflowStatusValue;
  latestVersion: number;
  draftTriggerType: WorkflowTriggerType;
  draftTriggerConfigJson: Record<string, unknown>;
  draftNodesJson: WorkflowNodeInput[];
  draftEdgesJson: WorkflowEdgeInput[];
  draftViewportJson: { x: number; y: number; zoom: number };
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdByUser?: { id: string; fullName: string } | null;
  updatedByUser?: { id: string; fullName: string } | null;
  versions?: WorkflowVersionSummary[];
}

export interface WorkflowRunItem {
  id: string;
  companyId: string;
  workflowId: string;
  workflowVersionId: string;
  leadId: string | null;
  triggerEventId: string | null;
  status: WorkflowRunStatusValue;
  isDryRun: boolean;
  currentNodeId: string | null;
  nextRunAt: string | null;
  retryCount: number;
  stepsExecuted: number;
  maxSteps: number;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  workflow?: { id: string; name: string; status: WorkflowStatusValue } | null;
  workflowVersion?: { id: string; version: number; publishedAt: string } | null;
  lead?: { id: string; fullName: string; status: string; phone?: string | null; email?: string | null } | null;
}

export interface WorkflowStepLogItem {
  id: string;
  runId: string;
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  status: string;
  stepIdempotencyKey: string;
  complianceReason: string | null;
  inputJson: Record<string, unknown>;
  outputJson: Record<string, unknown>;
  errorMessage: string | null;
  executedAt: string;
}

export interface WorkflowApprovalItem {
  id: string;
  companyId: string;
  runId: string;
  stepLogId: string | null;
  workflowVersionId: string;
  nodeId: string;
  leadId: string | null;
  channel: "WHATSAPP" | "EMAIL" | "VOICE" | null;
  actionType: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
  requiredRole: string | null;
  draftedPayloadJson: Record<string, unknown>;
  complianceSnapshotJson: Record<string, unknown>;
  requestedAt: string;
  expiresAt: string;
  decidedByUserId: string | null;
  decidedAt: string | null;
  decisionNotes: string | null;
  run?: {
    id: string;
    status: string;
    workflowId: string;
    workflow?: { id: string; name: string } | null;
  } | null;
  lead?: {
    id: string;
    fullName: string;
    phone: string | null;
    email: string | null;
  } | null;
  decidedByUser?: { id: string; fullName: string } | null;
}

export interface WorkflowActionDispatchItem {
  id: string;
  companyId: string;
  runId: string;
  stepLogId: string | null;
  nodeId: string;
  channel: "WHATSAPP" | "EMAIL" | "VOICE";
  actionType: string;
  providerMode: string;
  providerIdempotencyKey: string;
  dispatchStatus: "INTENT_RECORDED" | "DISPATCHING" | "SENT" | "FAILED" | "UNKNOWN_RECONCILE";
  requestPayloadJson: Record<string, unknown>;
  providerExternalId: string | null;
  responsePayloadJson: Record<string, unknown>;
  reconciledAt: string | null;
  reconciledByUserId: string | null;
  reconciliationNotes: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  run?: {
    id: string;
    status: string;
    leadId: string | null;
    workflow?: { id: string; name: string } | null;
  } | null;
}

export interface WorkflowRunDetail extends WorkflowRunItem {
  workflowVersion?: WorkflowVersionFull | null;
  stepLogs: WorkflowStepLogItem[];
  approvals: WorkflowApprovalItem[];
  dispatches: WorkflowActionDispatchItem[];
}

export interface AutomationEventItem {
  id: string;
  companyId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  idempotencyKey: string | null;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  attempts: number;
  maxAttempts: number;
  claimedBy: string | null;
  lastError: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface WorkflowBuilderCatalog {
  salesTeam: Array<{ id: string; fullName: string; email: string; role: string }>;
  whatsappTemplates: Array<{
    id: string;
    name: string;
    category: string;
    language: string;
    purpose: string;
    bodyText: string;
    status: string;
  }>;
  emailTemplates: Array<{
    id: string;
    name: string;
    purpose: string;
    subjectTemplate: string;
    bodyText: string;
    status: string;
  }>;
  sampleLeads: Array<{
    id: string;
    fullName: string;
    phone: string | null;
    email: string | null;
    status: string;
    priority: string;
    budgetMin: number | null;
    budgetMax: number | null;
    preferredLocation: string | null;
    preferredBhk: number | null;
    whatsappOptIn: boolean;
    emailOptIn: boolean;
    voiceOptIn: boolean;
  }>;
}

export interface WorkerHealthStatus {
  redisConnected: boolean;
  workerStatus: "HEALTHY" | "STALE" | "OFFLINE";
  heartbeat: {
    workerId: string;
    timestamp: string;
    status: string;
    pid?: number;
    lastDispatch?: Record<string, unknown> | null;
  } | null;
  queues: {
    pendingEvents: number;
    abandonedEvents: number;
    failedEvents: number;
    waitingRuns: number;
    overdueWaitingRuns: number;
    pendingApprovals: number;
    overdueApprovals: number;
    needsReconciliationRuns: number;
  };
}

export interface DryRunTraceStep {
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  status: string;
  complianceReason?: string;
  simulatedOutput: Record<string, unknown>;
}
