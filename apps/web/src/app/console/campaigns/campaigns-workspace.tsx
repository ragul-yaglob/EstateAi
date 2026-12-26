"use client";

import * as React from "react";
import Link from "next/link";
import {
  BarChart3,
  CheckCircle2,
  Clock,
  Eye,
  Mail,
  Megaphone,
  MessageSquare,
  Pause,
  Pencil,
  PhoneCall,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Users,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/patterns/error-banner";

type CommunicationChannel = "WHATSAPP" | "EMAIL" | "VOICE";
type CampaignStatus =
  | "DRAFT"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "SCHEDULED"
  | "RUNNING"
  | "PAUSED"
  | "COMPLETED"
  | "CANCELLED"
  | "FAILED";

interface CampaignAudienceRecord {
  id: string;
  name: string;
  filterJson: Record<string, unknown>;
  estimatedCount: number;
  includeLeads: boolean;
  includeCustomers: boolean;
  requireOptIn: boolean;
}

interface CampaignMessageRecord {
  id: string;
  variantKey: string;
  channel: CommunicationChannel;
  subject: string | null;
  bodyPreview: string;
  templateRefId: string | null;
  language: string;
}

interface CampaignApprovalRecord {
  id: string;
  status: string;
  decisionNotes: string | null;
  decidedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

interface CampaignHistoryRecord {
  id: string;
  fromStatus: CampaignStatus | null;
  toStatus: CampaignStatus;
  eventType: string;
  notes: string | null;
  createdAt: string;
}

interface CampaignPerfEventRecord {
  id: string;
  eventType: string;
  occurredAt: string;
  metadataJson: Record<string, unknown>;
}

interface CampaignRecord {
  id: string;
  companyId: string;
  name: string;
  description: string | null;
  channel: CommunicationChannel;
  status: CampaignStatus;
  timezone: string;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  totalRecipients: number;
  eligibleRecipients: number;
  suppressedRecipients: number;
  sentCount: number;
  deliveredCount: number;
  failedCount: number;
  metadataJson?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  audiences?: CampaignAudienceRecord[];
  messages?: CampaignMessageRecord[];
  approvals?: CampaignApprovalRecord[];
  executionHistory?: CampaignHistoryRecord[];
  performanceEvents?: CampaignPerfEventRecord[];
}

interface CampaignSummaryData {
  total: number;
  draft: number;
  pendingApproval: number;
  approved: number;
  scheduled: number;
  running: number;
  paused: number;
  completed: number;
  cancelled: number;
  failed: number;
  aggregateStats: {
    totalRecipients: number;
    eligibleRecipients: number;
    suppressedRecipients: number;
    sentCount: number;
    deliveredCount: number;
    failedCount: number;
  };
}

interface PreviewCandidate {
  targetType: "LEAD" | "CUSTOMER";
  leadId: string | null;
  customerId: string | null;
  fullName: string;
  maskedContact: string | null;
  statusLabel: string;
  eligible: boolean;
  suppressionReason: string | null;
}

interface AudiencePreviewData {
  platformVoiceBlocked: boolean;
  totalMatched: number;
  eligibleCount: number;
  suppressedCount: number;
  items: PreviewCandidate[];
}

interface CampaignAssistanceData {
  objective: string;
  draft: {
    name: string;
    description: string;
    channel: CommunicationChannel;
    timezone: string;
    audience: {
      name: string;
      filterJson: Record<string, unknown>;
    };
    message: { subject?: string; bodyPreview: string; language: string };
  };
  audience: {
    totalMatched: number;
    eligibleCount: number;
    suppressedCount: number;
    mlSignal: string;
    scoringCandidates: number;
  };
  personalizationExamples: Array<{
    fullName: string;
    maskedContact: string | null;
    bodyPreview: string;
    subjectPreview?: string;
  }>;
  timing: {
    recommendedLocalHour: number;
    timezone: string;
    historicalCampaignCount: number;
    explanation: string;
  };
  followUp: {
    workflowPresetKey: string;
    workflowName: string;
    delayHours: number;
    requiresStage7Activation: boolean;
    sendsCommunications: boolean;
  };
  aiDecision: {
    agentRunId: string;
    executionMode: string;
    explanation: string;
    promptInjectionDetected: boolean;
  };
}

interface CampaignOptimizationData {
  metrics: {
    simulatedSent: number;
    suppressed: number;
    audienceSize: number;
    engagementEvents: number;
    historicalEngagementRate: number | null;
    engagementRate: number;
    suppressionRate: number;
    historicalCampaignCount: number;
  };
  recommendations: Array<{
    title: string;
    explanation: string;
    priority: "HIGH" | "MEDIUM" | "LOW";
  }>;
  aiDecision: {
    executionMode: string;
    explanation: string;
  };
}

interface RecipientRecord {
  id: string;
  status: string;
  suppressionReason: string | null;
  processedAt: string | null;
  fullName: string;
  maskedContact: string | null;
  leadStatus: string | null;
}

interface TemplatesData {
  whatsappTemplates: Array<{
    id: string;
    name: string;
    language: string;
    bodyText: string;
    status: string;
  }>;
  emailTemplates: Array<{
    id: string;
    name: string;
    subjectTemplate: string;
    bodyText: string;
    status: string;
  }>;
  voiceAgentConfig: {
    id: string;
    agentName: string;
    language: string;
    greetingEn: string;
    greetingTa: string;
  } | null;
}

interface CampaignsWorkspaceProps {
  companyId: string;
  companyName: string;
  defaultTimezone: string;
  role: string;
  isSuperAdmin: boolean;
}

const LEAD_STATUS_OPTIONS = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "SITE_VISIT",
  "NEGOTIATION",
  "CONVERTED",
];

const LEAD_SOURCE_OPTIONS = [
  "WEBSITE",
  "WHATSAPP",
  "EMAIL",
  "VOICE_CALL",
  "REFERRAL",
  "PORTAL",
  "MANUAL",
];

function statusBadgeVariant(status: CampaignStatus) {
  switch (status) {
    case "COMPLETED":
    case "APPROVED":
      return "success";
    case "RUNNING":
    case "SCHEDULED":
      return "info";
    case "PENDING_APPROVAL":
    case "PAUSED":
      return "warning";
    case "FAILED":
    case "CANCELLED":
      return "danger";
    default:
      return "neutral";
  }
}

function ChannelIcon({ channel }: { channel: CommunicationChannel }) {
  if (channel === "WHATSAPP") return <MessageSquare className="h-4 w-4 text-emerald-600" />;
  if (channel === "EMAIL") return <Mail className="h-4 w-4 text-blue-600" />;
  return <PhoneCall className="h-4 w-4 text-violet-600" />;
}

function formatDateTime(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function CampaignsWorkspace({
  companyId,
  companyName,
  defaultTimezone,
  role,
  isSuperAdmin,
}: CampaignsWorkspaceProps) {
  const [summary, setSummary] = React.useState<CampaignSummaryData | null>(null);
  const [campaigns, setCampaigns] = React.useState<CampaignRecord[]>([]);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);

  const [search, setSearch] = React.useState("");
  const [channelFilter, setChannelFilter] = React.useState<string>("");
  const [statusFilter, setStatusFilter] = React.useState<string>("");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = React.useState<string | null>(null);

  // Create / Edit Modal State
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [formName, setFormName] = React.useState("");
  const [formDescription, setFormDescription] = React.useState("");
  const [formChannel, setFormChannel] = React.useState<CommunicationChannel>("WHATSAPP");
  const [formTimezone, setFormTimezone] = React.useState(defaultTimezone || "Asia/Kolkata");
  const [formScheduledAt, setFormScheduledAt] = React.useState("");
  const [formAudienceName, setFormAudienceName] = React.useState("Primary Lead Segment");
  const [formLeadStatuses, setFormLeadStatuses] = React.useState<string[]>(["NEW", "QUALIFIED"]);
  const [formLeadSources, setFormLeadSources] = React.useState<string[]>([]);
  const [formLeadIds, setFormLeadIds] = React.useState<string[]>([]);
  const [formIntent, setFormIntent] = React.useState<string>("");
  const [formLocation, setFormLocation] = React.useState("");
  const [formIncludeLeads, setFormIncludeLeads] = React.useState(true);
  const [formIncludeCustomers, setFormIncludeCustomers] = React.useState(false);
  const [formSubject, setFormSubject] = React.useState("");
  const [formBodyPreview, setFormBodyPreview] = React.useState("");
  const [formTemplateRefId, setFormTemplateRefId] = React.useState("");
  const [formLanguage, setFormLanguage] = React.useState("en");

  const [templates, setTemplates] = React.useState<TemplatesData | null>(null);
  const [previewData, setPreviewData] = React.useState<AudiencePreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [aiObjective, setAiObjective] = React.useState("");
  const [aiAssistance, setAiAssistance] = React.useState<CampaignAssistanceData | null>(null);
  const [aiAssistanceLoading, setAiAssistanceLoading] = React.useState(false);
  const [followUpLoading, setFollowUpLoading] = React.useState(false);
  const [optimization, setOptimization] = React.useState<CampaignOptimizationData | null>(null);
  const [optimizationLoading, setOptimizationLoading] = React.useState(false);

  // Detail Modal State
  const [selectedCampaign, setSelectedCampaign] = React.useState<CampaignRecord | null>(null);
  const [detailTab, setDetailTab] = React.useState<"overview" | "recipients" | "history">("overview");
  const [recipients, setRecipients] = React.useState<RecipientRecord[]>([]);
  const [recipientsLoading, setRecipientsLoading] = React.useState(false);
  const [mutating, setMutating] = React.useState(false);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (isSuperAdmin && companyId) qs.set("companyId", companyId);
      if (search.trim()) qs.set("search", search.trim());
      if (channelFilter) qs.set("channel", channelFilter);
      if (statusFilter) qs.set("status", statusFilter);
      qs.set("page", String(page));
      qs.set("limit", "10");

      const sumQs = new URLSearchParams();
      if (isSuperAdmin && companyId) sumQs.set("companyId", companyId);

      const [listRes, sumRes] = await Promise.all([
        fetch(`/api/v1/campaigns?${qs.toString()}`),
        fetch(`/api/v1/campaigns/summary?${sumQs.toString()}`),
      ]);

      if (!listRes.ok) {
        const body = await listRes.json().catch(() => ({}));
        throw new Error(body?.error?.message ?? "Failed to load campaigns.");
      }
      if (!sumRes.ok) {
        const body = await sumRes.json().catch(() => ({}));
        throw new Error(body?.error?.message ?? "Failed to load campaign summary.");
      }

      const listJson = await listRes.json();
      const sumJson = await sumRes.json();

      setCampaigns(listJson.items ?? []);
      setTotal(listJson.total ?? 0);
      setTotalPages(listJson.totalPages ?? 1);
      setSummary(sumJson.summary ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load campaigns.");
    } finally {
      setLoading(false);
    }
  }, [companyId, isSuperAdmin, search, channelFilter, statusFilter, page]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const loadTemplates = React.useCallback(
    async (channel: CommunicationChannel) => {
      try {
        const qs = new URLSearchParams({ channel });
        if (isSuperAdmin && companyId) qs.set("companyId", companyId);
        const res = await fetch(`/api/v1/campaigns/templates?${qs.toString()}`);
        if (res.ok) {
          const data = await res.json();
          setTemplates(data);
        }
      } catch {
        // Non-blocking
      }
    },
    [companyId, isSuperAdmin]
  );

  const openCreateModal = () => {
    setEditingId(null);
    setFormName("");
    setFormDescription("");
    setFormChannel("WHATSAPP");
    setFormTimezone(defaultTimezone || "Asia/Kolkata");
    setFormScheduledAt("");
    setFormAudienceName("Primary Lead Segment");
    setFormLeadStatuses(["NEW", "QUALIFIED"]);
    setFormLeadSources([]);
    setFormLeadIds([]);
    setFormIntent("");
    setFormLocation("");
    setFormIncludeLeads(true);
    setFormIncludeCustomers(false);
    setFormSubject("");
    setFormBodyPreview("Hello! We have new curated properties matching your preferences. Reply YES to schedule a site visit.");
    setFormTemplateRefId("");
    setFormLanguage("en");
    setAiObjective("");
    setAiAssistance(null);
    setPreviewData(null);
    setEditorOpen(true);
    void loadTemplates("WHATSAPP");
  };

  const openEditModal = (camp: CampaignRecord) => {
    setEditingId(camp.id);
    setFormName(camp.name);
    setFormDescription(camp.description ?? "");
    setFormChannel(camp.channel);
    setFormTimezone(camp.timezone || defaultTimezone || "Asia/Kolkata");
    setFormScheduledAt(
      camp.scheduledAt ? new Date(camp.scheduledAt).toISOString().slice(0, 16) : ""
    );

    const aud = camp.audiences?.[0];
    const fj = (aud?.filterJson ?? {}) as Record<string, unknown>;
    setFormAudienceName(aud?.name ?? "Primary Lead Segment");
    setFormLeadStatuses(Array.isArray(fj.leadStatuses) ? (fj.leadStatuses as string[]) : []);
    setFormLeadSources(Array.isArray(fj.leadSources) ? (fj.leadSources as string[]) : []);
    setFormLeadIds(Array.isArray(fj.leadIds) ? (fj.leadIds as string[]) : []);
    setFormIntent(typeof fj.intent === "string" ? fj.intent : "");
    setFormLocation(typeof fj.preferredLocation === "string" ? fj.preferredLocation : "");
    setFormIncludeLeads(aud?.includeLeads ?? true);
    setFormIncludeCustomers(aud?.includeCustomers ?? false);

    const msg = camp.messages?.[0];
    setFormSubject(msg?.subject ?? "");
    setFormBodyPreview(msg?.bodyPreview ?? "");
    setFormTemplateRefId(msg?.templateRefId ?? "");
    setFormLanguage(msg?.language ?? "en");
    setAiObjective("");
    setAiAssistance(null);
    setPreviewData(null);
    setEditorOpen(true);
    void loadTemplates(camp.channel);
  };

  const handleChannelChange = (nextChannel: CommunicationChannel) => {
    setFormChannel(nextChannel);
    setFormTemplateRefId("");
    setPreviewData(null);
    void loadTemplates(nextChannel);
  };

  const applyTemplate = (templateId: string) => {
    setFormTemplateRefId(templateId);
    if (!templates || !templateId) return;
    if (formChannel === "WHATSAPP") {
      const tpl = templates.whatsappTemplates.find((t) => t.id === templateId);
      if (tpl) {
        setFormBodyPreview(tpl.bodyText);
        setFormLanguage(tpl.language || "en");
      }
    } else if (formChannel === "EMAIL") {
      const tpl = templates.emailTemplates.find((t) => t.id === templateId);
      if (tpl) {
        setFormSubject(tpl.subjectTemplate);
        setFormBodyPreview(tpl.bodyText);
      }
    } else if (formChannel === "VOICE" && templates.voiceAgentConfig) {
      setFormBodyPreview(templates.voiceAgentConfig.greetingEn);
      setFormLanguage(templates.voiceAgentConfig.language || "en");
    }
  };

  const buildFilterJson = () => {
    const filter: Record<string, unknown> = {};
    if (formLeadStatuses.length > 0) filter.leadStatuses = formLeadStatuses;
    if (formLeadSources.length > 0) filter.leadSources = formLeadSources;
    if (formLeadIds.length > 0) filter.leadIds = formLeadIds;
    if (formIntent) filter.intent = formIntent;
    if (formLocation.trim()) filter.preferredLocation = formLocation.trim();
    return filter;
  };

  const handleGenerateCampaignAssistance = async () => {
    setAiAssistanceLoading(true);
    setError(null);
    try {
      const idempotencyKey = `campaign-assist-${crypto.randomUUID()}`;
      const res = await fetch("/api/v1/campaigns/ai-assist", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          ...(isSuperAdmin && companyId ? { companyId } : {}),
          objective: aiObjective.trim(),
          channel: formChannel,
          idempotencyKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "Failed to generate campaign assistance.");
      }

      const assistance = data.data as CampaignAssistanceData;
      setAiAssistance(assistance);
      setFormName(assistance.draft.name);
      setFormDescription(assistance.draft.description);
      setFormTimezone(assistance.draft.timezone);
      setFormAudienceName(assistance.draft.audience.name);
      const filter = assistance.draft.audience.filterJson;
      setFormLeadStatuses(Array.isArray(filter.leadStatuses) ? filter.leadStatuses as string[] : []);
      setFormLeadSources(Array.isArray(filter.leadSources) ? filter.leadSources as string[] : []);
      setFormLeadIds(Array.isArray(filter.leadIds) ? filter.leadIds as string[] : []);
      setFormIntent(typeof filter.intent === "string" ? filter.intent : "");
      setFormLocation(typeof filter.preferredLocation === "string" ? filter.preferredLocation : "");
      setFormSubject(assistance.draft.message.subject ?? "");
      setFormBodyPreview(assistance.draft.message.bodyPreview);
      setFormLanguage(assistance.draft.message.language);
      setFormTemplateRefId("");
      setActionFeedback(
        `AI-assisted draft suggestions applied using ${assistance.audience.mlSignal} signals. Review and edit before saving.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate campaign assistance.");
    } finally {
      setAiAssistanceLoading(false);
    }
  };

  const handleCreateFollowUpWorkflowDraft = async () => {
    if (!aiAssistance) return;
    setFollowUpLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/workflows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin && companyId ? { companyId } : {}),
          name: `${aiAssistance.followUp.workflowName}: ${formName.trim() || "Campaign"}`.slice(0, 160),
          description: `Draft only. Creates a CRM follow-up task ${aiAssistance.followUp.delayHours} hours after campaign engagement; no communications are sent.`,
          presetKey: aiAssistance.followUp.workflowPresetKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "Failed to create the Stage 7 follow-up workflow draft.");
      }
      setActionFeedback(`Stage 7 workflow draft created: ${data.data.workflow.name}. It remains inactive until reviewed and activated.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create the Stage 7 workflow draft.");
    } finally {
      setFollowUpLoading(false);
    }
  };

  const handlePreviewAudience = async () => {
    setPreviewLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/campaigns/audience-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin && companyId ? { companyId } : {}),
          channel: formChannel,
          filterJson: buildFilterJson(),
          includeLeads: formIncludeLeads,
          includeCustomers: formIncludeCustomers,
          requireOptIn: true,
          limit: 50,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "Failed to preview audience.");
      }
      setPreviewData(data.preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to preview audience.");
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSaveCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        ...(isSuperAdmin && companyId ? { companyId } : {}),
        name: formName.trim(),
        description: formDescription.trim() || undefined,
        ...(editingId ? {} : { channel: formChannel }),
        ...(!editingId && aiAssistance
          ? {
              aiAssistance: {
                objective: aiAssistance.objective,
                agentRunId: aiAssistance.aiDecision.agentRunId,
              },
            }
          : {}),
        timezone: formTimezone.trim() || "Asia/Kolkata",
        ...(formScheduledAt
          ? { scheduledAt: new Date(formScheduledAt).toISOString() }
          : editingId
            ? { scheduledAt: null }
            : {}),
        audience: {
          name: formAudienceName.trim() || "Primary Lead Segment",
          filterJson: buildFilterJson(),
          includeLeads: formIncludeLeads,
          includeCustomers: formIncludeCustomers,
          requireOptIn: true,
        },
        message: {
          variantKey: "default",
          ...(formChannel === "EMAIL" && formSubject.trim() ? { subject: formSubject.trim() } : {}),
          bodyPreview: formBodyPreview.trim(),
          ...(formTemplateRefId ? { templateRefId: formTemplateRefId } : {}),
          language: formLanguage.trim() || "en",
        },
      };

      const url = editingId ? `/api/v1/campaigns/${editingId}` : "/api/v1/campaigns";
      const res = await fetch(url, {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "Failed to save campaign.");
      }

      setEditorOpen(false);
      setActionFeedback(editingId ? "Campaign updated." : "Campaign draft created.");
      await loadData();
      if (selectedCampaign && data.campaign?.id === selectedCampaign.id) {
        setSelectedCampaign(data.campaign);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save campaign.");
    } finally {
      setSaving(false);
    }
  };

  const openDetailModal = async (camp: CampaignRecord) => {
    setSelectedCampaign(camp);
    setOptimization(null);
    setDetailTab("overview");
    setRecipients([]);
    try {
      const qs = isSuperAdmin && companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/v1/campaigns/${camp.id}${qs}`);
      if (res.ok) {
        const data = await res.json();
        setSelectedCampaign(data.campaign);
      }
    } catch {
      // Keep list item snapshot
    }
  };

  const loadRecipients = async (campaignId: string) => {
    setRecipientsLoading(true);
    try {
      const qs = new URLSearchParams({ page: "1", limit: "50" });
      if (isSuperAdmin && companyId) qs.set("companyId", companyId);
      const res = await fetch(`/api/v1/campaigns/${campaignId}/recipients?${qs.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setRecipients(data.items ?? []);
      }
    } finally {
      setRecipientsLoading(false);
    }
  };

  const handleMaterializeRecipients = async (campaignId: string) => {
    setMutating(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/campaigns/${campaignId}/recipients`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin && companyId ? { companyId } : {}),
          limit: 100,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "Failed to materialize recipients.");
      }
      setSelectedCampaign(data.campaign);
      setActionFeedback(
        `Materialized ${data.preview.totalMatched} candidates (${data.preview.eligibleCount} eligible, ${data.preview.suppressedCount} suppressed).`
      );
      await loadData();
      if (detailTab === "recipients") {
        await loadRecipients(campaignId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to materialize recipients.");
    } finally {
      setMutating(false);
    }
  };

  const handleStatusTransition = async (
    campaignId: string,
    status: CampaignStatus,
    notes?: string
  ) => {
    setMutating(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/campaigns/${campaignId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin && companyId ? { companyId } : {}),
          status,
          ...(notes ? { notes } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message ?? `Failed to transition status to ${status}.`);
      }
      setSelectedCampaign(data.campaign);
      setActionFeedback(`Campaign transitioned to ${status}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update campaign status.");
    } finally {
      setMutating(false);
    }
  };

  const handleGenerateOptimization = async (campaignId: string) => {
    setOptimizationLoading(true);
    setError(null);
    try {
      const idempotencyKey = `campaign-optimize-${crypto.randomUUID()}`;
      const res = await fetch(`/api/v1/campaigns/${campaignId}/optimization`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          ...(isSuperAdmin && companyId ? { companyId } : {}),
          idempotencyKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "Failed to generate campaign recommendations.");
      }
      setOptimization(data.data as CampaignOptimizationData);
      setActionFeedback("Campaign optimization recommendations generated and saved to execution history.");
      const qs = isSuperAdmin && companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const detailRes = await fetch(`/api/v1/campaigns/${campaignId}${qs}`);
      if (detailRes.ok) {
        const detail = await detailRes.json();
        setSelectedCampaign(detail.campaign);
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate campaign recommendations.");
    } finally {
      setOptimizationLoading(false);
    }
  };

  const toggleSelection = (list: string[], value: string, setter: (next: string[]) => void) => {
    if (list.includes(value)) {
      setter(list.filter((item) => item !== value));
    } else {
      setter([...list, value]);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="Automation & Channels"
        title="Campaigns"
        description={`${companyName} · Role: ${role} · SIMULATED Mode & Stage 7 Governed Scheduling`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void loadData()} disabled={loading}>
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Refresh
            </Button>
            <Button size="sm" onClick={openCreateModal}>
              <Plus className="mr-1.5 h-4 w-4" />
              New Campaign
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner title="Campaign Operation Error" message={error} />}

      {actionFeedback && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {actionFeedback}
          </span>
          <button
            type="button"
            className="text-xs font-medium text-emerald-700 hover:underline"
            onClick={() => setActionFeedback(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Safety Banner */}
      <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
        <div>
          <span className="font-semibold text-slate-900">SIMULATED Execution & Compliance Guard Active:</span>{" "}
          All campaigns require explicit approval before Stage 7 scheduling or simulated batch execution.
          WhatsApp, Email, and Voice opt-ins, email suppressions, tenant voice opt-outs, and global DND
          are revalidated before every simulated dispatch. No external messages or calls are sent.
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Total Campaigns</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">{summary?.total ?? 0}</p>
          </PanelContent>
        </Panel>
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Pending Approval</p>
            <p className="mt-1 text-2xl font-semibold text-amber-600">
              {summary?.pendingApproval ?? 0}
            </p>
          </PanelContent>
        </Panel>
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Scheduled / Active</p>
            <p className="mt-1 text-2xl font-semibold text-blue-600">
              {(summary?.scheduled ?? 0) + (summary?.running ?? 0)}
            </p>
          </PanelContent>
        </Panel>
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Completed</p>
            <p className="mt-1 text-2xl font-semibold text-emerald-600">
              {summary?.completed ?? 0}
            </p>
          </PanelContent>
        </Panel>
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Eligible Targets</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">
              {summary?.aggregateStats.eligibleRecipients ?? 0}
            </p>
          </PanelContent>
        </Panel>
        <Panel>
          <PanelContent className="pt-4">
            <p className="text-xs font-medium text-slate-500">Simulated Sent</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">
              {summary?.aggregateStats.sentCount ?? 0}
            </p>
          </PanelContent>
        </Panel>
      </div>

      {/* Filters & Directory */}
      <Panel>
        <PanelHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PanelTitle className="flex items-center gap-2 text-base">
            <Megaphone className="h-4 w-4 text-slate-600" />
            Campaign Directory ({total})
          </PanelTitle>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => {
                  setPage(1);
                  setSearch(e.target.value);
                }}
                placeholder="Search campaigns..."
                className="pl-8 sm:w-52"
              />
            </div>
            <Select
              value={channelFilter}
              onChange={(e) => {
                setPage(1);
                setChannelFilter(e.target.value);
              }}
              aria-label="Filter by channel"
              className="w-full shrink-0 whitespace-nowrap sm:w-40"
            >
              <option value="">All Channels</option>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="EMAIL">Email</option>
              <option value="VOICE">Voice</option>
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value);
              }}
              aria-label="Filter by status"
              className="w-full shrink-0 whitespace-nowrap sm:w-44"
            >
              <option value="">All Statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="PENDING_APPROVAL">Pending Approval</option>
              <option value="APPROVED">Approved</option>
              <option value="SCHEDULED">Scheduled</option>
              <option value="RUNNING">Running</option>
              <option value="PAUSED">Paused</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED">Cancelled</option>
            </Select>
          </div>
        </PanelHeader>
        <PanelContent>
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading campaigns...</div>
          ) : campaigns.length === 0 ? (
            <div className="py-12 text-center">
              <Megaphone className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-900">No campaigns found</p>
              <p className="mt-1 text-xs text-slate-500">
                Create a multi-channel campaign to segment leads, preview compliance, and schedule via Stage 7.
              </p>
              <Button className="mt-4" size="sm" onClick={openCreateModal}>
                <Plus className="mr-1.5 h-4 w-4" />
                Create First Campaign
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {campaigns.map((camp) => (
                <div
                  key={camp.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4 transition hover:border-slate-300 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ChannelIcon channel={camp.channel} />
                      <span className="font-semibold text-slate-900">{camp.name}</span>
                      <Badge variant={statusBadgeVariant(camp.status)}>{camp.status}</Badge>
                      <Badge variant="neutral">{camp.channel}</Badge>
                    </div>
                    {camp.description && (
                      <p className="line-clamp-1 text-xs text-slate-600">{camp.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
                      <span className="flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" />
                        {camp.eligibleRecipients} eligible / {camp.suppressedRecipients} suppressed
                      </span>
                      <span className="flex items-center gap-1">
                        <Send className="h-3.5 w-3.5" />
                        {camp.sentCount} simulated sent
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {camp.scheduledAt ? `Scheduled: ${formatDateTime(camp.scheduledAt)}` : `Updated ${formatDateTime(camp.updatedAt)}`}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {["DRAFT", "PAUSED", "FAILED"].includes(camp.status) && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openEditModal(camp)}
                      >
                        <Pencil className="mr-1 h-3.5 w-3.5" />
                        Edit
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void openDetailModal(camp)}
                    >
                      <Eye className="mr-1 h-3.5 w-3.5" />
                      Manage
                    </Button>
                    <Button asChild variant="secondary" size="sm">
                      <Link href={`/console/campaigns/${camp.id}/report`}>
                        <BarChart3 className="mr-1 h-3.5 w-3.5" />
                        Report
                      </Link>
                    </Button>
                  </div>
                </div>
              ))}

              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
                  <span>
                    Page {page} of {totalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </PanelContent>
      </Panel>

      {/* Create / Edit Campaign Dialog */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit Campaign" : "Create New Campaign"}</DialogTitle>
            <DialogDescription>
              Configure channel, reusable template, and tenant-scoped audience segmentation in SIMULATED mode.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveCampaign} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField htmlFor="camp-name" label="Campaign Name" required>
                <Input
                  id="camp-name"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. Q4 Villa Launch Follow-Up"
                  required
                />
              </FormField>
              <FormField htmlFor="camp-channel" label="Channel" required>
                <Select
                  id="camp-channel"
                  value={formChannel}
                  disabled={Boolean(editingId)}
                  onChange={(e) => handleChannelChange(e.target.value as CommunicationChannel)}
                >
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="EMAIL">Email</option>
                  <option value="VOICE">AI Voice</option>
                </Select>
              </FormField>
            </div>

            <FormField htmlFor="camp-description" label="Description">
              <Input
                id="camp-description"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Campaign goal and target segment summary"
              />
            </FormField>

            {!editingId && (
              <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/50 p-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-blue-900">
                    AI-Assisted Draft (Stage 8/9 Signals)
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Generate editable recommendations from the objective and tenant-scoped CRM/ML signals. Nothing is approved or scheduled automatically.
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={aiObjective}
                    onChange={(e) => setAiObjective(e.target.value)}
                    placeholder="e.g. Re-engage qualified buyers looking in Whitefield"
                    aria-label="Campaign business objective"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => void handleGenerateCampaignAssistance()}
                    disabled={aiAssistanceLoading || aiObjective.trim().length < 8}
                  >
                    {aiAssistanceLoading ? "Generating..." : "Generate AI Draft"}
                  </Button>
                </div>
                {aiAssistance && (
                  <div className="space-y-3 rounded-md border border-blue-100 bg-white p-3 text-xs">
                    <div className="flex flex-wrap gap-2">
                      <Badge variant="neutral">{aiAssistance.aiDecision.executionMode}</Badge>
                      <Badge variant="neutral">{aiAssistance.audience.mlSignal}</Badge>
                      <span className="text-slate-600">
                        {aiAssistance.audience.eligibleCount} eligible / {aiAssistance.audience.suppressedCount} suppressed
                        {" · "}historical local send time {String(aiAssistance.timing.recommendedLocalHour).padStart(2, "0")}:00 {aiAssistance.timing.timezone}
                      </span>
                    </div>
                    <p className="text-slate-700">{aiAssistance.aiDecision.explanation}</p>
                    {aiAssistance.aiDecision.promptInjectionDetected && (
                      <p className="font-medium text-amber-800">
                        The assistant flagged potentially unsafe instructions in the objective; review all suggestions carefully.
                      </p>
                    )}
                    <p className="text-slate-500">{aiAssistance.timing.explanation}</p>
                    {aiAssistance.personalizationExamples.length > 0 && (
                      <div className="space-y-2">
                        <p className="font-semibold text-slate-700">Consent-aware personalization examples (editable)</p>
                        {aiAssistance.personalizationExamples.map((example) => (
                          <div key={`${example.fullName}-${example.maskedContact ?? "none"}`} className="rounded border border-slate-200 p-2">
                            <p className="font-medium text-slate-800">
                              {example.fullName} · {example.maskedContact ?? "contact hidden"}
                            </p>
                            {example.subjectPreview && <p className="mt-1 text-slate-600">Subject: {example.subjectPreview}</p>}
                            <p className="mt-1 whitespace-pre-wrap text-slate-600">{example.bodyPreview}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    {aiAssistance.followUp.sendsCommunications === false && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                        <p className="text-slate-600">
                          Suggested follow-up: CRM task after {aiAssistance.followUp.delayHours} hours. Stage 7 draft only; no messages.
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleCreateFollowUpWorkflowDraft()}
                          disabled={followUpLoading}
                        >
                          {followUpLoading ? "Creating..." : "Create Stage 7 Workflow Draft"}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <FormField htmlFor="camp-timezone" label="Timezone">
                <Input
                  id="camp-timezone"
                  value={formTimezone}
                  onChange={(e) => setFormTimezone(e.target.value)}
                  placeholder="Asia/Kolkata"
                />
              </FormField>
              <FormField htmlFor="camp-scheduled" label="Scheduled At (Optional)">
                <Input
                  id="camp-scheduled"
                  type="datetime-local"
                  value={formScheduledAt}
                  onChange={(e) => setFormScheduledAt(e.target.value)}
                />
              </FormField>
            </div>

            {/* Reusable Template & Message */}
            <div className="space-y-3 rounded-lg border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Message & Reusable Template
                </p>
                <span className="text-xs text-slate-500">Language: {formLanguage}</span>
              </div>

              <FormField htmlFor="camp-template" label="Load Existing Template (Optional)">
                <Select
                  id="camp-template"
                  value={formTemplateRefId}
                  onChange={(e) => applyTemplate(e.target.value)}
                >
                  <option value="">-- Custom Message --</option>
                  {formChannel === "WHATSAPP" &&
                    templates?.whatsappTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.status})
                      </option>
                    ))}
                  {formChannel === "EMAIL" &&
                    templates?.emailTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.status})
                      </option>
                    ))}
                  {formChannel === "VOICE" && templates?.voiceAgentConfig && (
                    <option value={templates.voiceAgentConfig.id}>
                      {templates.voiceAgentConfig.agentName} Greeting
                    </option>
                  )}
                </Select>
              </FormField>

              {formChannel === "EMAIL" && (
                <FormField htmlFor="camp-subject" label="Email Subject">
                  <Input
                    id="camp-subject"
                    value={formSubject}
                    onChange={(e) => setFormSubject(e.target.value)}
                    placeholder="Exclusive property recommendations for you"
                  />
                </FormField>
              )}

              <FormField htmlFor="camp-body" label="Message / Script Preview" required>
                <textarea
                  id="camp-body"
                  className="min-h-[84px] w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  value={formBodyPreview}
                  onChange={(e) => setFormBodyPreview(e.target.value)}
                  required
                />
              </FormField>
            </div>

            {/* Audience Segmentation */}
            <div className="space-y-3 rounded-lg border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Audience Segmentation & Compliance
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handlePreviewAudience()}
                  disabled={previewLoading}
                >
                  <Users className="mr-1.5 h-3.5 w-3.5" />
                  {previewLoading ? "Checking..." : "Preview Audience"}
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <FormField htmlFor="camp-aud-name" label="Segment Name">
                  <Input
                    id="camp-aud-name"
                    value={formAudienceName}
                    onChange={(e) => setFormAudienceName(e.target.value)}
                  />
                </FormField>
                <FormField htmlFor="camp-aud-intent" label="Intent">
                  <Select id="camp-aud-intent" value={formIntent} onChange={(e) => setFormIntent(e.target.value)}>
                    <option value="">Any Intent</option>
                    <option value="BUY">BUY</option>
                    <option value="RENT">RENT</option>
                    <option value="INVEST">INVEST</option>
                  </Select>
                </FormField>
                <FormField htmlFor="camp-aud-location" label="Preferred Location">
                  <Input
                    id="camp-aud-location"
                    value={formLocation}
                    onChange={(e) => setFormLocation(e.target.value)}
                    placeholder="e.g. Whitefield"
                  />
                </FormField>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-700">Lead Statuses</p>
                <div className="flex flex-wrap gap-1.5">
                  {LEAD_STATUS_OPTIONS.map((st) => {
                    const active = formLeadStatuses.includes(st);
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => toggleSelection(formLeadStatuses, st, setFormLeadStatuses)}
                        className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? "bg-blue-600 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-700">Lead Sources</p>
                <div className="flex flex-wrap gap-1.5">
                  {LEAD_SOURCE_OPTIONS.map((src) => {
                    const active = formLeadSources.includes(src);
                    return (
                      <button
                        key={src}
                        type="button"
                        onClick={() => toggleSelection(formLeadSources, src, setFormLeadSources)}
                        className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? "bg-slate-800 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {src}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-700">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={formIncludeLeads}
                    onChange={(e) => setFormIncludeLeads(e.target.checked)}
                  />
                  Include Leads
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={formIncludeCustomers}
                    onChange={(e) => setFormIncludeCustomers(e.target.checked)}
                  />
                  Include Customers
                </label>
                <span className="text-xs text-slate-600">
                  Channel opt-in and suppression checks are always enforced.
                </span>
              </div>

              {previewData && (
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3 font-medium text-slate-800">
                    <span>Matched: {previewData.totalMatched}</span>
                    <span className="text-emerald-700">Eligible: {previewData.eligibleCount}</span>
                    <span className="text-amber-700">Suppressed: {previewData.suppressedCount}</span>
                    {previewData.platformVoiceBlocked && (
                      <Badge variant="danger">Platform Voice Disabled</Badge>
                    )}
                  </div>
                  {previewData.items.length > 0 && (
                    <div className="mt-2 max-h-36 space-y-1 overflow-y-auto">
                      {previewData.items.slice(0, 15).map((item, idx) => (
                        <div
                          key={`${item.leadId ?? item.customerId ?? idx}`}
                          className="flex items-center justify-between rounded bg-white px-2 py-1"
                        >
                          <span className="truncate font-medium text-slate-800">
                            {item.fullName}{" "}
                            <span className="font-normal text-slate-500">
                              ({item.maskedContact ?? "no contact"})
                            </span>
                          </span>
                          {item.eligible ? (
                            <Badge variant="success">ELIGIBLE</Badge>
                          ) : (
                            <Badge variant="warning">{item.suppressionReason}</Badge>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : editingId ? "Save Changes" : "Create Draft"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Campaign Detail & Lifecycle Dialog */}
      <Dialog
        open={Boolean(selectedCampaign)}
        onOpenChange={(open) => {
          if (!open) setSelectedCampaign(null);
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          {selectedCampaign && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <ChannelIcon channel={selectedCampaign.channel} />
                  <span>{selectedCampaign.name}</span>
                  <Badge variant={statusBadgeVariant(selectedCampaign.status)}>
                    {selectedCampaign.status}
                  </Badge>
                </DialogTitle>
                <DialogDescription>
                  Channel: {selectedCampaign.channel} · Timezone: {selectedCampaign.timezone} · Mode:
                  SIMULATED
                </DialogDescription>
              </DialogHeader>

              {/* Tabs */}
              <div className="flex gap-2 border-b border-slate-200 pb-2">
                <Button
                  size="sm"
                  variant={detailTab === "overview" ? "primary" : "secondary"}
                  onClick={() => setDetailTab("overview")}
                >
                  Overview & Actions
                </Button>
                <Button
                  size="sm"
                  variant={detailTab === "recipients" ? "primary" : "secondary"}
                  onClick={() => {
                    setDetailTab("recipients");
                    void loadRecipients(selectedCampaign.id);
                  }}
                >
                  Recipients ({selectedCampaign.totalRecipients})
                </Button>
                <Button
                  size="sm"
                  variant={detailTab === "history" ? "primary" : "secondary"}
                  onClick={() => setDetailTab("history")}
                >
                  Approvals & History
                </Button>
              </div>

              {detailTab === "overview" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-md border border-slate-200 p-3">
                      <p className="text-xs text-slate-500">Total Materialized</p>
                      <p className="text-lg font-semibold text-slate-900">
                        {selectedCampaign.totalRecipients}
                      </p>
                    </div>
                    <div className="rounded-md border border-slate-200 p-3">
                      <p className="text-xs text-slate-500">Eligible</p>
                      <p className="text-lg font-semibold text-emerald-700">
                        {selectedCampaign.eligibleRecipients}
                      </p>
                    </div>
                    <div className="rounded-md border border-slate-200 p-3">
                      <p className="text-xs text-slate-500">Suppressed</p>
                      <p className="text-lg font-semibold text-amber-700">
                        {selectedCampaign.suppressedRecipients}
                      </p>
                    </div>
                    <div className="rounded-md border border-slate-200 p-3">
                      <p className="text-xs text-slate-500">Simulated Sent</p>
                      <p className="text-lg font-semibold text-blue-700">
                        {selectedCampaign.sentCount}
                      </p>
                    </div>
                  </div>

                  {selectedCampaign.messages?.[0] && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
                      <p className="font-semibold text-slate-700">Message Content Preview</p>
                      {selectedCampaign.messages[0].subject && (
                        <p className="mt-1 font-medium text-slate-900">
                          Subject: {selectedCampaign.messages[0].subject}
                        </p>
                      )}
                      <p className="mt-1 whitespace-pre-wrap text-slate-700">
                        {selectedCampaign.messages[0].bodyPreview}
                      </p>
                    </div>
                  )}

                  <div className="space-y-2 rounded-md border border-slate-200 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-800">AI Optimization Recommendations</p>
                        <p className="text-xs text-slate-500">
                          Uses tenant-scoped campaign metrics. SIMULATED counts are not real delivery or engagement.
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={optimizationLoading}
                        onClick={() => void handleGenerateOptimization(selectedCampaign.id)}
                      >
                        {optimizationLoading ? "Analyzing..." : "Generate Recommendations"}
                      </Button>
                    </div>
                    {optimization && (
                      <div className="space-y-2 text-xs">
                        <Badge variant="neutral">{optimization.aiDecision.executionMode}</Badge>
                        <p className="text-slate-700">{optimization.aiDecision.explanation}</p>
                        {optimization.recommendations.length ? (
                          <ul className="list-disc space-y-1 pl-5 text-slate-700">
                            {optimization.recommendations.map((recommendation) => (
                              <li key={`${recommendation.priority}-${recommendation.title}`}>
                                <span className="font-medium">{recommendation.priority}: {recommendation.title}.</span>{" "}
                                {recommendation.explanation}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-slate-600">No additional optimization actions are indicated by the available metrics.</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Lifecycle & Stage 7 Actions */}
                  <div className="flex flex-wrap gap-2 pt-2">
                    {!["COMPLETED", "CANCELLED"].includes(selectedCampaign.status) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={mutating}
                        onClick={() => void handleMaterializeRecipients(selectedCampaign.id)}
                      >
                        <Users className="mr-1.5 h-3.5 w-3.5" />
                        Materialize Recipients
                      </Button>
                    )}

                    {selectedCampaign.status === "DRAFT" && (
                      <Button
                        size="sm"
                        disabled={mutating}
                        onClick={() =>
                          void handleStatusTransition(selectedCampaign.id, "PENDING_APPROVAL")
                        }
                      >
                        <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                        Submit for Approval
                      </Button>
                    )}

                    {selectedCampaign.status === "PENDING_APPROVAL" && (
                      <p className="text-sm text-slate-600">
                        Approval is pending in the Stage 7 workflow approval queue.
                      </p>
                    )}

                    {["APPROVED", "SCHEDULED", "RUNNING"].includes(selectedCampaign.status) && (
                      <p className="text-sm text-slate-600">
                        Scheduling and simulated execution are controlled by the Stage 7 workflow.
                      </p>
                    )}

                    {["SCHEDULED", "RUNNING"].includes(selectedCampaign.status) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={mutating}
                        onClick={() => void handleStatusTransition(selectedCampaign.id, "PAUSED")}
                      >
                        <Pause className="mr-1.5 h-3.5 w-3.5" />
                        Pause
                      </Button>
                    )}

                    {selectedCampaign.status === "PAUSED" && (
                      <Button
                        size="sm"
                        disabled={mutating}
                        onClick={() => void handleStatusTransition(selectedCampaign.id, "RUNNING")}
                      >
                        <Play className="mr-1.5 h-3.5 w-3.5" />
                        Resume
                      </Button>
                    )}


                    {!["COMPLETED", "CANCELLED"].includes(selectedCampaign.status) && (
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={mutating}
                        onClick={() =>
                          void handleStatusTransition(selectedCampaign.id, "CANCELLED")
                        }
                      >
                        <XCircle className="mr-1.5 h-3.5 w-3.5" />
                        Cancel Campaign
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {detailTab === "recipients" && (
                <div className="space-y-3">
                  {recipientsLoading ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      Loading materialized recipients...
                    </p>
                  ) : recipients.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500">
                      No recipients materialized yet. Click &quot;Materialize Recipients&quot; in Overview to evaluate compliance and snapshot recipients.
                    </div>
                  ) : (
                    <div className="max-h-72 space-y-1.5 overflow-y-auto">
                      {recipients.map((rec) => (
                        <div
                          key={rec.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 px-3 py-2 text-xs"
                        >
                          <div>
                            <span className="font-medium text-slate-900">{rec.fullName}</span>{" "}
                            <span className="text-slate-500">
                              ({rec.maskedContact ?? "no contact"})
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {rec.suppressionReason && (
                              <span className="text-amber-700">{rec.suppressionReason}</span>
                            )}
                            <Badge
                              variant={
                                rec.status === "SENT" || rec.status === "ELIGIBLE"
                                  ? "success"
                                  : rec.status === "SUPPRESSED"
                                    ? "warning"
                                    : "neutral"
                              }
                            >
                              {rec.status}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {detailTab === "history" && (
                <div className="space-y-4 text-xs">
                  <div>
                    <p className="mb-1.5 font-semibold text-slate-700">Approval Records</p>
                    {selectedCampaign.approvals?.length ? (
                      <div className="space-y-1.5">
                        {selectedCampaign.approvals.map((app) => (
                          <div
                            key={app.id}
                            className="flex items-center justify-between rounded border border-slate-200 px-3 py-2"
                          >
                            <div>
                              <Badge variant={app.status === "APPROVED" ? "success" : "warning"}>
                                {app.status}
                              </Badge>{" "}
                              <span className="text-slate-600">{app.decisionNotes ?? "Pending decision"}</span>
                            </div>
                            <span className="text-slate-400">{formatDateTime(app.createdAt)}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-slate-500">No approval records yet.</p>
                    )}
                  </div>

                  <div>
                    <p className="mb-1.5 font-semibold text-slate-700">Execution History</p>
                    {selectedCampaign.executionHistory?.length ? (
                      <div className="max-h-56 space-y-1.5 overflow-y-auto">
                        {selectedCampaign.executionHistory.map((hist) => (
                          <div
                            key={hist.id}
                            className="flex items-start justify-between gap-2 rounded border border-slate-200 px-3 py-2"
                          >
                            <div>
                              <span className="font-medium text-slate-900">{hist.eventType}</span>
                              <span className="ml-2 text-slate-500">
                                {hist.fromStatus ? `${hist.fromStatus} → ${hist.toStatus}` : hist.toStatus}
                              </span>
                              {hist.notes && <p className="mt-0.5 text-slate-600">{hist.notes}</p>}
                            </div>
                            <span className="shrink-0 text-slate-400">
                              {formatDateTime(hist.createdAt)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-slate-500">No execution events yet.</p>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
