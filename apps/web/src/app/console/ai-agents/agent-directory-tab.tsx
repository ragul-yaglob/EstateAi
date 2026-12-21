"use client";

import * as React from "react";
import { SlidersHorizontal } from "lucide-react";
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
import {
  DataTableContainer,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";
import { formatTimestamp } from "@/lib/utils";
import type { AgentDirectoryItem } from "./ai-agents-types";

interface AgentDirectoryTabProps {
  agents: AgentDirectoryItem[];
  toolAllowlist: string[];
  canManageAgents: boolean;
  companyId: string;
  isSuperAdmin: boolean;
  availableModels: string[];
  onUpdated: (updated: AgentDirectoryItem) => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export function AgentDirectoryTab({
  agents,
  toolAllowlist,
  canManageAgents,
  companyId,
  isSuperAdmin,
  availableModels,
  onUpdated,
  onError,
  onSuccess,
}: AgentDirectoryTabProps) {
  const [editingAgent, setEditingAgent] = React.useState<AgentDirectoryItem | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [formState, setFormState] = React.useState({
    enabled: true,
    allowOllama: true,
    modelName: "",
    requireApprovalForWrites: true,
    dailyRunLimit: 500,
    retentionDays: 90,
    defaultLanguage: "en" as "en" | "ta" | "bilingual",
    systemInstructions: "",
    allowedTools: [] as string[],
  });

  function openEditDialog(agent: AgentDirectoryItem) {
    setEditingAgent(agent);
    setFormState({
      enabled: agent.enabled,
      allowOllama: agent.allowOllama,
      modelName: agent.modelName ?? "",
      requireApprovalForWrites: agent.requireApprovalForWrites,
      dailyRunLimit: agent.dailyRunLimit,
      retentionDays: agent.retentionDays,
      defaultLanguage: agent.defaultLanguage ?? "en",
      systemInstructions: agent.systemInstructions ?? "",
      allowedTools: [...agent.allowedTools],
    });
  }

  function toggleTool(toolName: string) {
    setFormState((prev) => {
      const exists = prev.allowedTools.includes(toolName);
      return {
        ...prev,
        allowedTools: exists
          ? prev.allowedTools.filter((t) => t !== toolName)
          : [...prev.allowedTools, toolName],
      };
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!editingAgent || !canManageAgents) return;

    setSaving(true);
    try {
      const res = await fetch(`/api/v1/ai-agents/${editingAgent.agentType}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          enabled: formState.enabled,
          allowOllama: formState.allowOllama,
          modelName: formState.modelName.trim() ? formState.modelName.trim() : null,
          requireApprovalForWrites: formState.requireApprovalForWrites,
          dailyRunLimit: Number(formState.dailyRunLimit),
          retentionDays: Number(formState.retentionDays),
          defaultLanguage: formState.defaultLanguage,
          systemInstructions: formState.systemInstructions.trim()
            ? formState.systemInstructions.trim()
            : null,
          allowedTools: formState.allowedTools,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Failed to update agent configuration.");
        return;
      }

      onUpdated({
        ...editingAgent,
        enabled: formState.enabled,
        allowOllama: formState.allowOllama,
        modelName: formState.modelName.trim() ? formState.modelName.trim() : null,
        requireApprovalForWrites: formState.requireApprovalForWrites,
        dailyRunLimit: Number(formState.dailyRunLimit),
        retentionDays: Number(formState.retentionDays),
        defaultLanguage: formState.defaultLanguage,
        systemInstructions: formState.systemInstructions.trim()
          ? formState.systemInstructions.trim()
          : null,
        allowedTools: [...formState.allowedTools],
        updatedAt: new Date().toISOString(),
      });
      onSuccess(`Updated configuration for ${editingAgent.label}.`);
      setEditingAgent(null);
    } catch {
      onError("Network error while saving AI agent configuration.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      {!canManageAgents && (
        <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          Read-only view: AI agent configuration requires{" "}
          <span className="font-mono font-semibold text-slate-800">ai_agents:manage</span>{" "}
          permission (Company Owner / Company Admin).
        </div>
      )}

      <DataTableContainer>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>Agent</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell>Execution Mode</TableHeaderCell>
              <TableHeaderCell>30d Runs (OK / Fail)</TableHeaderCell>
              <TableHeaderCell>Last Execution</TableHeaderCell>
              <TableHeaderCell>Policy & Limits</TableHeaderCell>
              <TableHeaderCell className="text-right">Action</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {agents.map((agent) => (
              <TableRow key={agent.agentType}>
                <TableCell className="max-w-xs">
                  <div className="font-semibold text-slate-900">{agent.label}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                    {agent.agentType}
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{agent.description}</p>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <div className="flex flex-col items-start gap-1">
                    <Badge variant={agent.enabled ? "success" : "danger"}>
                      {agent.enabled ? "ENABLED" : "DISABLED"}
                    </Badge>
                    <span className="text-[11px] text-slate-500">
                      Lang: {agent.defaultLanguage.toUpperCase()}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <div className="flex flex-col items-start gap-1">
                    <Badge variant={agent.allowOllama ? "info" : "neutral"}>
                      {agent.lastExecutionMode ??
                        (agent.allowOllama ? "OLLAMA + FALLBACK" : "DETERMINISTIC_ONLY")}
                    </Badge>
                    {agent.modelName && (
                      <span className="font-mono text-[11px] text-slate-500">
                        {agent.modelName}
                      </span>
                    )}
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap font-mono tabular-nums">
                  <span className="font-semibold text-emerald-700">{agent.successCount30d}</span>
                  <span className="mx-1 text-slate-400">/</span>
                  <span className={agent.failedCount30d > 0 ? "font-semibold text-red-700" : "text-slate-500"}>
                    {agent.failedCount30d}
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-xs text-slate-600">
                  {agent.lastExecutedAt ? (
                    <div>
                      <div>{formatTimestamp(agent.lastExecutedAt)}</div>
                      <span className="font-mono text-[11px] text-slate-500">
                        {agent.lastStatus}
                      </span>
                    </div>
                  ) : (
                    <span className="text-slate-400">No executions yet</span>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-xs text-slate-600">
                  <div>Cap: {agent.dailyRunLimit}/day</div>
                  <div>Retention: {agent.retentionDays}d</div>
                  <div>
                    Write gate:{" "}
                    <span className="font-medium text-slate-800">
                      {agent.requireApprovalForWrites ? "Approval Required" : "Direct Allowed"}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  {canManageAgents ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => openEditDialog(agent)}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      Configure
                    </Button>
                  ) : (
                    <span className="text-[11px] text-slate-400">Restricted</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DataTableContainer>

      <Dialog open={Boolean(editingAgent)} onOpenChange={(open) => !open && setEditingAgent(null)}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Configure {editingAgent?.label}</DialogTitle>
            <DialogDescription>
              Update tenant runtime limits, approval gates, language defaults, and tool allowlist.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex items-center gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={formState.enabled}
                  onChange={(e) => setFormState((s) => ({ ...s, enabled: e.target.checked }))}
                />
                Agent Enabled
              </label>

              <label className="flex items-center gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={formState.requireApprovalForWrites}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, requireApprovalForWrites: e.target.checked }))
                  }
                />
                Require Human Approval for Writes
              </label>

              <label className="flex items-center gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={formState.allowOllama}
                  onChange={(e) => setFormState((s) => ({ ...s, allowOllama: e.target.checked }))}
                />
                Allow Local Ollama LLM (automatically falls back deterministically when offline)
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label="Daily Run Cap" htmlFor="agent-daily-cap">
                <Input
                  id="agent-daily-cap"
                  type="number"
                  min={1}
                  max={50000}
                  value={formState.dailyRunLimit}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, dailyRunLimit: Number(e.target.value) || 1 }))
                  }
                />
              </FormField>

              <FormField label="Retention (Days)" htmlFor="agent-retention-days">
                <Input
                  id="agent-retention-days"
                  type="number"
                  min={7}
                  max={365}
                  value={formState.retentionDays}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, retentionDays: Number(e.target.value) || 90 }))
                  }
                />
              </FormField>

              <FormField label="Default Language" htmlFor="agent-default-lang">
                <Select
                  id="agent-default-lang"
                  value={formState.defaultLanguage}
                  onChange={(e) =>
                    setFormState((s) => ({
                      ...s,
                      defaultLanguage: e.target.value as "en" | "ta" | "bilingual",
                    }))
                  }
                >
                  <option value="en">English (en)</option>
                  <option value="ta">Tamil (ta)</option>
                  <option value="bilingual">Bilingual (EN / TA)</option>
                </Select>
              </FormField>
            </div>

            <FormField
              label="Optional Ollama Model Override"
              htmlFor="agent-model-name"
              hint={
                availableModels.length > 0
                  ? `Installed models: ${availableModels.join(", ")}`
                  : "No local Ollama models detected; leave blank for default fallback."
              }
            >
              <Input
                id="agent-model-name"
                value={formState.modelName}
                placeholder="e.g. llama3.2:3b or qwen2.5:7b"
                onChange={(e) => setFormState((s) => ({ ...s, modelName: e.target.value }))}
              />
            </FormField>

            <FormField
              label="Company System Instructions"
              htmlFor="agent-sys-inst"
              hint="PII is automatically redacted before persistence."
            >
              <textarea
                id="agent-sys-inst"
                rows={3}
                maxLength={2000}
                value={formState.systemInstructions}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, systemInstructions: e.target.value }))
                }
                className="w-full rounded border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-1 focus:ring-blue-700"
                placeholder="Optional guidelines for tone, Chennai micro-markets, or handover thresholds..."
              />
            </FormField>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Permitted Tool Allowlist ({formState.allowedTools.length} selected)
              </div>
              <div className="grid max-h-40 gap-1.5 overflow-y-auto rounded border border-slate-200 p-2.5 sm:grid-cols-2">
                {toolAllowlist.map((tool) => (
                  <label key={tool} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={formState.allowedTools.includes(tool)}
                      onChange={() => toggleTool(tool)}
                    />
                    <span className="truncate font-mono text-[11px]">{tool}</span>
                  </label>
                ))}
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setEditingAgent(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                Save Configuration
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
