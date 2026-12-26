"use client";

import * as React from "react";
import { Download, FileText, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { ErrorBanner } from "@/components/patterns/error-banner";
import { formatTimestamp } from "@/lib/utils";

interface AuditLogItem {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  createdAt: string;
  actorUser: {
    id: string;
    fullName: string;
    email: string;
    role: string;
  } | null;
}

interface AuditLogViewerProps {
  companyId: string;
  isSuperAdmin: boolean;
  initialItems: AuditLogItem[];
  initialTotal: number;
}

const RESOURCE_TYPES = [
  "lead",
  "customer",
  "property",
  "appointment",
  "campaign",
  "workflow",
  "user",
  "company",
  "integration",
  "ai_agent_run",
];

export function AuditLogViewer({
  companyId,
  isSuperAdmin,
  initialItems,
  initialTotal,
}: AuditLogViewerProps) {
  const [items, setItems] = React.useState<AuditLogItem[]>(initialItems);
  const [total, setTotal] = React.useState<number>(initialTotal);
  const [searchFilter, setSearchFilter] = React.useState("");
  const [resourceTypeFilter, setResourceTypeFilter] = React.useState("");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const pageSize = 25;

  function buildFilterParams(
    nextSearch = searchFilter,
    nextResourceType = resourceTypeFilter,
    nextFrom = fromDate,
    nextTo = toDate
  ) {
    const params = new URLSearchParams();
    if (isSuperAdmin && companyId) params.set("companyId", companyId);
    if (nextSearch.trim()) params.set("search", nextSearch.trim());
    if (nextResourceType) params.set("resourceType", nextResourceType);
    if (nextFrom) params.set("from", new Date(`${nextFrom}T00:00:00`).toISOString());
    if (nextTo) params.set("to", new Date(`${nextTo}T23:59:59`).toISOString());
    return params;
  }

  async function fetchLogs(
    nextPage: number,
    nextSearch = searchFilter,
    nextResourceType = resourceTypeFilter,
    nextFrom = fromDate,
    nextTo = toDate
  ) {
    setLoading(true);
    setError(null);
    try {
      const params = buildFilterParams(nextSearch, nextResourceType, nextFrom, nextTo);
      params.set("page", String(nextPage));
      params.set("pageSize", String(pageSize));
      const res = await fetch(`/api/v1/audit-logs?${params.toString()}`, {
        cache: "no-store",
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to load audit logs.");
        return;
      }
      setItems(payload.data.items);
      setTotal(payload.meta?.total ?? 0);
      setPage(nextPage);
    } catch {
      setError("Network error while fetching audit logs.");
    } finally {
      setLoading(false);
    }
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    void fetchLogs(1);
  }

  const exportHref = `/api/v1/audit-logs/export?${buildFilterParams().toString()}`;
  const hasFilters = Boolean(searchFilter || resourceTypeFilter || fromDate || toDate);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <PageHeader
        breadcrumb="Administration"
        title="Audit Logs"
        description="Immutable security, authentication, and tenant mutation history."
        actions={
          <Button asChild variant="secondary" size="sm">
            <a href={exportHref}>
              <Download className="mr-1.5 h-4 w-4" />
              Export CSV
            </a>
          </Button>
        }
      />

      <form onSubmit={handleSearch} className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            className="pl-8"
            placeholder="Search action, resource, or ID..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
          />
        </div>
        <Select
          value={resourceTypeFilter}
          onChange={(e) => {
            const val = e.target.value;
            setResourceTypeFilter(val);
            void fetchLogs(1, searchFilter, val, fromDate, toDate);
          }}
          aria-label="Filter by resource type"
        >
          <option value="">All Resources</option>
          {RESOURCE_TYPES.map((rt) => (
            <option key={rt} value={rt}>
              {rt}
            </option>
          ))}
        </Select>
        <Input
          type="date"
          className="w-auto"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          aria-label="From date"
        />
        <Input
          type="date"
          className="w-auto"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          aria-label="To date"
        />
        <Button type="submit" variant="secondary" size="md" loading={loading}>
          Apply Filter
        </Button>
        {hasFilters && (
          <Button
            type="button"
            variant="ghost"
            size="md"
            onClick={() => {
              setSearchFilter("");
              setResourceTypeFilter("");
              setFromDate("");
              setToDate("");
              void fetchLogs(1, "", "", "", "");
            }}
          >
            Clear
          </Button>
        )}
      </form>

      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={() => fetchLogs(page)} />
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No audit logs found"
          description="No tenant security events match your current filter."
        />
      ) : (
        <>
          <DataTableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Timestamp</TableHeaderCell>
                  <TableHeaderCell>Action</TableHeaderCell>
                  <TableHeaderCell>Actor</TableHeaderCell>
                  <TableHeaderCell>Resource</TableHeaderCell>
                  <TableHeaderCell>IP Address</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="whitespace-nowrap font-mono text-[11px] text-slate-600">
                      {formatTimestamp(log.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="neutral" className="font-mono">
                        {log.action}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {log.actorUser ? (
                        <div>
                          <div className="font-medium text-slate-900">
                            {log.actorUser.fullName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {log.actorUser.email}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">System</span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-[11px] text-slate-600">
                      {log.resourceType}
                      {log.resourceId ? `:${log.resourceId.slice(0, 8)}` : ""}
                    </TableCell>
                    <TableCell className="font-mono text-[11px] text-slate-500">
                      {log.ipAddress ?? "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataTableContainer>

          <div className="mt-4 flex items-center justify-between text-xs text-slate-600">
            <span className="tabular-nums">
              Showing page {page} of {totalPages} ({total} total events)
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => fetchLogs(page - 1)}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => fetchLogs(page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
