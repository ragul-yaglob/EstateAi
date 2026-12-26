"use client";

import * as React from "react";
import {
  Bot,
  Building2,
  FlaskConical,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { formatTimestamp } from "@/lib/utils";

interface LeadCopilotDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leadId: string;
  leadName: string;
  leadStatus: string;
  preferredLocation: string | null;
  preferredBhk: number | null;
  companyId: string;
  isSuperAdmin: boolean;
  onLeadUpdated: () => Promise<void>;
}

interface ScoreSnapshot {
  totalScore: number;
  fitScore: number;
  intentScore: number;
  engagementScore: number;
  temperature: "HOT" | "WARM" | "COLD";
  scoringEngine: string;
  explanations: string[];
  scoredAt?: string;
}

interface BriefSnapshot {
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

export function LeadCopilotDrawer({
  open,
  onOpenChange,
  leadId,
  leadName,
  leadStatus,
  preferredLocation,
  preferredBhk,
  companyId,
  isSuperAdmin,
  onLeadUpdated,
}: LeadCopilotDrawerProps) {
  const [score, setScore] = React.useState<ScoreSnapshot | null>(null);
  const [brief, setBrief] = React.useState<BriefSnapshot | null>(null);
  const [loadingScore, setLoadingScore] = React.useState(false);
  const [loadingBrief, setLoadingBrief] = React.useState(false);
  const [assistBusy, setAssistBusy] = React.useState(false);
  const [confirmEraseOpen, setConfirmEraseOpen] = React.useState(false);
  const [erasing, setErasing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [channel, setChannel] = React.useState<"WHATSAPP" | "EMAIL" | "VOICE">("WHATSAPP");
  const [language, setLanguage] = React.useState<"en" | "ta">("en");
  const [prompt, setPrompt] = React.useState(
    "Analyze customer requirements, recommend matching available properties, and suggest next follow-up."
  );
  const [assistResult, setAssistResult] = React.useState<{
    mode: "SIMULATION" | "EXECUTED" | "WAITING_APPROVAL";
    replyText: string;
    followUpNote: string | null;
    toolOutcomes: Array<{ toolName: string; outcome: string }>;
  } | null>(null);
  const copilotKeyRef = React.useRef<{ signature: string; key: string } | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function loadInitial() {
      try {
        const qs = new URLSearchParams({ leadId });
        if (isSuperAdmin) qs.set("companyId", companyId);
        const res = await fetch(`/api/v1/ai-agents/scores?${qs.toString()}`);
        const payload = await res.json();
        if (!cancelled && res.ok && payload.ok && payload.data.scores?.length > 0) {
          const latest = payload.data.scores[0];
          setScore({
            totalScore: latest.totalScore,
            fitScore: latest.fitScore,
            intentScore: latest.intentScore,
            engagementScore: latest.engagementScore,
            temperature: latest.temperature,
            scoringEngine: latest.scoringEngine,
            explanations: latest.factorsJson?.explanations ?? [],
            scoredAt: latest.scoredAt,
          });
        }
      } catch {
        // Non-fatal initial fetch; user can trigger on demand
      }
    }
    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, [open, leadId, companyId, isSuperAdmin]);

  async function handleComputeScore() {
    setLoadingScore(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/ai-agents/leads/${leadId}/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSuperAdmin ? { companyId } : {}),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to compute lead score.");
        return;
      }
      const s = payload.data.score;
      setScore({
        totalScore: s.total_score,
        fitScore: s.fit_score,
        intentScore: s.intent_score,
        engagementScore: s.engagement_score,
        temperature: s.temperature,
        scoringEngine: s.scoring_engine,
        explanations: s.explanations ?? [],
        scoredAt: new Date().toISOString(),
      });
      setNotice(`Lead scored at ${s.total_score}/100 (${s.temperature}) via ${s.scoring_engine}.`);
    } catch {
      setError("Network error scoring lead.");
    } finally {
      setLoadingScore(false);
    }
  }

  async function handleGenerateBrief() {
    setLoadingBrief(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/ai-agents/leads/${leadId}/brief`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSuperAdmin ? { companyId } : {}),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to generate intelligence brief.");
        return;
      }
      setBrief(payload.data.brief);
    } catch {
      setError("Network error generating Sales Intelligence brief.");
    } finally {
      setLoadingBrief(false);
    }
  }

  async function handleRunAssist(simulateOnly: boolean) {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) return;
    setAssistBusy(true);
    setError(null);
    setNotice(null);
    try {
      const endpoint = simulateOnly ? "/api/v1/ai-agents/simulate" : "/api/v1/ai-agents/execute";
      let idempotencyKey: string | undefined;
      if (!simulateOnly) {
        const signature = `${leadId}:${channel}:${language}:${trimmedPrompt}`;
        if (!copilotKeyRef.current || copilotKeyRef.current.signature !== signature) {
          copilotKeyRef.current = {
            signature,
            key: `copilot_${leadId}_${crypto.randomUUID()}`,
          };
        }
        idempotencyKey = copilotKeyRef.current.key;
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          agentType: "CUSTOMER_CONVERSATION",
          leadId,
          channel,
          activeLanguage: language,
          messageText: trimmedPrompt,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        }),
      });
      const payload = await res.json();
      if (!simulateOnly) {
        copilotKeyRef.current = null;
      }
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "AI Copilot request failed.");
        return;
      }

      if (simulateOnly) {
        const sim = payload.data.result ?? {};
        const fup = sim.follow_up_plan;
        setAssistResult({
          mode: "SIMULATION",
          replyText: sim.reply_text ?? "",
          followUpNote: fup
            ? `${fup.recommended_channel} in ${fup.recommended_delay_hours}h (${fup.priority}) — ${fup.reason}`
            : null,
          toolOutcomes: (sim.tool_proposals ?? []).map(
            (t: { tool_name: string; requires_approval: boolean }) => ({
              toolName: t.tool_name,
              outcome: t.requires_approval ? "WOULD_QUEUE_APPROVAL" : "WOULD_EXECUTE",
            })
          ),
        });
      } else {
        const runOut = payload.data.run?.outputJson ?? {};
        const fup = runOut.follow_up_plan;
        const toolOutcomes: Array<{ toolName: string; outcome: string }> = (
          payload.data.toolResults ?? []
        ).map((t: { toolName: string; outcome: string }) => ({
          toolName: t.toolName,
          outcome: t.outcome,
        }));
        const awaitingApproval =
          payload.data.run?.status === "WAITING_APPROVAL" ||
          toolOutcomes.some((t) => t.outcome === "QUEUED_APPROVAL");
        setAssistResult({
          mode: awaitingApproval ? "WAITING_APPROVAL" : "EXECUTED",
          replyText: runOut.reply_text ?? "",
          followUpNote: fup
            ? `${fup.recommended_channel} in ${fup.recommended_delay_hours}h (${fup.priority}) — ${fup.reason}`
            : null,
          toolOutcomes,
        });
        setNotice(
          awaitingApproval
            ? "AI Copilot run saved. Proposed CRM write action(s) are queued for Stage 7 approval."
            : "AI Copilot execution completed with PII redaction & compliance enforcement."
        );
        await onLeadUpdated();
      }
    } catch {
      setError("Network error invoking AI Lead Copilot.");
    } finally {
      setAssistBusy(false);
    }
  }

  async function handleEraseMemory() {
    setErasing(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/ai-agents/leads/${leadId}/memories`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          fullOptOutOrErasure: true,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to erase AI lead memory.");
        return;
      }
      setConfirmEraseOpen(false);
      setNotice(
        `Erased ${payload.data.deletedCheckpoints} checkpoint(s) and ${payload.data.deletedMemories} preference memory record(s).`
      );
    } catch {
      setError("Network error erasing lead AI memory.");
    } finally {
      setErasing(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/35"
      role="dialog"
      aria-modal="true"
      aria-label="AI Lead Copilot"
    >
      <div className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-blue-700" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900">
                AI Lead Copilot — {leadName}
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Status: {leadStatus}
              {preferredLocation ? ` · ${preferredLocation}` : ""}
              {preferredBhk ? ` · ${preferredBhk} BHK` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close AI Lead Copilot"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
          {error && (
            <div className="space-y-1">
              <ErrorBanner title="Copilot Error" message={error} />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="text-xs font-medium text-red-700 underline"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
          {notice && (
            <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
              {notice}
            </div>
          )}

          {/* Deterministic Lead Score Card */}
          <section className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Lead Score (DETERMINISTIC_V1)
                </span>
                {score && (
                  <div className="mt-1 flex items-center gap-2">
                    <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {score.totalScore}/100
                    </span>
                    <Badge
                      variant={
                        score.temperature === "HOT"
                          ? "danger"
                          : score.temperature === "WARM"
                            ? "warning"
                            : "info"
                      }
                    >
                      {score.temperature}
                    </Badge>
                  </div>
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={loadingScore}
                onClick={handleComputeScore}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {score ? "Recalculate" : "Compute Score"}
              </Button>
            </div>

            {score ? (
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px] text-slate-700">
                  <div className="rounded border border-slate-200 bg-white p-2">
                    Fit: <strong>{score.fitScore}</strong>
                  </div>
                  <div className="rounded border border-slate-200 bg-white p-2">
                    Intent: <strong>{score.intentScore}</strong>
                  </div>
                  <div className="rounded border border-slate-200 bg-white p-2">
                    Engagement: <strong>{score.engagementScore}</strong>
                  </div>
                </div>
                {score.explanations.map((ex, i) => (
                  <p key={i} className="text-slate-600">
                    • {ex}
                  </p>
                ))}
                {score.scoredAt && (
                  <p className="text-[11px] text-slate-400">
                    Updated {formatTimestamp(score.scoredAt)}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-2 text-slate-500">
                No deterministic score recorded yet for this lead.
              </p>
            )}
          </section>

          {/* Sales Intelligence Brief */}
          <section className="rounded-md border border-slate-200 bg-white p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Sales Intelligence & Recommendations
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={loadingBrief}
                onClick={handleGenerateBrief}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Generate Brief
              </Button>
            </div>

            {brief ? (
              <div className="mt-3 space-y-3">
                <p className="rounded bg-slate-50 p-2.5 text-slate-800">{brief.summary}</p>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <div className="font-semibold text-slate-700">Missing Qualification Info</div>
                    {brief.qualification_gaps.length === 0 ? (
                      <p className="mt-1 text-emerald-700">Complete profile</p>
                    ) : (
                      <ul className="mt-1 list-disc pl-4 text-slate-600">
                        {brief.qualification_gaps.map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <div className="font-semibold text-slate-700">Objections Detected</div>
                    {brief.objections_detected.length === 0 ? (
                      <p className="mt-1 text-slate-500">None detected</p>
                    ) : (
                      <ul className="mt-1 list-disc pl-4 text-amber-800">
                        {brief.objections_detected.map((o, i) => (
                          <li key={i}>{o}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-slate-700">
                    Grounded Available Properties ({brief.recommended_properties.length})
                  </div>
                  {brief.recommended_properties.length === 0 ? (
                    <p className="mt-1 text-slate-500">
                      No exact AVAILABLE inventory match found in tenant catalog.
                    </p>
                  ) : (
                    <div className="mt-1.5 space-y-1.5">
                      {brief.recommended_properties.map((p) => (
                        <div
                          key={p.property_id}
                          className="flex items-start justify-between gap-2 rounded border border-slate-200 bg-slate-50 p-2"
                        >
                          <div>
                            <div className="flex items-center gap-1 font-semibold text-slate-900">
                              <Building2 className="h-3 w-3 text-slate-500" />
                              {p.title}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              {p.location} · {p.property_type}
                              {p.bhk ? ` · ${p.bhk} BHK` : ""}
                            </div>
                          </div>
                          <Badge variant="success">{p.match_score}% fit</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div className="font-semibold text-slate-700">Suggested Next Actions</div>
                  <ul className="mt-1 list-disc pl-4 text-slate-700">
                    {brief.next_best_actions.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-slate-500">
                Click Generate Brief to analyze CRM activity logs, gaps, objections, and verified property matches.
              </p>
            )}
          </section>

          {/* Copilot Assist / Simulation Controls */}
          <section className="rounded-md border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              AI Assist & Suggested Follow-up
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Channel Context" htmlFor="copilot-channel">
                <Select
                  id="copilot-channel"
                  value={channel}
                  onChange={(e) =>
                    setChannel(e.target.value as "WHATSAPP" | "EMAIL" | "VOICE")
                  }
                >
                  <option value="WHATSAPP">WHATSAPP</option>
                  <option value="EMAIL">EMAIL</option>
                  <option value="VOICE">VOICE</option>
                </Select>
              </FormField>

              <FormField label="Language" htmlFor="copilot-lang">
                <Select
                  id="copilot-lang"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "en" | "ta")}
                >
                  <option value="en">English (en)</option>
                  <option value="ta">Tamil (ta)</option>
                </Select>
              </FormField>
            </div>

            <FormField label="Instruction or Customer Enquiry" htmlFor="copilot-prompt">
              <textarea
                id="copilot-prompt"
                rows={3}
                maxLength={4000}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="w-full rounded border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-1 focus:ring-blue-700"
              />
            </FormField>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={assistBusy}
                onClick={() => handleRunAssist(true)}
              >
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                Dry-Run Preview
              </Button>
              <Button
                type="button"
                size="sm"
                loading={assistBusy}
                onClick={() => handleRunAssist(false)}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Execute Copilot Tools
              </Button>
            </div>

            {assistResult && (
              <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      assistResult.mode === "SIMULATION"
                        ? "info"
                        : assistResult.mode === "WAITING_APPROVAL"
                          ? "warning"
                          : "success"
                    }
                  >
                    {assistResult.mode}
                  </Badge>
                  <span className="text-[11px] text-slate-500">
                    No outbound message sent directly
                  </span>
                </div>
                <p className="text-slate-800">{assistResult.replyText}</p>
                {assistResult.followUpNote && (
                  <p className="text-[11px] text-slate-600">
                    <strong>Suggested Follow-up:</strong> {assistResult.followUpNote}
                  </p>
                )}
                {assistResult.toolOutcomes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {assistResult.toolOutcomes.map((t, i) => (
                      <Badge key={i} variant="neutral">
                        {t.toolName}: {t.outcome}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setConfirmEraseOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
            Erase AI Memory
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmEraseOpen}
        onOpenChange={setConfirmEraseOpen}
        title="Erase Lead AI Memory"
        description="This deletes all Tier 1 conversation checkpoints (PostgreSQL + Redis) and Tier 2 extracted preference memories for this lead."
        confirmLabel="Erase Memory"
        variant="danger"
        loading={erasing}
        onConfirm={handleEraseMemory}
      />
    </div>
  );
}
