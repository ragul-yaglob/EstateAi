"use client";

import * as React from "react";
import Link from "next/link";
import {
  Bot,
  CheckCheck,
  FileCheck2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  UserCheck,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/ui/form-field";
import {
  Panel,
  PanelContent,
  PanelDescription,
  PanelHeader,
  PanelTitle,
} from "@/components/ui/card";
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
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { LeadStatusBadge, formatBudgetRange } from "@/components/crm/crm-badges";
import { cn, formatTimestamp } from "@/lib/utils";
import {
  CONVERSATION_STATUS_VALUES,
  TEMPLATE_CATEGORY_VALUES,
  TEMPLATE_PURPOSE_VALUES,
  TEMPLATE_STATUS_VALUES,
  WHATSAPP_MODE_VALUES,
} from "@/lib/whatsapp-constants";

type WorkspaceTab = "inbox" | "templates" | "settings";

interface WhatsAppConfigState {
  configured: boolean;
  status: string;
  provider: string;
  mode: string;
  phoneNumberId: string | null;
  wabaId: string | null;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  hasVerifyToken: boolean;
  autoReplyEnabled: boolean;
  humanHandoverEnabled: boolean;
  lastSyncedAt: string | null;
}

interface ConversationListItem {
  id: string;
  externalContact: string;
  contactName: string | null;
  status: string;
  aiEnabled: boolean;
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  assignedToUser: { id: string; fullName: string; role: string } | null;
  lead: {
    id: string;
    fullName: string;
    status: string;
    priority: string;
    whatsappOptIn: boolean;
    preferredLocation: string | null;
    budgetMax: string | null;
  } | null;
}

interface ConversationDetailData {
  id: string;
  externalContact: string;
  contactName: string | null;
  status: string;
  aiEnabled: boolean;
  handoverReason: string | null;
  within24HourWindow: boolean;
  assignedToUser: { id: string; fullName: string; email: string; role: string } | null;
  customer: { id: string; fullName: string; email: string | null; phone: string | null } | null;
  lead: {
    id: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    status: string;
    priority: string;
    intent: string;
    budgetMin: string | null;
    budgetMax: string | null;
    preferredLocation: string | null;
    preferredPropertyType: string | null;
    preferredBhk: number | null;
    purchaseTimeline: string | null;
    whatsappOptIn: boolean;
    nextAction: string | null;
  } | null;
  messages: Array<{
    id: string;
    direction: string;
    status: string;
    bodyText: string | null;
    errorMessage: string | null;
    isAiGenerated: boolean;
    createdAt: string;
    template: { id: string; name: string; purpose: string } | null;
  }>;
}

interface TemplateItem {
  id: string;
  name: string;
  category: string;
  language: string;
  purpose: string;
  bodyText: string;
  variables: string[];
  status: string;
}

interface WhatsAppWorkspaceProps {
  initialConfig: WhatsAppConfigState;
  initialConversations: ConversationListItem[];
  initialTemplates: TemplateItem[];
  companyId: string;
  isSuperAdmin: boolean;
  isSalesRep: boolean;
  canReassign: boolean;
  canManageIntegrations: boolean;
  canManageTemplates: boolean;
  tenantOptions: Array<{ id: string; name: string; slug: string }>;
  salesTeam: Array<{ id: string; fullName: string; role: string }>;
}

function convStatusBadge(status: string): "success" | "warning" | "danger" | "info" | "neutral" {
  if (status === "AI_HANDLING") return "info";
  if (status === "HUMAN_HANDOVER") return "warning";
  if (status === "OPTED_OUT") return "danger";
  if (status === "RESOLVED") return "success";
  return "neutral";
}

export function WhatsAppWorkspace({
  initialConfig,
  initialConversations,
  initialTemplates,
  companyId,
  isSuperAdmin,
  isSalesRep,
  canReassign,
  canManageIntegrations,
  canManageTemplates,
  tenantOptions,
  salesTeam,
}: WhatsAppWorkspaceProps) {
  const [tab, setTab] = React.useState<WorkspaceTab>("inbox");
  const [activeCompanyId, setActiveCompanyId] = React.useState(companyId);
  const [config, setConfig] = React.useState<WhatsAppConfigState>(initialConfig);
  const [conversations, setConversations] =
    React.useState<ConversationListItem[]>(initialConversations);
  const [templates, setTemplates] = React.useState<TemplateItem[]>(initialTemplates);
  const [selectedId, setSelectedId] = React.useState<string | null>(
    initialConversations[0]?.id ?? null
  );
  const [detail, setDetail] = React.useState<ConversationDetailData | null>(null);

  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Reply composer
  const [replyMode, setReplyMode] = React.useState<"TEXT" | "TEMPLATE">("TEXT");
  const [replyText, setReplyText] = React.useState("");
  const [selectedTemplateId, setSelectedTemplateId] = React.useState("");
  const [templateVars, setTemplateVars] = React.useState<Record<string, string>>({});

  // Modals
  const [simOpen, setSimOpen] = React.useState(false);
  const [simForm, setSimForm] = React.useState({
    fromPhone: "+919876543210",
    contactName: "Ananya Verma",
    text: "Hi, I want to buy a 3BHK apartment in Whitefield under 1.2 Cr within 3 months.",
  });

  const [tplOpen, setTplOpen] = React.useState(false);
  const [tplForm, setTplForm] = React.useState({
    name: "",
    category: "UTILITY",
    language: "en",
    purpose: "CUSTOM",
    bodyText: "",
    variablesText: "",
    status: "APPROVED",
  });

  // Integration Settings Form
  const [cfgForm, setCfgForm] = React.useState({
    mode: initialConfig.mode,
    provider: initialConfig.provider,
    phoneNumberId: initialConfig.phoneNumberId ?? "",
    wabaId: initialConfig.wabaId ?? "",
    accessToken: "",
    appSecret: "",
    verifyToken: "",
    autoReplyEnabled: initialConfig.autoReplyEnabled,
    humanHandoverEnabled: initialConfig.humanHandoverEnabled,
    markConnected: true,
  });

  const companyQs = isSuperAdmin ? `?companyId=${activeCompanyId}` : "";

  const loadConversationDetail = React.useCallback(
    async (convId: string, nextCompanyId = activeCompanyId) => {
      try {
        const qs = isSuperAdmin ? `?companyId=${nextCompanyId}` : "";
        const res = await fetch(`/api/v1/whatsapp/conversations/${convId}${qs}`, {
          cache: "no-store",
        });
        const payload = await res.json();
        if (res.ok && payload.ok) {
          setDetail(payload.data.conversation);
          setConversations((prev) =>
            prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
          );
        }
      } catch {
        // Handled cleanly on explicit refresh
      }
    },
    [activeCompanyId, isSuperAdmin]
  );

  React.useEffect(() => {
    if (selectedId) {
      void loadConversationDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, loadConversationDetail]);

  const refreshConversations = React.useCallback(
    async (nextCompanyId = activeCompanyId) => {
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams({ page: "1", pageSize: "25" });
        if (isSuperAdmin && nextCompanyId) sp.set("companyId", nextCompanyId);
        if (search.trim()) sp.set("search", search.trim());
        if (statusFilter) sp.set("status", statusFilter);

        const res = await fetch(`/api/v1/whatsapp/conversations?${sp.toString()}`, {
          cache: "no-store",
        });
        const payload = await res.json();
        if (!res.ok || !payload.ok) {
          setError(payload?.error?.message ?? "Failed to load conversations.");
          return;
        }
        setConversations(payload.data.items);
        if (payload.data.items.length > 0 && !selectedId) {
          setSelectedId(payload.data.items[0].id);
        }
      } finally {
        setLoading(false);
      }
    },
    [activeCompanyId, isSuperAdmin, search, selectedId, statusFilter]
  );

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const body =
        replyMode === "TEMPLATE"
          ? { type: "TEMPLATE", templateId: selectedTemplateId, variables: templateVars }
          : { type: "TEXT", text: replyText };

      const res = await fetch(
        `/api/v1/whatsapp/conversations/${detail.id}/messages${companyQs}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to send message.");
        return;
      }
      setReplyText("");
      setTemplateVars({});
      setNotice(`Message dispatched (${payload.data.providerMode} mode).`);
      await Promise.all([loadConversationDetail(detail.id), refreshConversations()]);
    } finally {
      setSending(false);
    }
  }

  async function handleUpdateConversation(patch: Record<string, unknown>, msg: string) {
    if (!detail) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/whatsapp/conversations/${detail.id}${companyQs}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update conversation.");
        return;
      }
      setNotice(msg);
      await Promise.all([loadConversationDetail(detail.id), refreshConversations()]);
    } finally {
      setSending(false);
    }
  }

  async function handleSimulateInbound(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/whatsapp/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          ...simForm,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Simulated inbound webhook failed.");
        return;
      }
      setSimOpen(false);
      setNotice("Simulated inbound WhatsApp message processed and CRM synced.");
      await refreshConversations();
      if (detail) await loadConversationDetail(detail.id);
    } finally {
      setSending(false);
    }
  }

  async function handleSeedTemplates() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/whatsapp/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SEED_DEFAULTS",
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to seed templates.");
        return;
      }
      setTemplates(payload.data.items);
      setNotice("Standard real estate WhatsApp templates loaded.");
    } finally {
      setSending(false);
    }
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      const variables = tplForm.variablesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch("/api/v1/whatsapp/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          name: tplForm.name,
          category: tplForm.category,
          language: tplForm.language,
          purpose: tplForm.purpose,
          bodyText: tplForm.bodyText,
          variables,
          status: tplForm.status,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to create template.");
        return;
      }
      setTplOpen(false);
      setTplForm({
        name: "",
        category: "UTILITY",
        language: "en",
        purpose: "CUSTOM",
        bodyText: "",
        variablesText: "",
        status: "APPROVED",
      });
      const listRes = await fetch(`/api/v1/whatsapp/templates${companyQs}`, { cache: "no-store" });
      const listPayload = await listRes.json();
      if (listRes.ok && listPayload.ok) setTemplates(listPayload.data.items);
      setNotice("WhatsApp template created.");
    } finally {
      setSending(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/whatsapp/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          mode: cfgForm.mode,
          provider: cfgForm.provider,
          phoneNumberId: cfgForm.phoneNumberId || null,
          wabaId: cfgForm.wabaId || null,
          ...(cfgForm.accessToken ? { accessToken: cfgForm.accessToken } : {}),
          ...(cfgForm.appSecret ? { appSecret: cfgForm.appSecret } : {}),
          ...(cfgForm.verifyToken ? { verifyToken: cfgForm.verifyToken } : {}),
          autoReplyEnabled: cfgForm.autoReplyEnabled,
          humanHandoverEnabled: cfgForm.humanHandoverEnabled,
          markConnected: cfgForm.markConnected,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to save WhatsApp integration settings.");
        return;
      }
      setConfig(payload.data.config);
      setCfgForm((prev) => ({ ...prev, accessToken: "", appSecret: "", verifyToken: "" }));
      setNotice("WhatsApp integration configuration saved.");
    } finally {
      setSending(false);
    }
  }

  const approvedTemplates = templates.filter((t) => t.status === "APPROVED");
  const activeTemplate = approvedTemplates.find((t) => t.id === selectedTemplateId);

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Automation & Channels / WhatsApp"
        title="WhatsApp Automation"
        description="Shared omnichannel inbox, LangGraph AI qualification agent, approved templates, and webhook configuration."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSalesRep && <Badge variant="warning">Assigned Conversations Only</Badge>}
            <Badge variant={config.status === "CONNECTED" ? "success" : "warning"}>
              {config.mode} · {config.status}
            </Badge>
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Select tenant company"
                className="h-9 w-48 text-xs"
                value={activeCompanyId}
                onChange={(e) => {
                  setActiveCompanyId(e.target.value);
                  setSelectedId(null);
                  void refreshConversations(e.target.value);
                }}
              >
                {tenantOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            )}
            {canManageIntegrations && config.mode === "SIMULATED" && (
              <Button type="button" size="sm" variant="secondary" onClick={() => setSimOpen(true)}>
                <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                Simulate Inbound
              </Button>
            )}
          </div>
        }
      />

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {[
          { id: "inbox" as const, label: "Shared Inbox", icon: MessageSquare },
          { id: "templates" as const, label: "Templates & Sequences", icon: FileCheck2 },
          { id: "settings" as const, label: "Provider & Webhook", icon: Settings2 },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors",
                tab === item.id
                  ? "bg-blue-700 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </div>

      {error && <ErrorBanner message={error} />}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {notice}
        </div>
      )}

      {/* TAB 1: SHARED INBOX */}
      {tab === "inbox" && (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Conversation List */}
          <Panel className="min-w-0 lg:col-span-4 xl:col-span-3">
            <PanelHeader className="flex-col items-stretch gap-2">
              <div className="flex items-center justify-between">
                <PanelTitle>Conversations ({conversations.length})</PanelTitle>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  loading={loading}
                  onClick={() => refreshConversations()}
                >
                  {!loading && <RefreshCw className="h-3.5 w-3.5" />}
                </Button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void refreshConversations();
                }}
                className="space-y-2"
              >
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <Input
                    className="h-8 pl-8 text-xs"
                    placeholder="Search contact or phone..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <div className="flex gap-1.5">
                  <Select
                    aria-label="Filter conversations by status"
                    className="h-8 text-xs"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                  >
                    <option value="">All Statuses</option>
                    {CONVERSATION_STATUS_VALUES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                  <Button type="submit" size="sm" variant="secondary">
                    Go
                  </Button>
                </div>
              </form>
            </PanelHeader>
            <div className="max-h-[540px] divide-y divide-slate-200 overflow-y-auto">
              {conversations.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No WhatsApp conversations yet.
                </div>
              ) : (
                conversations.map((conv) => {
                  const active = conv.id === selectedId;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => setSelectedId(conv.id)}
                      className={cn(
                        "w-full px-4 py-3 text-left transition-colors",
                        active ? "bg-blue-50/80" : "hover:bg-slate-50"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-900">
                          {conv.contactName ?? conv.lead?.fullName ?? conv.externalContact}
                        </span>
                        {conv.unreadCount > 0 && (
                          <Badge variant="info" className="font-mono">
                            {conv.unreadCount}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {conv.externalContact}
                      </div>
                      {conv.lastMessagePreview && (
                        <p className="mt-1 truncate text-[11px] text-slate-600">
                          {conv.lastMessagePreview}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                        <Badge variant={convStatusBadge(conv.status)}>{conv.status}</Badge>
                        {conv.lastMessageAt && (
                          <span className="whitespace-nowrap font-mono text-[10px] text-slate-400">
                            {formatTimestamp(conv.lastMessageAt)}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </Panel>

          {/* Message Thread */}
          <Panel className="min-w-0 lg:col-span-8 xl:col-span-6">
            {!detail ? (
              <PanelContent>
                <EmptyState
                  icon={MessageSquare}
                  title="Select a conversation"
                  description="Choose a WhatsApp thread on the left or simulate an inbound customer enquiry."
                />
              </PanelContent>
            ) : (
              <div className="flex h-full flex-col">
                <PanelHeader className="flex-wrap">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <PanelTitle>
                        {detail.contactName ?? detail.lead?.fullName ?? detail.externalContact}
                      </PanelTitle>
                      <Badge variant={convStatusBadge(detail.status)}>{detail.status}</Badge>
                      <Badge variant={detail.within24HourWindow ? "success" : "warning"}>
                        {detail.within24HourWindow ? "24h Window Open" : "Template Required"}
                      </Badge>
                    </div>
                    <PanelDescription className="font-mono">
                      {detail.externalContact}
                      {detail.handoverReason ? ` · Handover: ${detail.handoverReason}` : ""}
                    </PanelDescription>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.status !== "HUMAN_HANDOVER" && detail.status !== "OPTED_OUT" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={sending}
                        onClick={() =>
                          handleUpdateConversation(
                            {
                              status: "HUMAN_HANDOVER",
                              aiEnabled: false,
                              handoverReason: "Manual agent takeover",
                            },
                            "Conversation handed over to human team."
                          )
                        }
                      >
                        <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Handover
                      </Button>
                    )}
                    {detail.status !== "RESOLVED" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={sending}
                        onClick={() =>
                          handleUpdateConversation(
                            { status: "RESOLVED" },
                            "Conversation marked resolved."
                          )
                        }
                      >
                        Resolve
                      </Button>
                    )}
                  </div>
                </PanelHeader>

                <div className="max-h-[380px] flex-1 space-y-3 overflow-y-auto bg-slate-50/60 p-4">
                  {detail.messages.map((m) => {
                    const isOutbound = m.direction === "OUTBOUND";
                    return (
                      <div
                        key={m.id}
                        className={cn(
                          "flex flex-col",
                          isOutbound ? "items-end" : "items-start"
                        )}
                      >
                        <div
                          className={cn(
                            "max-w-[85%] rounded-md border px-3.5 py-2.5 text-xs",
                            isOutbound
                              ? "border-blue-200 bg-white text-slate-900"
                              : "border-slate-200 bg-white text-slate-900"
                          )}
                        >
                          <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                            <span>{isOutbound ? "Outbound" : "Inbound"}</span>
                            {m.isAiGenerated && (
                              <Badge variant="info" className="text-[10px]">
                                AI Agent
                              </Badge>
                            )}
                            {m.template && (
                              <Badge variant="neutral" className="font-mono text-[10px]">
                                {m.template.name}
                              </Badge>
                            )}
                          </div>
                          <p className="whitespace-pre-wrap text-xs text-slate-800">
                            {m.bodyText ?? ""}
                          </p>
                          {m.errorMessage && (
                            <p className="mt-1 text-[11px] text-red-700">{m.errorMessage}</p>
                          )}
                          <div className="mt-1.5 flex items-center justify-end gap-1.5 font-mono text-[10px] text-slate-400">
                            <span>{formatTimestamp(m.createdAt)}</span>
                            {isOutbound && (
                              <span className="inline-flex items-center gap-0.5 text-slate-600">
                                <CheckCheck className="h-3 w-3" />
                                {m.status}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Reply Composer */}
                <div className="border-t border-slate-200 bg-white p-4">
                  {detail.status === "OPTED_OUT" || detail.lead?.whatsappOptIn === false ? (
                    <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                      Messaging blocked: Customer opted out of WhatsApp communications.
                    </div>
                  ) : (
                    <form onSubmit={handleSendReply} className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant={replyMode === "TEXT" ? "primary" : "secondary"}
                          disabled={!detail.within24HourWindow}
                          onClick={() => setReplyMode("TEXT")}
                        >
                          Free-form Reply
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={replyMode === "TEMPLATE" ? "primary" : "secondary"}
                          onClick={() => setReplyMode("TEMPLATE")}
                        >
                          Approved Template
                        </Button>
                      </div>

                      {replyMode === "TEXT" && detail.within24HourWindow ? (
                        <div className="flex gap-2">
                          <Input
                            placeholder="Write WhatsApp reply..."
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            required
                          />
                          <Button type="submit" loading={sending}>
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            Send
                          </Button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <Select
                            aria-label="Select approved template"
                            value={selectedTemplateId}
                            onChange={(e) => {
                              setSelectedTemplateId(e.target.value);
                              setTemplateVars({});
                            }}
                            required
                          >
                            <option value="">Select an approved template...</option>
                            {approvedTemplates.map((tpl) => (
                              <option key={tpl.id} value={tpl.id}>
                                {tpl.name} ({tpl.purpose})
                              </option>
                            ))}
                          </Select>

                          {activeTemplate && (
                            <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-3 text-xs">
                              <p className="text-slate-700">{activeTemplate.bodyText}</p>
                              {activeTemplate.variables.map((v) => (
                                <Input
                                  key={v}
                                  className="h-8 text-xs"
                                  placeholder={`Value for {{${v}}}`}
                                  value={templateVars[v] ?? ""}
                                  onChange={(e) =>
                                    setTemplateVars((prev) => ({ ...prev, [v]: e.target.value }))
                                  }
                                />
                              ))}
                            </div>
                          )}

                          <Button
                            type="submit"
                            size="sm"
                            loading={sending}
                            disabled={!selectedTemplateId}
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            Send Template
                          </Button>
                        </div>
                      )}
                    </form>
                  )}
                </div>
              </div>
            )}
          </Panel>

          {/* Right CRM Profile Panel */}
          <Panel className="min-w-0 lg:col-span-12 xl:col-span-3">
            <PanelHeader>
              <div>
                <PanelTitle>CRM Lead Profile</PanelTitle>
                <PanelDescription>Synced lead & qualification state.</PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent>
              {!detail?.lead ? (
                <p className="text-xs text-slate-500">
                  Select a conversation to view linked lead requirements and assignment.
                </p>
              ) : (
                <div className="space-y-4 text-xs">
                  <div>
                    <Link
                      href={
                        isSuperAdmin
                          ? `/console/crm/leads/${detail.lead.id}?companyId=${activeCompanyId}`
                          : `/console/crm/leads/${detail.lead.id}`
                      }
                      className="text-sm font-semibold text-blue-700 hover:underline"
                    >
                      {detail.lead.fullName}
                    </Link>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <LeadStatusBadge status={detail.lead.status} />
                      <Badge variant={detail.lead.whatsappOptIn ? "success" : "danger"}>
                        {detail.lead.whatsappOptIn ? "OPTED IN" : "OPTED OUT"}
                      </Badge>
                    </div>
                  </div>

                  {canReassign && (
                    <FormField label="Conversation Assignee" htmlFor="wa-assignee">
                      <Select
                        id="wa-assignee"
                        value={detail.assignedToUser?.id ?? ""}
                        disabled={sending}
                        onChange={(e) =>
                          void handleUpdateConversation(
                            { assignedToUserId: e.target.value || null },
                            "Conversation assignee updated."
                          )
                        }
                      >
                        <option value="">Unassigned</option>
                        {salesTeam.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.fullName}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                  )}

                  <dl className="divide-y divide-slate-200">
                    <div className="flex items-start justify-between gap-3 py-2">
                      <dt className="shrink-0 text-slate-500">Intent</dt>
                      <dd className="text-right font-medium text-slate-900">{detail.lead.intent}</dd>
                    </div>
                    <div className="flex items-start justify-between gap-3 py-2">
                      <dt className="shrink-0 text-slate-500">Budget</dt>
                      <dd className="text-right font-mono text-slate-900 tabular-nums">
                        {formatBudgetRange(detail.lead.budgetMin, detail.lead.budgetMax)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3 py-2">
                      <dt className="shrink-0 text-slate-500">Location</dt>
                      <dd className="text-right text-slate-900">{detail.lead.preferredLocation ?? "—"}</dd>
                    </div>
                    <div className="flex items-start justify-between gap-3 py-2">
                      <dt className="shrink-0 text-slate-500">Unit</dt>
                      <dd className="text-right text-slate-900">
                        {[
                          detail.lead.preferredBhk ? `${detail.lead.preferredBhk} BHK` : null,
                          detail.lead.preferredPropertyType,
                        ]
                          .filter(Boolean)
                          .join(" ") || "—"}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3 py-2">
                      <dt className="shrink-0 text-slate-500">Timeline</dt>
                      <dd className="text-right text-slate-900">{detail.lead.purchaseTimeline ?? "—"}</dd>
                    </div>
                  </dl>
                </div>
              )}
            </PanelContent>
          </Panel>
        </div>
      )}

      {/* TAB 2: TEMPLATES & SEQUENCES */}
      {tab === "templates" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              Approved message templates required for outbound initiation and outside-24h follow-ups.
            </p>
            {canManageTemplates && (
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={sending}
                  onClick={handleSeedTemplates}
                >
                  Load Standard Templates
                </Button>
                <Button type="button" size="sm" onClick={() => setTplOpen(true)}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Template
                </Button>
              </div>
            )}
          </div>

          {templates.length === 0 ? (
            <EmptyState
              icon={FileCheck2}
              title="No WhatsApp templates configured"
              description="Load standard real estate templates (welcome, qualification, site visit, handover) or create custom ones."
            />
          ) : (
            <DataTableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Template Name</TableHeaderCell>
                    <TableHeaderCell>Purpose</TableHeaderCell>
                    <TableHeaderCell>Category</TableHeaderCell>
                    <TableHeaderCell>Body Preview</TableHeaderCell>
                    <TableHeaderCell>Status</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {templates.map((tpl) => (
                    <TableRow key={tpl.id}>
                      <TableCell className="font-mono font-semibold text-slate-900">
                        {tpl.name}
                        <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                          ({tpl.language})
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant="neutral">{tpl.purpose}</Badge>
                      </TableCell>
                      <TableCell>{tpl.category}</TableCell>
                      <TableCell className="max-w-md text-xs text-slate-700">
                        {tpl.bodyText}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            tpl.status === "APPROVED"
                              ? "success"
                              : tpl.status === "REJECTED"
                                ? "danger"
                                : "warning"
                          }
                        >
                          {tpl.status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </DataTableContainer>
          )}
        </div>
      )}

      {/* TAB 3: PROVIDER & WEBHOOK SETTINGS */}
      {tab === "settings" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Panel className="min-w-0 lg:col-span-2">
            <PanelHeader>
              <div>
                <PanelTitle>WhatsApp Provider Configuration</PanelTitle>
                <PanelDescription>
                  Credentials are encrypted at rest with AES-256-GCM and never returned in API responses.
                </PanelDescription>
              </div>
              <Badge variant={config.status === "CONNECTED" ? "success" : "warning"}>
                {config.status}
              </Badge>
            </PanelHeader>
            <PanelContent>
              {!canManageIntegrations ? (
                <p className="text-xs text-slate-600">
                  Only Company Owners, Admins, or Super Admins can modify WhatsApp integration credentials. Current mode: {config.mode}.
                </p>
              ) : (
                <form onSubmit={handleSaveConfig} className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField label="Provider Mode" htmlFor="wa-mode">
                      <Select
                        id="wa-mode"
                        value={cfgForm.mode}
                        onChange={(e) => setCfgForm({ ...cfgForm, mode: e.target.value })}
                      >
                        {WHATSAPP_MODE_VALUES.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField label="Provider Label" htmlFor="wa-prov">
                      <Input
                        id="wa-prov"
                        value={cfgForm.provider}
                        onChange={(e) => setCfgForm({ ...cfgForm, provider: e.target.value })}
                      />
                    </FormField>
                    <FormField label="Phone Number ID" htmlFor="wa-pnid">
                      <Input
                        id="wa-pnid"
                        value={cfgForm.phoneNumberId}
                        onChange={(e) => setCfgForm({ ...cfgForm, phoneNumberId: e.target.value })}
                        placeholder="Meta Phone Number ID"
                      />
                    </FormField>
                    <FormField label="WABA ID" htmlFor="wa-waba">
                      <Input
                        id="wa-waba"
                        value={cfgForm.wabaId}
                        onChange={(e) => setCfgForm({ ...cfgForm, wabaId: e.target.value })}
                        placeholder="WhatsApp Business Account ID"
                      />
                    </FormField>
                    <FormField
                      label="Access Token"
                      htmlFor="wa-token"
                      hint={config.hasAccessToken ? "Stored encrypted (leave blank to keep)" : "Not configured"}
                    >
                      <Input
                        id="wa-token"
                        type="password"
                        value={cfgForm.accessToken}
                        onChange={(e) => setCfgForm({ ...cfgForm, accessToken: e.target.value })}
                      />
                    </FormField>
                    <FormField
                      label="Webhook App Secret"
                      htmlFor="wa-secret"
                      hint={config.hasAppSecret ? "Stored encrypted (leave blank to keep)" : "Not configured"}
                    >
                      <Input
                        id="wa-secret"
                        type="password"
                        value={cfgForm.appSecret}
                        onChange={(e) => setCfgForm({ ...cfgForm, appSecret: e.target.value })}
                      />
                    </FormField>
                    <FormField
                      label="Webhook Verify Token"
                      htmlFor="wa-vtoken"
                      hint={config.hasVerifyToken ? "Stored encrypted (leave blank to keep)" : "Not configured"}
                    >
                      <Input
                        id="wa-vtoken"
                        type="password"
                        value={cfgForm.verifyToken}
                        onChange={(e) => setCfgForm({ ...cfgForm, verifyToken: e.target.value })}
                      />
                    </FormField>
                  </div>

                  <div className="flex flex-wrap gap-4 text-xs">
                    <label className="flex items-center gap-2 text-slate-700">
                      <input
                        type="checkbox"
                        checked={cfgForm.autoReplyEnabled}
                        onChange={(e) =>
                          setCfgForm({ ...cfgForm, autoReplyEnabled: e.target.checked })
                        }
                      />
                      Enable AI WhatsApp Qualification Agent
                    </label>
                    <label className="flex items-center gap-2 text-slate-700">
                      <input
                        type="checkbox"
                        checked={cfgForm.humanHandoverEnabled}
                        onChange={(e) =>
                          setCfgForm({ ...cfgForm, humanHandoverEnabled: e.target.checked })
                        }
                      />
                      Allow Automatic Human Handover
                    </label>
                  </div>

                  <Button type="submit" loading={sending}>
                    Save WhatsApp Configuration
                  </Button>
                </form>
              )}
            </PanelContent>
          </Panel>

          <Panel className="min-w-0">
            <PanelHeader>
              <div>
                <PanelTitle>Webhook Endpoint & Meta Setup</PanelTitle>
                <PanelDescription>Official Cloud API requirements.</PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent className="space-y-3 text-xs text-slate-700">
              <div>
                <span className="block text-[11px] font-medium text-slate-500">Callback Path</span>
                <code className="mt-1 block rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px]">
                  /api/v1/webhooks/whatsapp
                </code>
              </div>
              <p className="text-[11px] text-slate-600">
                Keep mode on <strong>SIMULATED</strong> during ₹0 testing. Switching to{" "}
                <strong>CLOUD_API</strong> requires a verified Meta Business Account, WhatsApp Business Account (WABA), dedicated phone number, and approved templates.
              </p>
            </PanelContent>
          </Panel>
        </div>
      )}

      {/* Simulate Inbound Modal */}
      <Dialog open={simOpen} onOpenChange={setSimOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Simulate Inbound WhatsApp Webhook</DialogTitle>
            <DialogDescription>
              Tests CRM lead matching, opt-out handling, and the LangGraph AI qualification agent without sending real messages.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSimulateInbound} className="space-y-3">
            <FormField label="Customer Phone" htmlFor="sim-phone" required>
              <Input
                id="sim-phone"
                value={simForm.fromPhone}
                onChange={(e) => setSimForm({ ...simForm, fromPhone: e.target.value })}
                required
              />
            </FormField>
            <FormField label="Contact Name" htmlFor="sim-name">
              <Input
                id="sim-name"
                value={simForm.contactName}
                onChange={(e) => setSimForm({ ...simForm, contactName: e.target.value })}
              />
            </FormField>
            <FormField label="Inbound Message Text" htmlFor="sim-text" required>
              <textarea
                id="sim-text"
                rows={3}
                value={simForm.text}
                onChange={(e) => setSimForm({ ...simForm, text: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
                required
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setSimOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={sending}>
                Run Simulation
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Template Modal */}
      <Dialog open={tplOpen} onOpenChange={setTplOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create WhatsApp Template</DialogTitle>
            <DialogDescription>Define a reusable structured message template.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateTemplate} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Template Name" htmlFor="tpl-name" required>
                <Input
                  id="tpl-name"
                  placeholder="site_visit_reminder"
                  value={tplForm.name}
                  onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })}
                  required
                />
              </FormField>
              <FormField label="Purpose" htmlFor="tpl-purp">
                <Select
                  id="tpl-purp"
                  value={tplForm.purpose}
                  onChange={(e) => setTplForm({ ...tplForm, purpose: e.target.value })}
                >
                  {TEMPLATE_PURPOSE_VALUES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Category" htmlFor="tpl-cat">
                <Select
                  id="tpl-cat"
                  value={tplForm.category}
                  onChange={(e) => setTplForm({ ...tplForm, category: e.target.value })}
                >
                  {TEMPLATE_CATEGORY_VALUES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Status" htmlFor="tpl-status">
                <Select
                  id="tpl-status"
                  value={tplForm.status}
                  onChange={(e) => setTplForm({ ...tplForm, status: e.target.value })}
                >
                  {TEMPLATE_STATUS_VALUES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <FormField label="Body Text" htmlFor="tpl-body" required>
              <textarea
                id="tpl-body"
                rows={3}
                placeholder="Hello {{name}}, your visit is scheduled on {{date}}."
                value={tplForm.bodyText}
                onChange={(e) => setTplForm({ ...tplForm, bodyText: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm"
                required
              />
            </FormField>
            <FormField label="Variables (comma-separated)" htmlFor="tpl-vars">
              <Input
                id="tpl-vars"
                placeholder="name, date"
                value={tplForm.variablesText}
                onChange={(e) => setTplForm({ ...tplForm, variablesText: e.target.value })}
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setTplOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={sending}>
                Create Template
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
