"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Cpu,
  Database,
  FlaskConical,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { StatTile } from "@/components/patterns/stat-tile";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { cn } from "@/lib/utils";
import { AgentDirectoryTab } from "./agent-directory-tab";
import { KnowledgeBaseTab } from "./knowledge-base-tab";
import { ExecutionHistoryTab } from "./execution-history-tab";
import { ApprovalQueueTab } from "./approval-queue-tab";
import { LeadIntelligenceTab, ManagerAssistantTab } from "./intelligence-and-assistant-tabs";
import type {
  AgentDirectoryItem,
  AgentOverviewMetrics,
  AgentRunListItem,
  AiApprovalQueueItem,
  AiCapabilitiesData,
  KnowledgeDocItem,
  LeadScoreRecord,
  LeadSelectorOption,
} from "./ai-agents-types";

type AiWorkspaceTab =
  | "directory"
  | "knowledge"
  | "runs"
  | "approvals"
  | "intelligence"
  | "assistant";

interface AiAgentsWorkspaceProps {
  companyId: string;
  isSuperAdmin: boolean;
  userRole: string;
  canManageAgents: boolean;
  canQueryInsights: boolean;
  canManageWorkflowApprovals: boolean;
  tenantOptions: Array<{ id: string; name: string; slug: string }>;
  initialAgents: AgentDirectoryItem[];
  toolAllowlist: string[];
  initialMetrics: AgentOverviewMetrics;
  capabilities: AiCapabilitiesData;
  initialDocs: KnowledgeDocItem[];
  initialRuns: AgentRunListItem[];
  initialRunsTotal: number;
  initialApprovals: AiApprovalQueueItem[];
  initialScores: LeadScoreRecord[];
  leadOptions: LeadSelectorOption[];
}

