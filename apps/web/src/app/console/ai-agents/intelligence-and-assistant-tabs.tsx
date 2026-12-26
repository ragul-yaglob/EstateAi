"use client";

import * as React from "react";
import Link from "next/link";
import { BarChart3, MessageSquareCode, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Panel, PanelContent, PanelDescription, PanelHeader, PanelTitle } from "@/components/ui/card";
import {
  DataTableContainer,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/patterns/empty-state";
import { formatTimestamp } from "@/lib/utils";
import type { LeadScoreRecord, LeadSelectorOption } from "./ai-agents-types";

interface LeadIntelligenceTabProps {
  initialScores: LeadScoreRecord[];
  leadOptions: LeadSelectorOption[];
  companyId: string;
  isSuperAdmin: boolean;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

interface SalesBriefOutput {
  summary: string;
  qualification_gaps: string[];
  objections_detected: string[];
  recommended_properties: Array<{
    property_id: string;
    title: string;
    location: string;
    property_type: string;
    bhk: number | null;
    price: number | null;
    match_score: number;
    match_reasons: string[];
  }>;
  next_best_actions: string[];
  citations: string[];
}

function tempVariant(temp: string) {
  if (temp === "HOT") return "danger" as const;
  if (temp === "WARM") return "warning" as const;
  return "info" as const;
}

export function LeadIntelligenceTab({
  initialScores,
  leadOptions,
  companyId,
  isSuperAdmin,
  onError,
  onSuccess,
}: LeadIntelligenceTabProps) {
  const [scores, setScores] = React.useState<LeadScoreRecord[]>(initialScores);
  const [selectedLeadId, setSelectedLeadId] = React.useState(leadOptions[0]?.id ?? "");
  const [tempFilter, setTempFilter] = React.useState("");
  const [scoringBusy, setScoringBusy] = React.useState(false);
  const [briefBusy, setBriefBusy] = React.useState(false);
  const [activeBrief, setActiveBrief] = React.useState<{
    leadName: string;
    data: SalesBriefOutput;
  } | null>(null);

  React.useEffect(() => {
    setScores(initialScores);
  }, [initialScores]);

  async function refreshScores(nextTemp = tempFilter) {
    try {
      const qs = new URLSearchParams();
      if (isSuperAdmin) qs.set("companyId", companyId);
      if (nextTemp) qs.set("temperature", nextTemp);
      const res = await fetch(`/api/v1/ai-agents/scores?${qs.toString()}`);
      const payload = await res.json();
      if (res.ok && payload.ok) {
        setScores(payload.data.scores ?? []);
      }
    } catch {
      onError("Failed to refresh lead scores.");
    }
  }

  async function handleComputeScore() {
    if (!selectedLeadId) return;
    setScoringBusy(true);
    try {
      const res = await fetch(`/api/v1/ai-agents/leads/${selectedLeadId}/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSuperAdmin ? { companyId } : {}),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Failed to compute lead score.");
        return;
      }
      onSuccess(
        `Scored lead at ${payload.data.score.total_score}/100 (${payload.data.score.temperature}) using DETERMINISTIC_V1.`
      );
      await refreshScores();
    } catch {
      onError("Network error while scoring lead.");
    } finally {
      setScoringBusy(false);
    }
  }

  async function handleLoadBrief(leadId = selectedLeadId) {
    if (!leadId) return;
    setBriefBusy(true);
    try {
      const res = await fetch(`/api/v1/ai-agents/leads/${leadId}/brief`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSuperAdmin ? { companyId } : {}),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Failed to generate intelligence brief.");
        return;
      }
      const matchLead = leadOptions.find((l) => l.id === leadId);
      setActiveBrief({
        leadName: matchLead?.fullName ?? "Selected Lead",
        data: payload.data.brief,
      });
    } catch {
      onError("Network error generating Sales Intelligence brief.");
    } finally {
      setBriefBusy(false);
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-col gap-3 rounded-md border border-slate-200 bg-white p-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px]">
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Select Authorized Lead
            </label>
            <Select
              value={selectedLeadId}
              onChange={(e) => setSelectedLeadId(e.target.value)}
            >
              {leadOptions.length === 0 ? (
                <option value="">No authorized active leads</option>
              ) : (
                leadOptions.map((lead) => (
                  <option key={lead.id} value={lead.id}>
                    {lead.fullName} ({lead.status})
                  </option>
                ))
              )}
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!selectedLeadId}
              loading={scoringBusy}
              onClick={handleComputeScore}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Calculate DETERMINISTIC_V1 Score
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!selectedLeadId}
              loading={briefBusy}
              onClick={() => handleLoadBrief(selectedLeadId)}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Generate Intelligence Brief
            </Button>
          </div>
        </div>

        <div className="min-w-[160px]">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Temperature Filter
          </label>
          <Select
            value={tempFilter}
            onChange={(e) => {
              setTempFilter(e.target.value);
              void refreshScores(e.target.value);
            }}
          >
            <option value="">All Temperatures</option>
            <option value="HOT">HOT (&gt;= 70)</option>
            <option value="WARM">WARM (40–69)</option>
            <option value="COLD">COLD (&lt; 40)</option>
          </Select>
        </div>
      </div>

      {activeBrief && (
        <Panel>
          <PanelHeader>
            <PanelTitle>Sales Intelligence Brief — {activeBrief.leadName}</PanelTitle>
            <PanelDescription>
              Grounded strictly on authorized CRM history and AVAILABLE tenant properties.
            </PanelDescription>
          </PanelHeader>
          <PanelContent className="space-y-4 text-xs">
            <p className="rounded border border-slate-200 bg-slate-50 p-3 text-slate-800">
              {activeBrief.data.summary}
            </p>
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <h4 className="font-semibold uppercase tracking-wider text-slate-500">
                  Qualification Gaps
                </h4>
                {activeBrief.data.qualification_gaps.length === 0 ? (
                  <p className="mt-1 text-emerald-700">All core criteria captured.</p>
                ) : (
                  <ul className="mt-1 list-disc pl-4 text-slate-700">
                    {activeBrief.data.qualification_gaps.map((g, i) => (
                      <li key={i}>{g}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h4 className="font-semibold uppercase tracking-wider text-slate-500">
                  Objections Detected
                </h4>
                {activeBrief.data.objections_detected.length === 0 ? (
                  <p className="mt-1 text-slate-500">No explicit objections detected.</p>
                ) : (
                  <ul className="mt-1 list-disc pl-4 text-amber-800">
                    {activeBrief.data.objections_detected.map((o, i) => (
                      <li key={i}>{o}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h4 className="font-semibold uppercase tracking-wider text-slate-500">
                  Recommended Next Actions
                </h4>
                <ul className="mt-1 list-disc pl-4 text-slate-700">
                  {activeBrief.data.next_best_actions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
            </div>
          </PanelContent>
        </Panel>
      )}

      <DataTableContainer>
        {scores.length === 0 ? (
          <EmptyState
            icon={BarChart3}
            title="No lead scores computed yet"
            description="Select an authorized lead above to calculate explainable DETERMINISTIC_V1 fit, intent, and engagement scores."
          />
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Lead</TableHeaderCell>
                <TableHeaderCell>Engine</TableHeaderCell>
                <TableHeaderCell>Total / Temp</TableHeaderCell>
                <TableHeaderCell>Fit / Intent / Engagement</TableHeaderCell>
                <TableHeaderCell>Scoring Explanations</TableHeaderCell>
                <TableHeaderCell>Scored At</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {scores.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <Link
                      href={`/console/crm/leads/${s.leadId}${isSuperAdmin ? `?companyId=${companyId}` : ""}`}
                      className="font-medium text-blue-700 hover:underline"
                    >
                      {s.lead.fullName}
                    </Link>
                    <div className="text-[11px] text-slate-500">
                      {s.lead.status}
                      {s.lead.preferredLocation ? ` · ${s.lead.preferredLocation}` : ""}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Badge variant="neutral">{s.scoringEngine}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {s.totalScore}/100
                      </span>
                      <Badge variant={tempVariant(s.temperature)}>{s.temperature}</Badge>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-[11px] text-slate-700 tabular-nums">
                    Fit {s.fitScore} · Intent {s.intentScore} · Eng {s.engagementScore}
                  </TableCell>
                  <TableCell className="max-w-sm text-xs text-slate-600">
                    {(s.factorsJson?.explanations ?? []).slice(0, 2).map((ex, idx) => (
                      <div key={idx}>{ex}</div>
                    ))}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-slate-500">
                    {formatTimestamp(s.scoredAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DataTableContainer>
    </div>
  );
}

interface ManagerAssistantTabProps {
  canQueryInsights: boolean;
  companyId: string;
  isSuperAdmin: boolean;
  onError: (msg: string) => void;
}

interface AssistantTranscriptEntry {
  id: string;
  question: string;
  answer: string;
  executionMode: string;
  metrics: Record<string, number>;
  citedKeys: string[];
  recommendedActions: string[];
  citations: Array<{ documentId: string; title: string; sourceType: string }>;
}

export function ManagerAssistantTab({
  canQueryInsights,
  companyId,
  isSuperAdmin,
  onError,
}: ManagerAssistantTabProps) {
  const [question, setQuestion] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [history, setHistory] = React.useState<AssistantTranscriptEntry[]>([]);
  const pendingRequest = React.useRef<{ question: string; key: string } | null>(null);

  async function submitQuestion(e: React.FormEvent, presetQuestion?: string) {
    e.preventDefault();
    const q = (presetQuestion ?? question).trim();
    if (!q || !canQueryInsights) return;
    if (pendingRequest.current?.question !== q) {
      pendingRequest.current = { question: q, key: `manager:${crypto.randomUUID()}` };
    }
    const idempotencyKey = pendingRequest.current.key;

    setBusy(true);
    try {
      const res = await fetch("/api/v1/ai-agents/assistant/query", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          question: q,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        pendingRequest.current = null;
        onError(payload?.error?.message ?? "Manager Assistant query failed.");
        return;
      }

      const d = payload.data;
      const assistant = d.assistant ?? d.run?.outputJson ?? {};
      setHistory((prev) => [
        {
          id: d.runId ?? String(Date.now()),
          question: q,
          answer: assistant.answer ?? "No insight summary returned.",
          executionMode: assistant.execution_mode ?? "DETERMINISTIC_FALLBACK",
          metrics: d.authorizedMetrics ?? {},
          citedKeys: assistant.cited_metric_keys ?? [],
          recommendedActions: assistant.recommended_management_actions ?? [],
          citations: d.knowledgeCitations ?? [],
        },
        ...prev,
      ]);
      pendingRequest.current = null;
      if (!presetQuestion) setQuestion("");
    } catch {
      onError("Network error contacting Manager Assistant.");
    } finally {
      setBusy(false);
    }
  }

  if (!canQueryInsights) {
    return (
      <div className="rounded-md border border-slate-200 bg-white p-6 text-xs text-slate-600">
        <p className="font-semibold text-slate-900">Manager Assistant Restricted</p>
        <p className="mt-1">
          Company-wide KPI insights and management Q&A require{" "}
          <span className="font-mono font-semibold">ai_agents:insights</span> permission
          (Sales Manager, Company Admin, Company Owner, or Super Admin).
        </p>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      <Panel>
        <PanelHeader>
          <PanelTitle>Manager Business Assistant</PanelTitle>
          <PanelDescription>
            Answers operational questions strictly from authorized company aggregates and indexed knowledge chunks. Never fabricates metrics.
          </PanelDescription>
        </PanelHeader>
        <PanelContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {[
              "Summarize our current qualified pipeline and pending approvals.",
              "What follow-ups are overdue and how many active workflows are running?",
              "Review available inventory vs conversion funnel status.",
            ].map((prompt) => (
              <Button
                key={prompt}
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={(e) => submitQuestion(e, prompt)}
              >
                {prompt}
              </Button>
            ))}
          </div>

          <form onSubmit={(e) => submitQuestion(e)} className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={question}
              minLength={2}
              maxLength={2000}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask a company-scoped operations, pipeline, or knowledge policy question..."
            />
            <Button type="submit" loading={busy} disabled={question.trim().length < 2}>
              <MessageSquareCode className="h-3.5 w-3.5" aria-hidden="true" />
              Ask Assistant
            </Button>
          </form>
        </PanelContent>
      </Panel>

      {history.length === 0 ? (
        <EmptyState
          icon={MessageSquareCode}
          title="Ask a management question"
          description="Use quick prompts or ask about pipeline counts, overdue follow-ups, pending approvals, or company policies."
        />
      ) : (
        <div className="space-y-3">
          {history.map((entry) => (
            <Panel key={entry.id}>
              <PanelContent className="space-y-3 pt-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900">Q: {entry.question}</div>
                  <Badge variant={entry.executionMode === "OLLAMA" ? "info" : "neutral"}>
                    {entry.executionMode}
                  </Badge>
                </div>
                <p className="rounded border border-slate-200 bg-slate-50 p-3 text-slate-800">
                  {entry.answer}
                </p>

                {Object.keys(entry.metrics).length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(entry.metrics).map(([k, v]) => (
                      <span
                        key={k}
                        className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-700"
                      >
                        {k}: <strong className="text-slate-900">{v}</strong>
                      </span>
                    ))}
                  </div>
                )}

                {entry.recommendedActions.length > 0 && (
                  <div>
                    <div className="font-semibold uppercase tracking-wider text-slate-500">
                      Recommended Actions
                    </div>
                    <ul className="mt-1 list-disc pl-4 text-slate-700">
                      {entry.recommendedActions.map((act, i) => (
                        <li key={i}>{act}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {entry.citations.length > 0 && (
                  <div className="text-[11px] text-slate-500">
                    Knowledge Citations:{" "}
                    {entry.citations.map((c) => `${c.title} (${c.sourceType})`).join(", ")}
                  </div>
                )}
              </PanelContent>
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}
