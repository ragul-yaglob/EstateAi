export interface AgentDirectoryItem {
  agentType: string;
  label: string;
  description: string;
  requiredPermission: string;
  defaultAllowedTools: string[];
  enabled: boolean;
  allowOllama: boolean;
  modelName: string | null;
  requireApprovalForWrites: boolean;
  allowedTools: string[];
  systemInstructions: string | null;
  dailyRunLimit: number;
  retentionDays: number;
  defaultLanguage: "en" | "ta" | "bilingual";
  lastExecutedAt: string | null;
  lastStatus: string | null;
  lastExecutionMode: string | null;
  successCount30d: number;
  failedCount30d: number;
  updatedAt: string | null;
}

export interface AgentOverviewMetrics {
  totalRuns30d: number;
  waitingApprovalCount: number;
  escalatedRuns30d: number;
  failedRuns30d: number;
  indexedKnowledgeDocs: number;
  leadScoresRecorded: number;
}

export interface AiCapabilitiesData {
  ok: boolean;
  serviceReachable: boolean;
  company_id: string;
  ollama: {
    reachable: boolean;
    status: string;
    models: string[];
  };
  embeddings: {
    available: boolean;
    reason: string;
  };
  agents: string[];
  error?: string;
}

export interface KnowledgeDocItem {
  id: string;
  sourceType: string;
  propertyId: string | null;
  title: string;
  status: string;
  chunkCount: number;
  indexedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeSearchMatch {
  chunkId: string;
  documentId: string;
  title: string;
  sourceType: string;
  chunkText: string;
  rank: number;
  injectionFlagged: boolean;
}

export interface AgentRunListItem {
  id: string;
  idempotencyKey: string;
  agentType: string;
  workflowRunId: string | null;
  leadId: string | null;
  channel: string | null;
  status: string;
  executionMode: string;
  modelUsed: string | null;
  latencyMs: number | null;
  errorMessage: string | null;
  createdAt: string;
  lead: { id: string; fullName: string; status: string } | null;
  _count: { toolCalls: number };
}

export interface AgentRunDetailData extends AgentRunListItem {
  inputSnapshotJson: Record<string, unknown>;
  outputJson: Record<string, unknown>;
  toolCalls: Array<{
    id: string;
    toolName: string;
    argumentsJson: Record<string, unknown>;
    permissionChecked: string;
    requiresApproval: boolean;
    outcome: string;
    resultJson: Record<string, unknown>;
    createdAt: string;
    workflowApproval: {
      id: string;
      status: string;
      expiresAt: string;
      decidedAt: string | null;
      decisionNotes: string | null;
    } | null;
  }>;
}

export interface AiApprovalQueueItem {
  id: string;
  runId: string;
  nodeId: string;
  leadId: string | null;
  channel: string | null;
  actionType: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
  draftedPayloadJson: Record<string, unknown>;
  complianceSnapshotJson: Record<string, unknown>;
  requestedAt: string;
  expiresAt: string;
  decidedAt: string | null;
  decisionNotes: string | null;
  lead: { id: string; fullName: string; email: string | null; phone: string | null } | null;
  run: {
    id: string;
    status: string;
    workflow: { id: string; name: string };
  };
}

export interface LeadScoreRecord {
  id: string;
  leadId: string;
  scoringEngine: string;
  totalScore: number;
  fitScore: number;
  engagementScore: number;
  intentScore: number;
  temperature: "HOT" | "WARM" | "COLD";
  factorsJson: {
    breakdown?: Array<{
      category: string;
      code: string;
      points: number;
      explanation: string;
    }>;
    explanations?: string[];
  };
  scoredAt: string;
  lead: {
    id: string;
    fullName: string;
    status: string;
    preferredLocation: string | null;
    budgetMax: string | number | null;
  };
}

export interface LeadSelectorOption {
  id: string;
  fullName: string;
  status: string;
  preferredLocation: string | null;
}
