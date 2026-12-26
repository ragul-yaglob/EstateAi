"use client";

import * as React from "react";
import Link from "next/link";
import { Bell, CheckCheck, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";

interface NotificationItem {
  id: string;
  type: "SYSTEM" | "FOLLOW_UP" | "APPOINTMENT" | "WORKFLOW" | "CAMPAIGN";
  title: string;
  body: string;
  href: string | null;
  availableAt: string;
  readAt: string | null;
  createdAt: string;
}

interface NotificationResponse {
  items: NotificationItem[];
  unreadCount: number;
}

export function NotificationsMenu() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [items, setItems] = React.useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadNotifications = React.useCallback(async (nextPage = 1, append = false) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/notifications?page=${nextPage}&pageSize=10`, {
        cache: "no-store",
      });
      const json = await response.json();
      if (!response.ok) {
        throw new Error(json?.error?.message ?? "Could not load notifications.");
      }

      const data = json.data as NotificationResponse;
      setItems((current) =>
        append
          ? [...current, ...data.items.filter((item) => !current.some((entry) => entry.id === item.id))]
          : data.items
      );
      setUnreadCount(data.unreadCount);
      setTotal(json.meta?.total ?? data.items.length);
      setPage(nextPage);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load notifications.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    void loadNotifications();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadNotifications();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [loadNotifications, open]);

  async function markAsRead(item: NotificationItem) {
    if (item.readAt) {
      if (item.href) {
        router.push(item.href);
        setOpen(false);
      }
      return;
    }

    setError(null);
    try {
      const response = await fetch(`/api/v1/notifications/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json?.error?.message ?? "Could not update notification.");
      setItems((current) =>
        current.map((entry) => (entry.id === item.id ? { ...entry, readAt: json.data.readAt } : entry))
      );
      if (json.data.changed) setUnreadCount((count) => Math.max(0, count - 1));
      if (item.href) {
        router.push(item.href);
        setOpen(false);
      }
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not update notification.");
    }
  }

  async function markAllAsRead() {
    setError(null);
    try {
      const response = await fetch("/api/v1/notifications/read-all", { method: "POST" });
      const json = await response.json();
      if (!response.ok) throw new Error(json?.error?.message ?? "Could not update notifications.");
      const readAt = new Date().toISOString();
      setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt ?? readAt })));
      setUnreadCount(0);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not update notifications.");
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        className="relative rounded border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
        aria-expanded={open}
        aria-controls="notifications-panel"
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <section
          id="notifications-panel"
          aria-label="Notifications"
          className="absolute right-0 top-full z-50 mt-2 w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded border border-slate-200 bg-white shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Notifications</h2>
              <p className="text-xs text-slate-500">{unreadCount} unread</p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void loadNotifications()}
                disabled={loading}
                className="rounded p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                aria-label="Refresh notifications"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => void markAllAsRead()}
                disabled={unreadCount === 0}
                className="rounded p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                aria-label="Mark all notifications as read"
              >
                <CheckCheck className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="border-b border-red-100 bg-red-50 px-4 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <div className="max-h-[min(28rem,65vh)] overflow-y-auto">
            {items.length === 0 && !loading ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">
                {error ? "Notifications are unavailable." : "You are all caught up."}
              </p>
            ) : (
              <ul>
                {items.map((item) => (
                  <li key={item.id} className="border-b border-slate-100 last:border-0">
                    <button
                      type="button"
                      onClick={() => void markAsRead(item)}
                      disabled={Boolean(item.readAt && !item.href)}
                      className={`w-full px-4 py-3 text-left hover:bg-slate-50 ${
                        item.readAt ? "bg-white disabled:cursor-default" : "bg-blue-50/60"
                      }`}
                    >
                      <span className="flex items-start gap-2">
                        <span
                          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                            item.readAt ? "bg-slate-300" : "bg-blue-600"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-slate-900">{item.title}</span>
                          <span className="mt-0.5 block text-xs text-slate-600">{item.body}</span>
                          <time
                            className="mt-1 block text-[11px] text-slate-400"
                            dateTime={item.availableAt}
                          >
                            {new Date(item.availableAt).toLocaleString()}
                          </time>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-xs">
            <Link
              href="/console/notifications"
              onClick={() => setOpen(false)}
              className="font-medium text-blue-700 hover:underline"
            >
              Open Notification Center
            </Link>
            {items.length < total && (
              <button
                type="button"
                onClick={() => void loadNotifications(page + 1, true)}
                disabled={loading}
                className="font-medium text-slate-600 hover:underline disabled:opacity-50"
              >
                {loading ? "Loading…" : "Load older"}
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
