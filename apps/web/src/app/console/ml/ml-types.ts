export type MlTabKey =
  | "overview"
  | "models"
  | "embeddings"
  | "forecasts"
  | "monitoring";

export interface MlMonitoringPayload {
  companyId: string;
  generatedAt: string;
  modelHealth: {
    hasActiveModel: boolean;
    totalVersions: number;
    activeVersion: {
      id: string;
      modelName: string;
      modelFamily: string;
      versionNumber: number;
      calibrationTier: string;
      trainingSampleCount: number;
      positiveSampleCount: number;
      negativeSampleCount: number;
      holdoutSampleCount: number;
      promotedAt: string | null;
      metrics: {
        rocAuc: number | null;
        prAuc: number | null;
        brierScore: number | null;
        ece: number | null;
        liftTop20: number | null;
      };
    } | null;
  };
  predictions: {
    last7dTotal: number;
    last7dFallbackCount: number;
    last7dFallbackRate: number | null;
    last30dTotal: number;
    last30dFallbackCount: number;
    last30dFallbackRate: number | null;
    highDropOffCount30d: number;
    meanMlProbability30d: number | null;
    analysisSampleCount: number;
    analysisSampleLimit: number;
    distribution: Array<{ bucket: string; count: number }>;
  };
  engineComparison: {
    pairedLeadCount: number;
    meanMlProbability: number | null;
    meanDeterministicNormalized: number | null;
    meanAbsoluteDifference: number | null;
  };
  snapshots: {
    labeledCount: number;
    recent30dCount: number;
    labeledSampleCount: number;
    recent30dSampleCount: number;
  };
  driftIndicators: Array<{
    featureName: string;
    psi: number | null;
    status: "STABLE" | "MODERATE_SHIFT" | "HIGH_SHIFT" | "INSUFFICIENT_DATA";
    baselineCount: number;
    currentCount: number;
  }>;
  embeddings: {
    property: EmbeddingScopeSummary;
    knowledgeChunk: EmbeddingScopeSummary;
  };
  alerts: Array<{
    code: string;
    severity: "INFO" | "WARNING" | "CRITICAL";
    message: string;
  }>;
}

export interface EmbeddingScopeSummary {
  eligibleCount: number;
  versionsCount: number;
  activeVersion: EmbeddingVersionRow | null;
  buildingCount: number;
}

export interface EmbeddingVersionRow {
  id: string;
  scope: "PROPERTY" | "KNOWLEDGE_CHUNK";
  modelName: string;
  versionTag: string;
  status: string;
  isActive: boolean;
  expectedCount: number;
  completedCount: number;
  failedCount: number;
  activatedAt: string | null;
  updatedAt: string;
}

export interface ModelVersionRow {
  id: string;
  modelName: string;
  modelFamily: string;
  versionNumber: number;
  status: string;
  calibrationTier: string;
  isActive: boolean;
  trainingSampleCount: number;
  positiveSampleCount: number;
  negativeSampleCount: number;
  validationSampleCount: number;
  holdoutSampleCount: number;
  metricsJson: Record<string, unknown>;
  trainedAt: string | null;
  promotedAt: string | null;
  rolledBackAt: string | null;
}

export interface HybridSearchItem {
  id: string;
  title: string;
  location: string;
  propertyType: string;
  bhk: number | null;
  price: number | null;
  status: string;
  enquiryCount: number;
  hybridScore: number;
  scoreBreakdown: {
    semanticScore: number;
    ftsKeywordScore: number;
    structuredFitScore: number;
    behavioralScore: number;
  };
  matchReasons: string[];
}

export interface SalesForecastRow {
  id: string;
  horizonDays: number;
  modelFamily: string;
  calibrationTier: string;
  predictedConversions: number | null;
  lowerBound: number | null;
  upperBound: number | null;
  historicalConversionRate: number | null;
  sampleLeadCount: number;
  summary: string | null;
  generatedAt: string;
}

export interface ForecastPayload {
  companyId: string;
  totals: {
    totalLeadsScanned: number;
    resolvedLeads: number;
    convertedLeads: number;
    lostLeads: number;
    activePipelineLeads: number;
    minResolvedRequired: number;
  };
  forecasts: SalesForecastRow[];
  sourceBreakdown: Array<{
    source: string;
    totalLeads: number;
    resolvedLeads: number;
    convertedLeads: number;
    lostLeads: number;
    activeLeads: number;
    conversionRate: number | null;
    ciLow: number | null;
    ciHigh: number | null;
  }>;
  repBreakdown: Array<{
    userId: string;
    fullName: string;
    role: string;
    totalLeads: number;
    resolvedLeads: number;
    convertedLeads: number;
    activeLeads: number;
    conversionRate: number | null;
  }>;
}

export interface AtRiskPredictionRow {
  id: string;
  leadId: string;
  scoringEngine: string;
  conversionProbability: number | null;
  confidenceLow: number | null;
  confidenceHigh: number | null;
  calibrationTier: string;
  priorityBand: string;
  dropOffRiskScore: number | null;
  explanationSummary: string | null;
  predictedAt: string;
  lead: {
    id: string;
    fullName: string;
    status: string;
    source: string;
    priority: string;
    preferredLocation: string | null;
    assignedToUser: { id: string; fullName: string } | null;
  };
}