export function AiAgentsWorkspace({
  companyId,
  isSuperAdmin,
  userRole,
  canManageAgents,
  canQueryInsights,
  canManageWorkflowApprovals,
  tenantOptions,
  initialAgents,
  toolAllowlist,
  initialMetrics,
  capabilities,
  initialDocs,
  initialRuns,
  initialRunsTotal,
  initialApprovals,
  initialScores,
  leadOptions,
}: AiAgentsWorkspaceProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<AiWorkspaceTab>("directory");
  const [agents, setAgents] = React.useState<AgentDirectoryItem[]>(initialAgents);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);

  const [simOpen, setSimOpen] = React.useState(false);
  const [simBusy, setSimBusy] = React.useState(false);
  const [simForm, setSimForm] = React.useState({
    leadId: leadOptions[0]?.id ?? "",
    channel: "WHATSAPP" as "WHATSAPP" | "EMAIL" | "VOICE",
    activeLanguage: "en" as "en" | "ta",
    messageText: "Looking for 3 BHK apartment in Adyar budget 1.5 crore",
  });
  const [simResult, setSimResult] = React.useState<Record<string, unknown> | null>(null);

  React.useEffect(() => {
    setAgents(initialAgents);
  }, [initialAgents]);

  async function runSimulation(e: React.FormEvent) {
    e.preventDefault();
    if (!simForm.leadId) return;
    setSimBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/v1/ai-agents/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          agentType: "CUSTOMER_CONVERSATION",
          leadId: simForm.leadId,
          channel: simForm.channel,
          activeLanguage: simForm.activeLanguage,
          messageText: simForm.messageText,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setErrorMsg(payload?.error?.message ?? "Simulation failed.");
        return;
      }
      setSimResult(payload.data);
    } catch {
      setErrorMsg("Network error running dry-run agent simulation.");
    } finally {
      setSimBusy(false);
    }
  }

  const tabs: Array<{ id: AiWorkspaceTab; label: string; count?: number }> = [
    { id: "directory", label: "Agent Directory", count: agents.length },
    { id: "knowledge", label: "Knowledge Base", count: initialMetrics.indexedKnowledgeDocs },
    { id: "runs", label: "Execution History", count: initialRunsTotal },
    { id: "approvals", label: "Approval Queue", count: initialApprovals.length },
    { id: "intelligence", label: "Lead Intelligence", count: initialScores.length },
    { id: "assistant", label: "Manager Assistant" },
  ];

  return (
    <div className="min-w-0 max-w-full space-y-6">
      <PageHeader
        breadcrumb="Automation & Channels"
        title="AI Agents Console"
        description={`Role: ${userRole} · Multi-agent orchestration, tenant-isolated FTS RAG knowledge base, deterministic scoring, and approval controls.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Select tenant company"
                className="w-48"
                value={companyId}
                onChange={(e) => router.push(`/console/ai-agents?companyId=${e.target.value}`)}
              >
                {tenantOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={leadOptions.length === 0}
              onClick={() => {
                setSimResult(null);
                setSimOpen(true);
              }}
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              Dry-Run Simulator
            </Button>
          </div>
        }
      />

      {errorMsg && (
        <div className="space-y-1">
          <ErrorBanner title="Action Error" message={errorMsg} />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-xs font-medium text-red-700 underline"
            >
              Dismiss error
            </button>
          </div>
        </div>
      )}
      {successMsg && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900"
        >
          <span>{successMsg}</span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Runtime & Capabilities Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span className="font-medium text-slate-700">AI Service:</span>
            <Badge variant={capabilities.serviceReachable ? "success" : "warning"}>
              {capabilities.serviceReachable ? "FASTAPI ONLINE" : "FALLBACK MODE"}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-700">Local Ollama:</span>
            <Badge variant={capabilities.ollama.reachable ? "success" : "neutral"}>
              {capabilities.ollama.reachable
                ? `ONLINE (${capabilities.ollama.models.length} models)`
                : "OFFLINE (DETERMINISTIC FALLBACK)"}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-700">RAG Retrieval:</span>
            <Badge variant="info">POSTGRESQL FTS (STAGE 8)</Badge>
          </div>
        </div>
        <span className="text-[11px] text-slate-500">
          {capabilities.embeddings.reason}
        </span>
      </div>

      {/* KPI Metrics Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label="Agent Runs (30d)"
          value={String(initialMetrics.totalRuns30d)}
          icon={Bot}
        />
        <StatTile
          label="Waiting Approval"
          value={String(initialMetrics.waitingApprovalCount)}
          icon={ShieldCheck}
        />
        <StatTile
          label="Human Escalations"
          value={String(initialMetrics.escalatedRuns30d)}
          icon={ShieldAlert}
        />
        <StatTile
          label="Failed Runs (30d)"
          value={String(initialMetrics.failedRuns30d)}
          icon={AlertTriangle}
        />
        <StatTile
          label="Indexed KB Docs"
          value={String(initialMetrics.indexedKnowledgeDocs)}
          icon={Database}
        />
        <StatTile
          label="Lead Scores"
          value={String(initialMetrics.leadScoresRecorded)}
          icon={BarChart3}
        />
      </div>

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label="AI Agents sections"
        className="flex min-w-0 flex-wrap gap-1 border-b border-slate-200 pb-px"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700",
                active
                  ? "border-blue-700 text-blue-700"
                  : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
              )}
            >
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700">
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeTab === "directory" && (
        <AgentDirectoryTab
          agents={agents}
          toolAllowlist={toolAllowlist}
          canManageAgents={canManageAgents}
          companyId={companyId}
          isSuperAdmin={isSuperAdmin}
          availableModels={capabilities.ollama.models}
          onUpdated={(updated) =>
            setAgents((prev) => prev.map((a) => (a.agentType === updated.agentType ? updated : a)))
          }
          onError={setErrorMsg}
          onSuccess={setSuccessMsg}
        />
      )}

      {activeTab === "knowledge" && (
        <KnowledgeBaseTab
          initialDocs={initialDocs}
          canManageAgents={canManageAgents}
          companyId={companyId}
          isSuperAdmin={isSuperAdmin}
          onError={setErrorMsg}
          onSuccess={setSuccessMsg}
        />
      )}

      {activeTab === "runs" && (
        <ExecutionHistoryTab
          initialRuns={initialRuns}
          initialTotal={initialRunsTotal}
          companyId={companyId}
          isSuperAdmin={isSuperAdmin}
          onError={setErrorMsg}
        />
      )}

      {activeTab === "approvals" && (
        <ApprovalQueueTab
          initialApprovals={initialApprovals}
          canManageWorkflowApprovals={canManageWorkflowApprovals}
          companyId={companyId}
          isSuperAdmin={isSuperAdmin}
          onError={setErrorMsg}
          onSuccess={setSuccessMsg}
        />
      )}

      {activeTab === "intelligence" && (
        <LeadIntelligenceTab
          initialScores={initialScores}
          leadOptions={leadOptions}
          companyId={companyId}
          isSuperAdmin={isSuperAdmin}
          onError={setErrorMsg}
          onSuccess={setSuccessMsg}
        />
      )}

      {activeTab === "assistant" && (
        <ManagerAssistantTab
          canQueryInsights={canQueryInsights}
          companyId={companyId}
          isSuperAdmin={isSuperAdmin}
          onError={setErrorMsg}
        />
      )}

      {/* Isolated Dry-Run Agent Simulator */}
      <Dialog open={simOpen} onOpenChange={setSimOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Dry-Run Agent Simulator</DialogTitle>
            <DialogDescription>
              Simulates Customer Conversation Supervisor routing, EN/TA extraction, FTS RAG retrieval, and grounded AVAILABLE property matches without mutating CRM records or sending messages.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={runSimulation} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <FormField label="Target Lead" htmlFor="sim-lead">
                <Select
                  id="sim-lead"
                  value={simForm.leadId}
                  onChange={(e) => setSimForm((f) => ({ ...f, leadId: e.target.value }))}
                >
                  {leadOptions.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.fullName}
                    </option>
                  ))}
                </Select>
              </FormField>

              <FormField label="Channel" htmlFor="sim-channel">
                <Select
                  id="sim-channel"
                  value={simForm.channel}
                  onChange={(e) =>
                    setSimForm((f) => ({
                      ...f,
                      channel: e.target.value as "WHATSAPP" | "EMAIL" | "VOICE",
                    }))
                  }
                >
                  <option value="WHATSAPP">WHATSAPP</option>
                  <option value="EMAIL">EMAIL</option>
                  <option value="VOICE">VOICE</option>
                </Select>
              </FormField>

              <FormField label="Language" htmlFor="sim-lang">
                <Select
                  id="sim-lang"
                  value={simForm.activeLanguage}
                  onChange={(e) =>
                    setSimForm((f) => ({ ...f, activeLanguage: e.target.value as "en" | "ta" }))
                  }
                >
                  <option value="en">English (en)</option>
                  <option value="ta">Tamil (ta)</option>
                </Select>
              </FormField>
            </div>

            <FormField label="Simulated Customer Message" htmlFor="sim-message">
              <textarea
                id="sim-message"
                rows={3}
                required
                maxLength={4000}
                value={simForm.messageText}
                onChange={(e) => setSimForm((f) => ({ ...f, messageText: e.target.value }))}
                className="w-full rounded border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-1 focus:ring-blue-700"
              />
            </FormField>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setSimOpen(false)}>
                Close
              </Button>
              <Button type="submit" loading={simBusy} disabled={!simForm.leadId}>
                Run Isolated Simulation
              </Button>
            </DialogFooter>
          </form>

          {simResult && (
            <div className="mt-4 space-y-2 border-t border-slate-200 pt-3 text-xs">
              <div className="flex flex-wrap gap-2">
                <Badge variant="success">SIMULATION ONLY</Badge>
                <Badge variant="neutral">CRM MUTATED: FALSE</Badge>
                <Badge variant="neutral">EXTERNAL SEND: FALSE</Badge>
              </div>
              <pre className="max-h-64 overflow-auto rounded border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
                {JSON.stringify(simResult, null, 2)}
              </pre>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
