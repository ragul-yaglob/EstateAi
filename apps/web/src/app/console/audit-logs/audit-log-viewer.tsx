"use client";

import * as React from "react";
import { FileText, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Input } from "@/components/ui/input";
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
  initialItems: AuditLogItem[];
  initialTotal: number;
}

export function AuditLogViewer({ initialItems, initialTotal }: AuditLogViewerProps) {
  const [items, setItems] = React.useState<AuditLogItem[]>(initialItems);
  const [total, setTotal] = React.useState<number>(initialTotal);
  const [actionFilter, setActionFilter] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const pageSize = 25;

  async function fetchLogs(nextPage: number, nextAction: string) {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(nextPage),
        pageSize: String(pageSize),
      });
      if (nextAction.trim()) {
        params.set("action", nextAction.trim());
      }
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
    void fetchLogs(1, actionFilter);
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <PageHeader
        breadcrumb="Administration"
        title="Audit Logs"
        description="Immutable security, authentication, and tenant mutation history."
      />

      <form onSubmit={handleSearch} className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            className="pl-8"
            placeholder="Filter exact action (e.g. auth.login_success)"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary" size="md" loading={loading}>
          Apply Filter
        </Button>
        {actionFilter && (
          <Button
            type="button"
            variant="ghost"
            size="md"
            onClick={() => {
              setActionFilter("");
              void fetchLogs(1, "");
            }}
          >
            Clear
          </Button>
        )}
      </form>

      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={() => fetchLogs(page, actionFilter)} />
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
                onClick={() => fetchLogs(page - 1, actionFilter)}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => fetchLogs(page + 1, actionFilter)}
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
