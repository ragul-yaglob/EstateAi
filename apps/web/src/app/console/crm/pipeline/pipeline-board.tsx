"use client";

import * as React from "react";
import Link from "next/link";
import { RefreshCw, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { formatBudgetRange, LEAD_STATUS_LABEL, PriorityBadge } from "@/components/crm/crm-badges";
import { LEAD_SOURCE_VALUES, LEAD_STATUS_VALUES } from "@/lib/crm-constants";

interface PipelineLeadCard {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  source: string;
  status: string;
  priority: string;
  budgetMin: string | null;
  budgetMax: string | null;
  preferredLocation: string | null;
  assignedToUser: { id: string; fullName: string } | null;
}

interface PipelineStageData {
  status: string;
  label: string;
  count: number;
  leads: PipelineLeadCard[];
}

interface PipelineBoardProps {
  initialStages: PipelineStageData[];
  companyId: string;
  isSuperAdmin: boolean;
  isSalesRep: boolean;
  canReassign: boolean;
  tenantOptions: Array<{ id: string; name: string; slug: string }>;
  salesTeam: Array<{ id: string; fullName: string }>;
}

export function PipelineBoard({
  initialStages,
  companyId,
  isSuperAdmin,
  isSalesRep,
  canReassign,
  tenantOptions,
  salesTeam,
}: PipelineBoardProps) {
  const [stages, setStages] = React.useState<PipelineStageData[]>(initialStages);
  const [activeCompanyId, setActiveCompanyId] = React.useState(companyId);
  const [search, setSearch] = React.useState("");
  const [sourceFilter, setSourceFilter] = React.useState("");
  const [assigneeFilter, setAssigneeFilter] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [movingLeadId, setMovingLeadId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const loadPipeline = React.useCallback(
    async (nextCompanyId = activeCompanyId) => {
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams();
        if (isSuperAdmin && nextCompanyId) sp.set("companyId", nextCompanyId);
        if (search.trim()) sp.set("search", search.trim());
        if (sourceFilter) sp.set("source", sourceFilter);
        if (assigneeFilter) sp.set("assignedToUserId", assigneeFilter);

        const res = await fetch(`/api/v1/crm/pipeline?${sp.toString()}`, {
          cache: "no-store",
        });
        const payload = await res.json();
        if (!res.ok || !payload.ok) {
          setError(payload?.error?.message ?? "Failed to load pipeline.");
          return;
        }
        setStages(payload.data.stages);
      } catch {
        setError("Network error while loading pipeline.");
      } finally {
        setLoading(false);
      }
    },
    [activeCompanyId, assigneeFilter, isSuperAdmin, search, sourceFilter]
  );

  async function moveLeadStage(leadId: string, nextStatus: string) {
    setMovingLeadId(leadId);
    setError(null);
    try {
      const qs = isSuperAdmin ? `?companyId=${activeCompanyId}` : "";
      const res = await fetch(`/api/v1/crm/leads/${leadId}${qs}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to move lead stage.");
        return;
      }
      await loadPipeline();
    } finally {
      setMovingLeadId(null);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="CRM / Pipeline Board"
        title="Lead Pipeline"
        description="9-stage real estate conversion pipeline with immediate PostgreSQL persistence."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSalesRep && <Badge variant="warning">Assigned Leads Only</Badge>}
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Select tenant company"
                className="h-9 w-52 text-xs"
                value={activeCompanyId}
                onChange={(e) => {
                  setActiveCompanyId(e.target.value);
                  void loadPipeline(e.target.value);
                }}
              >
                {tenantOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.slug})
                  </option>
                ))}
              </Select>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={loading}
              onClick={() => loadPipeline()}
            >
              {!loading && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
              Refresh
            </Button>
          </div>
        }
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void loadPipeline();
        }}
        className="flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-white p-3"
      >
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            className="pl-8"
            placeholder="Filter leads by name, email, or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select
          aria-label="Filter by source"
          className="w-44"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
        >
          <option value="">All Sources</option>
          {LEAD_SOURCE_VALUES.map((src) => (
            <option key={src} value={src}>
              {src}
            </option>
          ))}
        </Select>
        {canReassign && (
          <Select
            aria-label="Filter by assignee"
            className="w-48"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
          >
            <option value="">All Assignees</option>
            {salesTeam.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
          </Select>
        )}
        <Button type="submit" variant="secondary" size="md" loading={loading}>
          Filter
        </Button>
      </form>

      {error && <ErrorBanner message={error} onRetry={() => loadPipeline()} />}

      <div className="w-full overflow-x-auto pb-2">
        <div className="inline-flex min-w-full gap-4">
          {stages.map((stage) => (
            <div
              key={stage.status}
              className="flex w-72 shrink-0 flex-col rounded-md border border-slate-200 bg-slate-50"
            >
              <div className="flex items-center justify-between border-b border-slate-200 bg-white px-3.5 py-2.5">
                <span className="text-xs font-semibold text-slate-900">{stage.label}</span>
                <Badge variant="neutral" className="font-mono tabular-nums">
                  {stage.count}
                </Badge>
              </div>

              <div className="flex-1 space-y-2.5 p-2.5">
                {stage.leads.length === 0 ? (
                  <div className="rounded border border-dashed border-slate-200 bg-white/60 px-3 py-6 text-center text-[11px] text-slate-400">
                    No leads in stage
                  </div>
                ) : (
                  stage.leads.map((lead) => {
                    const detailHref = isSuperAdmin
                      ? `/console/crm/leads/${lead.id}?companyId=${activeCompanyId}`
                      : `/console/crm/leads/${lead.id}`;

                    return (
                      <div
                        key={lead.id}
                        className="space-y-2 rounded border border-slate-200 bg-white p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <Link
                            href={detailHref}
                            className="text-xs font-semibold text-blue-700 hover:underline"
                          >
                            {lead.fullName}
                          </Link>
                          <PriorityBadge priority={lead.priority} />
                        </div>

                        <div className="text-[11px] text-slate-500">
                          {lead.phone ?? lead.email ?? "No contact"}
                        </div>

                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-mono text-slate-700 tabular-nums">
                            {formatBudgetRange(lead.budgetMin, lead.budgetMax)}
                          </span>
                          <span className="text-slate-500">{lead.source}</span>
                        </div>

                        {lead.assignedToUser && (
                          <div className="text-[11px] text-slate-600">
                            Assignee: {lead.assignedToUser.fullName}
                          </div>
                        )}

                        <div className="pt-1">
                          <Select
                            aria-label={`Move ${lead.fullName} stage`}
                            className="h-8 text-[11px]"
                            disabled={movingLeadId === lead.id}
                            value={lead.status}
                            onChange={(e) => void moveLeadStage(lead.id, e.target.value)}
                          >
                            {LEAD_STATUS_VALUES
                              .filter((s) => s !== "CONVERTED" || s === lead.status)
                              .map((s) => (
                              <option key={s} value={s}>
                                {LEAD_STATUS_LABEL[s]}
                              </option>
                            ))}
                          </Select>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
