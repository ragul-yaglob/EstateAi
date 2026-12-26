"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { EmptyState } from "@/components/patterns/empty-state";
import { formatTimestamp } from "@/lib/utils";

type NotificationType = "SYSTEM" | "FOLLOW_UP" | "APPOINTMENT" | "WORKFLOW" | "CAMPAIGN";

interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  href: string | null;
  availableAt: string;
  readAt: string | null;
  createdAt: string;
}

export function NotificationsWorkspace({
  companyId,
  isSuperAdmin,
  initialItems,
  initialTotal,
  initialUnreadCount,
}: {
  companyId: string;
  isSuperAdmin: boolean;
  initialItems: NotificationItem[];
  initialTotal: number;
  initialUnreadCount: number;
}) {
  const router = useRouter();
  const [items, setItems] = React.useState<NotificationItem[]>(initialItems);
  const [total, setTotal] = React.useState(initialTotal);
  const [unreadCount, setUnreadCount] = React.useState(initialUnreadCount);
  const [page, setPage] = React.useState(1);
  const [typeFilter, setTypeFilter] = React.useState("");
  const [unreadOnly, setUnreadOnly] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const pageSize = 20;

  const load = React.useCallback(
    async (nextPage = page, nextType = typeFilter, nextUnread = unreadOnly) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          page: String(nextPage),
          pageSize: String(pageSize),
          unreadOnly: String(nextUnread),
        });
        if (isSuperAdmin && companyId) qs.set("companyId", companyId);
        if (nextType) qs.set("type", nextType);

        const res = await fetch(`/api/v1/notifications?${qs.toString()}`, {
          cache: "no-store",
        });
        const payload = await res.json();
        if (!res.ok || !payload.ok) {
          throw new Error(payload?.error?.message ?? "Failed to load notifications.");
        }
        setItems(payload.data.items ?? []);
        setUnreadCount(payload.data.unreadCount ?? 0);
        setTotal(payload.meta?.total ?? 0);
        setPage(nextPage);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load notifications.");
      } finally {
        setLoading(false);
      }
    },
    [companyId, isSuperAdmin, page, typeFilter, unreadOnly]
  );

  async function handleOpenNotification(item: NotificationItem) {
    if (!item.readAt) {
      try {
        const qs = isSuperAdmin && companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
        const res = await fetch(
          `/api/v1/notifications/${encodeURIComponent(item.id)}${qs}`,
          { method: "PATCH" }
        );
        const payload = await res.json();
        if (res.ok && payload.ok) {
          setItems((curr) =>
            curr.map((entry) =>
              entry.id === item.id ? { ...entry, readAt: payload.data.readAt } : entry
            )
          );
          if (payload.data.changed) {
            setUnreadCount((c) => Math.max(0, c - 1));
          }
        }
      } catch {
        // Non-blocking read mark
      }
    }
    if (item.href) {
      router.push(item.href);
    }
  }

  async function handleMarkAllRead() {
    setError(null);
    try {
      const qs = isSuperAdmin && companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/v1/notifications/read-all${qs}`, { method: "POST" });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        throw new Error(payload?.error?.message ?? "Failed to mark notifications as read.");
      }
      await load(1, typeFilter, unreadOnly);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to mark notifications as read.");
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="Overview"
        title="Notifications"
        description={`In-app reminders, workflow approvals, and system alerts (${unreadCount} unread).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void load(page, typeFilter, unreadOnly)}
              disabled={loading}
            >
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Refresh
            </Button>
            {unreadCount > 0 && (
              <Button size="sm" onClick={() => void handleMarkAllRead()} disabled={loading}>
                <CheckCheck className="mr-1.5 h-4 w-4" />
                Mark All Read
              </Button>
            )}
          </div>
        }
      />

      {error && <ErrorBanner title="Notifications Error" message={error} />}

      <Panel>
        <PanelHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <PanelTitle className="flex items-center gap-2 text-base">
            <Bell className="h-4 w-4 text-slate-600" />
            Notification Feed ({total})
          </PanelTitle>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <Select
              value={typeFilter}
              onChange={(e) => {
                const nextType = e.target.value;
                setTypeFilter(nextType);
                void load(1, nextType, unreadOnly);
              }}
              aria-label="Filter by notification type"
            >
              <option value="">All Types</option>
              <option value="FOLLOW_UP">Follow-Ups</option>
              <option value="APPOINTMENT">Appointments</option>
              <option value="WORKFLOW">Workflows</option>
              <option value="CAMPAIGN">Campaigns</option>
              <option value="SYSTEM">System</option>
            </Select>
            <label className="flex items-center gap-1.5 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => {
                  const nextUnread = e.target.checked;
                  setUnreadOnly(nextUnread);
                  void load(1, typeFilter, nextUnread);
                }}
              />
              Unread only
            </label>
          </div>
        </PanelHeader>
        <PanelContent>
          {items.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="No notifications"
              description={
                unreadOnly || typeFilter
                  ? "No notifications match your current filter."
                  : "You are completely caught up."
              }
            />
          ) : (
            <div className="space-y-2">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleOpenNotification(item)}
                  className={`flex w-full items-start justify-between gap-3 rounded-lg border p-3.5 text-left transition hover:border-slate-300 ${
                    item.readAt ? "border-slate-200 bg-white" : "border-blue-200 bg-blue-50/60"
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{item.title}</span>
                      <Badge variant="neutral">{item.type}</Badge>
                      {!item.readAt && <Badge variant="info">UNREAD</Badge>}
                    </div>
                    <p className="text-xs text-slate-600">{item.body}</p>
                    <p className="font-mono text-[11px] text-slate-400">
                      {formatTimestamp(item.availableAt)}
                    </p>
                  </div>
                  {item.href && (
                    <span className="shrink-0 text-xs font-medium text-blue-700">Open →</span>
                  )}
                </button>
              ))}

              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-3 text-xs text-slate-600">
                  <span>
                    Page {page} of {totalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={page <= 1 || loading}
                      onClick={() => void load(page - 1, typeFilter, unreadOnly)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={page >= totalPages || loading}
                      onClick={() => void load(page + 1, typeFilter, unreadOnly)}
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
    </div>
  );
}
