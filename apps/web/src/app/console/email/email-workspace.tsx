"use client";

import * as React from "react";
import Link from "next/link";
import {
  Ban,
  Bot,
  CheckCheck,
  Clock,
  Eye,
  FileText,
  Inbox,
  Mail,
  Megaphone,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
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
  ALLOWED_ATTACHMENT_MIMES,
  BLOCKED_ATTACHMENT_EXTENSIONS,
  EMAIL_FOLDER_VALUES,
  EMAIL_PROVIDER_MODE_VALUES,
  EMAIL_SUPPRESSION_REASON_VALUES,
  EMAIL_TEMPLATE_PURPOSE_VALUES,
  EMAIL_TEMPLATE_STATUS_VALUES,
  MAX_ATTACHMENTS_COUNT,
  MAX_ATTACHMENT_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES,
  type EmailFolder,
} from "@/lib/email-constants";
import { LEAD_STATUS_VALUES } from "@/lib/crm-constants";

type EmailTab = "mailbox" | "templates" | "campaigns" | "settings";

interface EmailConfigState {
  configured: boolean;
  status: string;
  provider: string;
  mode: string;
  fromEmail: string | null;
  fromName: string | null;
  replyToEmail: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpSecure: boolean;
  smtpUser: string | null;
  hasSmtpPassword: boolean;
  hasOauthToken: boolean;
  hasWebhookSecret: boolean;
  trackOpensClicks: boolean;
  autoDraftAiReplies: boolean;
  lastSyncedAt: string | null;
}

interface AttachmentMeta {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
}

interface EmailListItem {
  id: string;
  direction: string;
  status: string;
  subject: string | null;
  fromEmail: string | null;
  toEmail: string | null;
  bodyText: string | null;
  aiSummary: string | null;
  errorMessage: string | null;
  providerMessageId: string | null;
  isAiGenerated: boolean;
  requiresApproval: boolean;
  retryCount: number;
  attachments: AttachmentMeta[];
  scheduledAt: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  bouncedAt: string | null;
  failedAt: string | null;
  createdAt: string;
  lead: {
    id: string;
    fullName: string;
    email: string | null;
    status: string;
    priority: string;
    emailOptIn: boolean;
    assignedToUser: { id: string; fullName: string } | null;
  } | null;
  conversation: {
    id: string;
    status: string;
    externalContact: string;
    subject: string | null;
  } | null;
  emailTemplate: { id: string; name: string; purpose: string } | null;
  approvedByUser: { id: string; fullName: string } | null;
}

interface EmailDetailData {
  id: string;
  direction: string;
  status: string;
  subject: string | null;
  fromEmail: string | null;
  toEmail: string | null;
  ccEmailsJson?: unknown;
  bodyText: string | null;
  aiSummary: string | null;
  errorMessage: string | null;
  providerMessageId: string | null;
  isAiGenerated: boolean;
  requiresApproval: boolean;
  retryCount: number;
  attachmentsJson?: unknown;
  scheduledAt: string | null;
  deliveredAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  bouncedAt: string | null;
  failedAt: string | null;
  createdAt: string;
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
    emailOptIn: boolean;
    nextAction: string | null;
    customer: { id: string; fullName: string } | null;
    assignedToUser: { id: string; fullName: string; role: string } | null;
  } | null;
  conversation: {
    id: string;
    status: string;
    messages: Array<{
      id: string;
      direction: string;
      status: string;
      subject: string | null;
      fromEmail: string | null;
      toEmail: string | null;
      bodyText: string | null;
      aiSummary: string | null;
      isAiGenerated: boolean;
      requiresApproval: boolean;
      createdAt: string;
      approvedByUser: { id: string; fullName: string } | null;
      emailTemplate: { id: string; name: string } | null;
    }>;
  } | null;
}

interface EmailTemplateItem {
  id: string;
  name: string;
  purpose: string;
  subjectTemplate: string;
  bodyText: string;
  variables: string[];
  status: string;
  triggerEvent: string | null;
  createdAt: string;
  updatedAt: string;
}

interface EmailCampaignItem {
  id: string;
  name: string;
  subject: string;
  status: string;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  scheduledAt: string | null;
  createdAt: string;
  template: { id: string; name: string; status: string; purpose: string };
  createdByUser: { id: string; fullName: string } | null;
}

interface SuppressionItem {
  id: string;
  email: string;
  reason: string;
  source: string | null;
  createdAt: string;
}

interface EmailWorkspaceProps {
  initialConfig: EmailConfigState;
  initialMessages: EmailListItem[];
  initialCounts: Record<EmailFolder, number>;
  initialTemplates: EmailTemplateItem[];
  initialCampaigns: EmailCampaignItem[];
  initialSuppressions: SuppressionItem[];
  companyId: string;
  isSuperAdmin: boolean;
  isSalesRep: boolean;
  canManageIntegrations: boolean;
  canManageTemplates: boolean;
  tenantOptions: Array<{ id: string; name: string }>;
}

const FOLDER_LABELS: Record<EmailFolder, string> = {
  ALL: "All Mail",
  INBOX: "Inbox",
  PENDING_APPROVAL: "AI Approval Queue",
  SENT: "Sent",
  DRAFTS: "Drafts",
  SCHEDULED: "Scheduled",
  FAILED: "Failed",
  BOUNCED: "Bounced",
};

function statusBadgeVariant(status: string): "success" | "warning" | "danger" | "info" | "neutral" {
  switch (status) {
    case "DELIVERED":
    case "OPENED":
    case "CLICKED":
    case "SENT":
      return "success";
    case "PENDING_APPROVAL":
    case "SCHEDULED":
      return "warning";
    case "FAILED":
    case "BOUNCED":
      return "danger";
    case "REPLIED":
      return "info";
    default:
      return "neutral";
  }
}

export function EmailWorkspace({
  initialConfig,
  initialMessages,
  initialCounts,
  initialTemplates,
  initialCampaigns,
  initialSuppressions,
  companyId,
  isSuperAdmin,
  isSalesRep,
  canManageIntegrations,
  canManageTemplates,
  tenantOptions,
}: EmailWorkspaceProps) {
  const [tab, setTab] = React.useState<EmailTab>("mailbox");
  const [activeCompanyId, setActiveCompanyId] = React.useState(companyId);
  const [config, setConfig] = React.useState(initialConfig);
  const [messages, setMessages] = React.useState(initialMessages);
  const [counts, setCounts] = React.useState(initialCounts);
  const [templates, setTemplates] = React.useState(initialTemplates);
  const [campaigns, setCampaigns] = React.useState(initialCampaigns);
  const [suppressions, setSuppressions] = React.useState(initialSuppressions);

  const [folder, setFolder] = React.useState<EmailFolder>("ALL");
  const [search, setSearch] = React.useState("");
  const [selectedId, setSelectedId] = React.useState<string | null>(initialMessages[0]?.id ?? null);
  const [detail, setDetail] = React.useState<EmailDetailData | null>(null);
  const [loadingDetail, setLoadingDetail] = React.useState(false);

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Draft approval editor state
  const [draftSubject, setDraftSubject] = React.useState("");
  const [draftBody, setDraftBody] = React.useState("");

  // Compose modal
  const [composeOpen, setComposeOpen] = React.useState(false);
  const [composeForm, setComposeForm] = React.useState({
    toEmail: "",
    ccEmailsText: "",
    subject: "",
    bodyText: "",
    templateId: "",
    action: "SEND_NOW" as "SEND_NOW" | "SAVE_DRAFT" | "SCHEDULE",
    scheduledAt: "",
  });
  const [attachments, setAttachments] = React.useState<AttachmentMeta[]>([]);

  // Simulate modal
  const [simOpen, setSimOpen] = React.useState(false);
  const [simForm, setSimForm] = React.useState({
    fromEmail: "ananya.rao@example.com",
    fromName: "Ananya Rao",
    subject: "Enquiry for 3 BHK Villa in Sarjapur under 1.8 Cr",
    bodyText:
      "Hello team,\nMy name is Ananya Rao. We are looking to buy a 3 BHK villa in Sarjapur under 1.8 Cr within 3 months. Please share available inventory and site visit slots.\nPhone: +91 9845011223\nRegards,\nAnanya Rao",
  });

  // Template create + preview modals
  const [tplOpen, setTplOpen] = React.useState(false);
  const [tplForm, setTplForm] = React.useState({
    name: "",
    purpose: "CUSTOM",
    subjectTemplate: "",
    bodyText: "",
    variablesText: "name, company",
    status: "APPROVED",
    triggerEvent: "",
  });
  const [previewTpl, setPreviewTpl] = React.useState<EmailTemplateItem | null>(null);
  const [previewVars, setPreviewVars] = React.useState<Record<string, string>>({
    name: "Ananya Rao",
    company: "EstateAI Realty",
    property: "Palm Meadows Villa",
    location: "Whitefield",
    price: "INR 1.45 Cr",
    advisor: "Vikram Singh",
    datetime: "Saturday, 11:00 AM",
    date: "Monday",
    configuration: "3 BHK Villa",
    reference: "BK-2026-104",
  });

  // Campaign create modal
  const [campOpen, setCampOpen] = React.useState(false);
  const [campForm, setCampForm] = React.useState({
    name: "",
    subject: "",
    templateId: initialTemplates.find((t) => t.status === "APPROVED")?.id ?? "",
    selectedStatuses: [] as string[],
    scheduledAt: "",
  });

  // Suppression add form
  const [supForm, setSupForm] = React.useState({
    email: "",
    reason: "MANUAL",
  });

  // Provider Config form
  const [cfgForm, setCfgForm] = React.useState({
    mode: initialConfig.mode,
    provider: initialConfig.provider,
    fromEmail: initialConfig.fromEmail ?? "advisory@estateai.local",
    fromName: initialConfig.fromName ?? "EstateAI Property Advisory",
    replyToEmail: initialConfig.replyToEmail ?? "",
    smtpHost: initialConfig.smtpHost ?? "",
    smtpPort: initialConfig.smtpPort ? String(initialConfig.smtpPort) : "587",
    smtpSecure: initialConfig.smtpSecure,
    smtpUser: initialConfig.smtpUser ?? "",
    smtpPassword: "",
    oauthAccessToken: "",
    webhookSecret: "",
    trackOpensClicks: initialConfig.trackOpensClicks,
    autoDraftAiReplies: initialConfig.autoDraftAiReplies,
    markConnected: initialConfig.status === "CONNECTED" || !initialConfig.configured,
  });

  const companyQs = isSuperAdmin ? `?companyId=${encodeURIComponent(activeCompanyId)}` : "";

  const refreshMessages = React.useCallback(
    async (
      targetFolder: EmailFolder = folder,
      targetSearch: string = search,
      targetCompany: string = activeCompanyId
    ) => {
      const params = new URLSearchParams();
      params.set("folder", targetFolder);
      if (targetSearch.trim()) params.set("search", targetSearch.trim());
      if (isSuperAdmin) params.set("companyId", targetCompany);

      const res = await fetch(`/api/v1/email/messages?${params.toString()}`, {
        cache: "no-store",
      });
      const payload = await res.json();
      if (res.ok && payload.ok) {
        const normalized: EmailListItem[] = (
          payload.data.items as Array<EmailListItem & { attachmentsJson?: unknown }>
        ).map((m) => ({
          ...m,
          attachments: Array.isArray(m.attachments)
            ? m.attachments
            : Array.isArray(m.attachmentsJson)
              ? (m.attachmentsJson as AttachmentMeta[])
              : [],
        }));
        setMessages(normalized);
        setCounts(payload.data.counts);
      }
    },
    [activeCompanyId, folder, isSuperAdmin, search]
  );

  const loadDetail = React.useCallback(
    async (messageId: string | null) => {
      if (!messageId) {
        setDetail(null);
        return;
      }
      setLoadingDetail(true);
      try {
        const res = await fetch(`/api/v1/email/messages/${messageId}${companyQs}`, {
          cache: "no-store",
        });
        const payload = await res.json();
        if (res.ok && payload.ok) {
          const msg = payload.data.message as EmailDetailData;
          setDetail(msg);
          setDraftSubject(msg.subject ?? "");
          setDraftBody(msg.bodyText ?? "");
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [companyQs]
  );

  React.useEffect(() => {
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  function handleAttachmentPick(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const next = [...attachments];
    for (const file of files) {
      if (next.length >= MAX_ATTACHMENTS_COUNT) {
        setError(`Maximum ${MAX_ATTACHMENTS_COUNT} attachments allowed.`);
        break;
      }
      const lowerName = file.name.toLowerCase();
      if (BLOCKED_ATTACHMENT_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
        setError(`Blocked dangerous file extension: ${file.name}`);
        continue;
      }
      if (!(ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(file.type.toLowerCase())) {
        setError(`Unsupported file MIME type (${file.type || "unknown"}) for ${file.name}`);
        continue;
      }
      if (file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) {
        setError(`File ${file.name} exceeds 5 MB per-file limit.`);
        continue;
      }
      const prospectiveTotal = next.reduce((s, a) => s + a.sizeBytes, 0) + file.size;
      if (prospectiveTotal > MAX_TOTAL_ATTACHMENT_BYTES) {
        setError("Total attachment size cannot exceed 10 MB.");
        break;
      }
      next.push({
        filename: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
      });
    }
    setAttachments(next);
    e.target.value = "";
  }

  async function handleComposeSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const ccList = composeForm.ccEmailsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/v1/email/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          toEmail: composeForm.toEmail,
          ccEmails: ccList,
          subject: composeForm.subject,
          bodyText: composeForm.bodyText,
          ...(composeForm.templateId ? { templateId: composeForm.templateId } : {}),
          attachments,
          action: composeForm.action,
          ...(composeForm.action === "SCHEDULE" && composeForm.scheduledAt
            ? { scheduledAt: new Date(composeForm.scheduledAt).toISOString() }
            : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to submit email.");
        return;
      }
      setComposeOpen(false);
      setComposeForm({
        toEmail: "",
        ccEmailsText: "",
        subject: "",
        bodyText: "",
        templateId: "",
        action: "SEND_NOW",
        scheduledAt: "",
      });
      setAttachments([]);
      await refreshMessages(folder, search, activeCompanyId);
      setSelectedId(payload.data.message.id);
      setNotice(
        composeForm.action === "SAVE_DRAFT"
          ? "Email saved to Drafts."
          : composeForm.action === "SCHEDULE"
            ? "Email scheduled for dispatch."
            : `Email dispatched via ${payload.data.providerMode} adapter.`
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveDraft() {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/email/messages/${detail.id}/approve${companyQs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: draftSubject, bodyText: draftBody }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to approve and send email draft.");
        return;
      }
      await Promise.all([refreshMessages(folder, search, activeCompanyId), loadDetail(detail.id)]);
      setNotice("Approved draft and dispatched email.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryFailed() {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/email/messages/${detail.id}/retry${companyQs}`, {
        method: "POST",
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to retry email.");
        return;
      }
      await Promise.all([refreshMessages(folder, search, activeCompanyId), loadDetail(detail.id)]);
      setNotice("Retry dispatched.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDispatchDueQueue() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/email/dispatch-due", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(isSuperAdmin ? { companyId: activeCompanyId } : {}) }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to dispatch scheduled queue.");
        return;
      }
      await refreshMessages(folder, search, activeCompanyId);
      setNotice(
        `Processed ${payload.data.processed} due scheduled email(s): ${payload.data.sent} sent, ${payload.data.suppressed} suppressed.`
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateInbound(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/email/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          kind: "INBOUND",
          ...simForm,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to simulate inbound email.");
        return;
      }
      setSimOpen(false);
      await refreshMessages(folder, search, activeCompanyId);
      setNotice("Simulated inbound email processed — AI reply drafted in Approval Queue.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateDeliveryEvent(
    providerMessageId: string,
    status: "delivered" | "opened" | "clicked" | "bounced" | "failed"
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/email/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          kind: "STATUS",
          providerMessageId,
          status,
          ...(status === "bounced" ? { errorMessage: "Simulated 550 mailbox unavailable bounce" } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to simulate telemetry event.");
        return;
      }
      await Promise.all([
        refreshMessages(folder, search, activeCompanyId),
        detail ? loadDetail(detail.id) : Promise.resolve(),
      ]);
      setNotice(`Simulated '${status}' delivery event.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSeedTemplates() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/email/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SEED_DEFAULTS",
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to seed email templates.");
        return;
      }
      setTemplates(
        payload.data.items.map((t: EmailTemplateItem & { variablesJson?: string[] }) => ({
          ...t,
          variables: t.variables ?? t.variablesJson ?? [],
        }))
      );
      setNotice("Seeded default enterprise email templates.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/email/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          name: tplForm.name,
          purpose: tplForm.purpose,
          subjectTemplate: tplForm.subjectTemplate,
          bodyText: tplForm.bodyText,
          variables: tplForm.variablesText
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
          status: tplForm.status,
          ...(tplForm.triggerEvent.trim() ? { triggerEvent: tplForm.triggerEvent.trim() } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to create email template.");
        return;
      }
      setTplOpen(false);
      setTplForm({
        name: "",
        purpose: "CUSTOM",
        subjectTemplate: "",
        bodyText: "",
        variablesText: "name, company",
        status: "APPROVED",
        triggerEvent: "",
      });
      const listRes = await fetch(`/api/v1/email/templates${companyQs}`, { cache: "no-store" });
      const listJson = await listRes.json();
      if (listRes.ok && listJson.ok) {
        setTemplates(
          listJson.data.items.map((t: EmailTemplateItem & { variablesJson?: string[] }) => ({
            ...t,
            variables: t.variables ?? t.variablesJson ?? [],
          }))
        );
      }
      setNotice("Email template created.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleTemplateStatus(tpl: EmailTemplateItem, nextStatus: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/email/templates/${tpl.id}${companyQs}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update template status.");
        return;
      }
      setTemplates((prev) => prev.map((t) => (t.id === tpl.id ? { ...t, status: nextStatus } : t)));
      setNotice(`Template '${tpl.name}' set to ${nextStatus}.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/email/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          name: campForm.name,
          subject: campForm.subject,
          templateId: campForm.templateId,
          leadStatuses: campForm.selectedStatuses,
          ...(campForm.scheduledAt ? { scheduledAt: new Date(campForm.scheduledAt).toISOString() } : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to create campaign.");
        return;
      }
      setCampOpen(false);
      setCampForm({
        name: "",
        subject: "",
        templateId: templates.find((t) => t.status === "APPROVED")?.id ?? "",
        selectedStatuses: [],
        scheduledAt: "",
      });
      const listRes = await fetch(`/api/v1/email/campaigns${companyQs}`, { cache: "no-store" });
      const listJson = await listRes.json();
      if (listRes.ok && listJson.ok) setCampaigns(listJson.data.items);
      setNotice("Opted-in email campaign created.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCampaignAction(
    campaignId: string,
    action: "LAUNCH" | "PAUSE" | "CANCEL"
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/email/campaigns/${campaignId}${companyQs}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update campaign.");
        return;
      }
      setCampaigns((prev) =>
        prev.map((c) => (c.id === campaignId ? payload.data.campaign : c))
      );
      await refreshMessages(folder, search, activeCompanyId);
      setNotice(`Campaign ${action.toLowerCase()} completed.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddSuppression(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/email/suppressions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          email: supForm.email,
          reason: supForm.reason,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to suppress email.");
        return;
      }
      setSupForm({ email: "", reason: "MANUAL" });
      const listRes = await fetch(`/api/v1/email/suppressions${companyQs}`, { cache: "no-store" });
      const listJson = await listRes.json();
      if (listRes.ok && listJson.ok) setSuppressions(listJson.data.items);
      setNotice("Address added to tenant suppression list.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveSuppression(id: string) {
    setBusy(true);
    setError(null);
    try {
      const sep = companyQs ? `${companyQs}&id=${id}` : `?id=${id}`;
      const res = await fetch(`/api/v1/email/suppressions${sep}`, { method: "DELETE" });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to remove suppression.");
        return;
      }
      setSuppressions((prev) => prev.filter((s) => s.id !== id));
      setNotice("Suppression removed and email opt-in restored.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/email/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          mode: cfgForm.mode,
          provider: cfgForm.provider,
          fromEmail: cfgForm.fromEmail || null,
          fromName: cfgForm.fromName || null,
          replyToEmail: cfgForm.replyToEmail || null,
          smtpHost: cfgForm.smtpHost || null,
          smtpPort: cfgForm.smtpPort ? Number(cfgForm.smtpPort) : null,
          smtpSecure: cfgForm.smtpSecure,
          smtpUser: cfgForm.smtpUser || null,
          ...(cfgForm.smtpPassword ? { smtpPassword: cfgForm.smtpPassword } : {}),
          ...(cfgForm.oauthAccessToken ? { oauthAccessToken: cfgForm.oauthAccessToken } : {}),
          ...(cfgForm.webhookSecret ? { webhookSecret: cfgForm.webhookSecret } : {}),
          trackOpensClicks: cfgForm.trackOpensClicks,
          autoDraftAiReplies: cfgForm.autoDraftAiReplies,
          markConnected: cfgForm.markConnected,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to save email configuration.");
        return;
      }
      setConfig(payload.data.config);
      setCfgForm((prev) => ({
        ...prev,
        smtpPassword: "",
        oauthAccessToken: "",
        webhookSecret: "",
      }));
      setNotice("Email provider configuration saved securely.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTestConnection() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/email/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(isSuperAdmin ? { companyId: activeCompanyId } : {}) }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Connection test failed.");
        return;
      }
      if (payload.data.ok) {
        setNotice(`${payload.data.mode}: ${payload.data.detail}`);
      } else {
        setError(`${payload.data.mode}: ${payload.data.detail}`);
      }
    } finally {
      setBusy(false);
    }
  }

  function renderInterpolated(text: string): string {
    return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => previewVars[k] ?? `{{${k}}}`);
  }

  const approvedTemplates = templates.filter((t) => t.status === "APPROVED");

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Automation & Channels / Email"
        title="Email Automation"
        description="Enterprise mailbox, AI-drafted replies with human approval, templates, opted-in campaigns, and provider integration."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSalesRep && <Badge variant="warning">Assigned CRM Records Only</Badge>}
            <Badge variant={config.status === "CONNECTED" ? "success" : "warning"}>
              {config.mode} · {config.status}
            </Badge>
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Select tenant company"
                className="h-9 w-44 text-xs"
                value={activeCompanyId}
                onChange={(e) => {
                  setActiveCompanyId(e.target.value);
                  setSelectedId(null);
                  void refreshMessages(folder, search, e.target.value);
                }}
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
              size="sm"
              variant="secondary"
              onClick={() => setSimOpen(true)}
            >
              <Bot className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Simulate Inbound
            </Button>
            <Button type="button" size="sm" onClick={() => setComposeOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Compose Email
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner title="Email Operation Error" message={error} />}
      {notice && (
        <div
          role="status"
          className="rounded border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800"
        >
          {notice}
        </div>
      )}

      {/* Workspace Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2">
        {[
          { id: "mailbox" as const, label: "Mailbox & AI Queue", icon: Inbox },
          { id: "templates" as const, label: "Templates", icon: FileText },
          { id: "campaigns" as const, label: "Campaigns", icon: Megaphone },
          { id: "settings" as const, label: "Suppression & Provider", icon: Settings2 },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors",
                active
                  ? "bg-blue-700 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {item.label}
              {item.id === "mailbox" && counts.PENDING_APPROVAL > 0 && (
                <span className="ml-1 rounded-full bg-amber-400 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-950">
                  {counts.PENDING_APPROVAL}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: MAILBOX & AI APPROVAL QUEUE */}
      {tab === "mailbox" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {EMAIL_FOLDER_VALUES.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    setFolder(f);
                    void refreshMessages(f, search, activeCompanyId);
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors",
                    folder === f
                      ? "border-blue-700 bg-blue-50 text-blue-800"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  )}
                >
                  <span>{FOLDER_LABELS[f]}</span>
                  <span className="font-mono text-[11px] tabular-nums text-slate-500">
                    {counts[f] ?? 0}
                  </span>
                </button>
              ))}
            </div>
            {counts.SCHEDULED > 0 && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={handleDispatchDueQueue}
              >
                <Clock className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Process Due Queue
              </Button>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-12">
            {/* Message List */}
            <Panel className="min-w-0 lg:col-span-4 xl:col-span-4">
              <PanelHeader className="border-b border-slate-200">
                <PanelTitle>Messages ({messages.length})</PanelTitle>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Refresh email list"
                  onClick={() => void refreshMessages(folder, search, activeCompanyId)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </PanelHeader>
              <div className="border-b border-slate-200 p-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void refreshMessages(folder, search, activeCompanyId);
                  }}
                  className="flex gap-1.5"
                >
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search subject, recipient, lead..."
                      className="pl-8 text-xs"
                    />
                  </div>
                  <Button type="submit" size="sm" variant="secondary">
                    Go
                  </Button>
                </form>
              </div>
              <div className="max-h-[560px] divide-y divide-slate-200 overflow-y-auto">
                {messages.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      icon={Mail}
                      title="No emails in this folder"
                      description="Compose an email or simulate an inbound customer enquiry."
                    />
                  </div>
                ) : (
                  messages.map((item) => {
                    const active = item.id === selectedId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                        className={cn(
                          "w-full px-4 py-3 text-left transition-colors",
                          active ? "bg-blue-50/80" : "hover:bg-slate-50"
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-slate-900">
                            {item.lead?.fullName ??
                              (item.direction === "INBOUND" ? item.fromEmail : item.toEmail) ??
                              "Unknown Contact"}
                          </span>
                          <Badge variant={statusBadgeVariant(item.status)}>{item.status}</Badge>
                        </div>
                        <p className="mt-0.5 truncate text-xs font-medium text-slate-800">
                          {item.subject ?? "(No subject)"}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          {item.bodyText ?? ""}
                        </p>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-400">
                          <span className="font-mono">
                            {item.direction}
                            {item.isAiGenerated ? " · AI" : ""}
                            {(item.attachments ?? []).length > 0
                              ? ` · ${(item.attachments ?? []).length} file`
                              : ""}
                          </span>
                          <span className="whitespace-nowrap font-mono">
                            {formatTimestamp(item.createdAt)}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </Panel>

            {/* Email Thread & Approval Editor */}
            <Panel className="min-w-0 lg:col-span-8 xl:col-span-5">
              {loadingDetail ? (
                <PanelContent className="p-6 text-xs text-slate-500">
                  Loading email details and conversation thread...
                </PanelContent>
              ) : !detail ? (
                <PanelContent>
                  <EmptyState
                    icon={Mail}
                    title="Select an email message"
                    description="Choose a message from the left list to review thread history, AI drafts, delivery telemetry, or CRM context."
                  />
                </PanelContent>
              ) : (
                <div className="flex flex-col">
                  <PanelHeader className="flex-wrap gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <PanelTitle className="truncate">
                          {detail.subject ?? "(No Subject)"}
                        </PanelTitle>
                        <Badge variant={statusBadgeVariant(detail.status)}>{detail.status}</Badge>
                        {detail.isAiGenerated && (
                          <Badge variant="info">
                            <Bot className="mr-1 h-3 w-3" />
                            AI Drafted
                          </Badge>
                        )}
                      </div>
                      <PanelDescription className="mt-1 font-mono text-[11px]">
                        From: {detail.fromEmail ?? "—"} → To: {detail.toEmail ?? "—"}
                      </PanelDescription>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {detail.status === "FAILED" && detail.retryCount < 3 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={handleRetryFailed}
                        >
                          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                          Retry ({detail.retryCount}/3)
                        </Button>
                      )}
                      {detail.providerMessageId &&
                        detail.direction === "OUTBOUND" &&
                        ["SENT", "DELIVERED", "OPENED"].includes(detail.status) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() =>
                              void handleSimulateDeliveryEvent(
                                detail.providerMessageId!,
                                detail.status === "SENT" ? "delivered" : "opened"
                              )
                            }
                          >
                            Simulate {detail.status === "SENT" ? "Delivered" : "Open"}
                          </Button>
                        )}
                    </div>
                  </PanelHeader>

                  <PanelContent className="space-y-4">
                    {detail.errorMessage && (
                      <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                        Delivery error: {detail.errorMessage}
                      </div>
                    )}

                    {detail.aiSummary && (
                      <div className="rounded border border-blue-200 bg-blue-50/70 p-3 text-xs text-slate-800">
                        <div className="mb-1 flex items-center gap-1.5 font-semibold text-blue-900">
                          <Sparkles className="h-3.5 w-3.5" />
                          AI Conversation Summary
                        </div>
                        <p className="leading-relaxed">{detail.aiSummary}</p>
                      </div>
                    )}

                    {/* Pending AI Approval Gate */}
                    {(detail.status === "PENDING_APPROVAL" || detail.status === "DRAFT") && (
                      <div className="space-y-3 rounded border border-amber-200 bg-amber-50/60 p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-amber-900">
                            Human Review Required Before Dispatch
                          </span>
                          <Badge variant="warning">{detail.status}</Badge>
                        </div>
                        <FormField label="Subject" htmlFor="draft-subj">
                          <Input
                            id="draft-subj"
                            value={draftSubject}
                            onChange={(e) => setDraftSubject(e.target.value)}
                          />
                        </FormField>
                        <FormField label="Email Body" htmlFor="draft-body">
                          <textarea
                            id="draft-body"
                            rows={7}
                            value={draftBody}
                            onChange={(e) => setDraftBody(e.target.value)}
                            className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </FormField>
                        <div className="flex justify-end">
                          <Button type="button" size="sm" disabled={busy} onClick={handleApproveDraft}>
                            <CheckCheck className="mr-1.5 h-3.5 w-3.5" />
                            Approve & Send Email
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Message Body */}
                    {detail.status !== "PENDING_APPROVAL" && detail.status !== "DRAFT" && (
                      <div className="rounded border border-slate-200 bg-white p-3.5">
                        <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                          {detail.bodyText}
                        </p>
                      </div>
                    )}

                    {/* Attachments */}
                    {Array.isArray(detail.attachmentsJson) && detail.attachmentsJson.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          Validated Attachments
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {(detail.attachmentsJson as AttachmentMeta[]).map((att, idx) => (
                            <span
                              key={`${att.filename}-${idx}`}
                              className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-700"
                            >
                              <Paperclip className="h-3 w-3 text-slate-500" />
                              {att.filename} ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Telemetry Timestamps */}
                    <div className="grid grid-cols-2 gap-2 rounded border border-slate-200 bg-slate-50 p-3 text-[11px] sm:grid-cols-4">
                      <div>
                        <span className="block text-slate-500">Delivered</span>
                        <span className="font-mono text-slate-800">
                          {detail.deliveredAt ? formatTimestamp(detail.deliveredAt) : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500">Opened</span>
                        <span className="font-mono text-slate-800">
                          {detail.openedAt ? formatTimestamp(detail.openedAt) : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500">Clicked</span>
                        <span className="font-mono text-slate-800">
                          {detail.clickedAt ? formatTimestamp(detail.clickedAt) : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500">Bounced / Failed</span>
                        <span className="font-mono text-slate-800">
                          {detail.bouncedAt
                            ? formatTimestamp(detail.bouncedAt)
                            : detail.failedAt
                              ? formatTimestamp(detail.failedAt)
                              : "—"}
                        </span>
                      </div>
                    </div>

                    {/* Conversation History */}
                    {detail.conversation && detail.conversation.messages.length > 0 && (
                      <div className="space-y-2 border-t border-slate-200 pt-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          Thread History ({detail.conversation.messages.length})
                        </p>
                        <div className="max-h-56 space-y-2 overflow-y-auto">
                          {detail.conversation.messages.map((m) => (
                            <div
                              key={m.id}
                              onClick={() => setSelectedId(m.id)}
                              className={cn(
                                "cursor-pointer rounded border p-2.5 text-xs transition-colors",
                                m.id === detail.id
                                  ? "border-blue-300 bg-blue-50/70"
                                  : "border-slate-200 bg-white hover:bg-slate-50"
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-[10px] font-semibold text-slate-600">
                                  {m.direction} {m.isAiGenerated ? "· AI" : ""}
                                </span>
                                <Badge variant={statusBadgeVariant(m.status)}>{m.status}</Badge>
                              </div>
                              <p className="mt-1 truncate font-medium text-slate-800">
                                {m.subject ?? "(No subject)"}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </PanelContent>
                </div>
              )}
            </Panel>

            {/* Right Sidebar: CRM Lead Profile */}
            <Panel className="min-w-0 lg:col-span-12 xl:col-span-3">
              <PanelHeader>
                <div>
                  <PanelTitle>CRM Lead Profile</PanelTitle>
                  <PanelDescription>Linked qualification & consent state.</PanelDescription>
                </div>
              </PanelHeader>
              <PanelContent>
                {!detail?.lead ? (
                  <p className="text-xs text-slate-500">
                    Select an email to view synced CRM lead details.
                  </p>
                ) : (
                  <div className="space-y-4 text-xs">
                    <div>
                      <Link
                        href={`/console/crm/leads/${detail.lead.id}`}
                        className="text-sm font-semibold text-blue-700 hover:underline"
                      >
                        {detail.lead.fullName}
                      </Link>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <LeadStatusBadge status={detail.lead.status} />
                        <Badge variant={detail.lead.emailOptIn ? "success" : "danger"}>
                          {detail.lead.emailOptIn ? "EMAIL OPT-IN" : "UNSUBSCRIBED"}
                        </Badge>
                      </div>
                    </div>

                    <dl className="divide-y divide-slate-200">
                      <div className="flex items-start justify-between gap-3 py-2">
                        <dt className="shrink-0 text-slate-500">Assignee</dt>
                        <dd className="text-right text-slate-900">
                          {detail.lead.assignedToUser?.fullName ?? "Unassigned"}
                        </dd>
                      </div>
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
                        <dd className="text-right text-slate-900">
                          {detail.lead.preferredLocation ?? "—"}
                        </dd>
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
                        <dd className="text-right text-slate-900">
                          {detail.lead.purchaseTimeline ?? "—"}
                        </dd>
                      </div>
                    </dl>

                    {detail.lead.customer && (
                      <Link
                        href={`/console/crm/customers/${detail.lead.customer.id}`}
                        className="inline-flex text-xs font-medium text-blue-700 hover:underline"
                      >
                        View Customer: {detail.lead.customer.fullName}
                      </Link>
                    )}
                  </div>
                )}
              </PanelContent>
            </Panel>
          </div>
        </div>
      )}

      {/* TAB 2: EMAIL TEMPLATES */}
      {tab === "templates" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              Transactional & automation email templates supporting variable interpolation, live preview, and approval gating.
            </p>
            {canManageTemplates && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={handleSeedTemplates}
                >
                  Seed Default Templates
                </Button>
                <Button type="button" size="sm" onClick={() => setTplOpen(true)}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  New Template
                </Button>
              </div>
            )}
          </div>

          {templates.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No email templates yet"
              description="Seed the 8 standard real-estate workflow templates or create a custom template."
            />
          ) : (
            <DataTableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Template</TableHeaderCell>
                    <TableHeaderCell>Purpose</TableHeaderCell>
                    <TableHeaderCell>Subject Template</TableHeaderCell>
                    <TableHeaderCell>Trigger</TableHeaderCell>
                    <TableHeaderCell>Status</TableHeaderCell>
                    <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {templates.map((tpl) => (
                    <TableRow key={tpl.id}>
                      <TableCell className="font-mono font-medium text-slate-900">
                        {tpl.name}
                      </TableCell>
                      <TableCell>{tpl.purpose}</TableCell>
                      <TableCell className="max-w-xs truncate text-slate-600">
                        {tpl.subjectTemplate}
                      </TableCell>
                      <TableCell className="font-mono text-[11px] text-slate-500">
                        {tpl.triggerEvent ?? "—"}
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
                      <TableCell className="text-right">
                        <div className="inline-flex flex-wrap gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setPreviewTpl(tpl)}
                          >
                            <Eye className="mr-1 h-3.5 w-3.5" />
                            Preview
                          </Button>
                          {canManageTemplates && tpl.status !== "APPROVED" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => void handleToggleTemplateStatus(tpl, "APPROVED")}
                            >
                              Approve
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </DataTableContainer>
          )}
        </div>
      )}

      {/* TAB 3: CAMPAIGNS */}
      {tab === "campaigns" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              Targeted email campaigns sent strictly to opted-in CRM leads outside the suppression list.
            </p>
            {canManageTemplates && (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setCampForm((prev) => ({
                    ...prev,
                    templateId: approvedTemplates[0]?.id ?? "",
                  }));
                  setCampOpen(true);
                }}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Create Campaign
              </Button>
            )}
          </div>

          {campaigns.length === 0 ? (
            <EmptyState
              icon={Megaphone}
              title="No email campaigns configured"
              description="Create a segmented campaign backed by an approved template."
            />
          ) : (
            <DataTableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Campaign</TableHeaderCell>
                    <TableHeaderCell>Template</TableHeaderCell>
                    <TableHeaderCell>Status</TableHeaderCell>
                    <TableHeaderCell>Eligible / Sent / Failed</TableHeaderCell>
                    <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {campaigns.map((camp) => (
                    <TableRow key={camp.id}>
                      <TableCell>
                        <div className="font-medium text-slate-900">{camp.name}</div>
                        <div className="text-[11px] text-slate-500">{camp.subject}</div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{camp.template.name}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            camp.status === "COMPLETED"
                              ? "success"
                              : camp.status === "CANCELLED"
                                ? "danger"
                                : "warning"
                          }
                        >
                          {camp.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {camp.totalRecipients} / {camp.sentCount} / {camp.failedCount}
                      </TableCell>
                      <TableCell className="text-right">
                        {canManageTemplates &&
                          ["DRAFT", "SCHEDULED", "PAUSED"].includes(camp.status) && (
                            <div className="inline-flex gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                disabled={busy}
                                onClick={() => void handleCampaignAction(camp.id, "LAUNCH")}
                              >
                                Send Now
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => void handleCampaignAction(camp.id, "CANCEL")}
                              >
                                Cancel
                              </Button>
                            </div>
                          )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </DataTableContainer>
          )}
        </div>
      )}

      {/* TAB 4: SUPPRESSION LIST & PROVIDER CONFIGURATION */}
      {tab === "settings" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Panel className="min-w-0 lg:col-span-7">
            <PanelHeader>
              <div>
                <PanelTitle>Email Provider & Credentials</PanelTitle>
                <PanelDescription>
                  Credentials are encrypted at rest with AES-256-GCM and masked in all API responses.
                </PanelDescription>
              </div>
              <Badge variant={config.status === "CONNECTED" ? "success" : "warning"}>
                {config.status}
              </Badge>
            </PanelHeader>
            <PanelContent>
              {!canManageIntegrations ? (
                <p className="text-xs text-slate-600">
                  Only Company Owners, Admins, or Super Admins can edit provider credentials. Current mode: {config.mode}.
                </p>
              ) : (
                <form onSubmit={handleSaveConfig} className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField label="Provider Mode" htmlFor="em-mode">
                      <Select
                        id="em-mode"
                        value={cfgForm.mode}
                        onChange={(e) => setCfgForm({ ...cfgForm, mode: e.target.value })}
                      >
                        {EMAIL_PROVIDER_MODE_VALUES.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField label="Provider Label" htmlFor="em-prov">
                      <Input
                        id="em-prov"
                        value={cfgForm.provider}
                        onChange={(e) => setCfgForm({ ...cfgForm, provider: e.target.value })}
                      />
                    </FormField>
                    <FormField label="From Email" htmlFor="em-from">
                      <Input
                        id="em-from"
                        type="email"
                        value={cfgForm.fromEmail}
                        onChange={(e) => setCfgForm({ ...cfgForm, fromEmail: e.target.value })}
                      />
                    </FormField>
                    <FormField label="From Display Name" htmlFor="em-fname">
                      <Input
                        id="em-fname"
                        value={cfgForm.fromName}
                        onChange={(e) => setCfgForm({ ...cfgForm, fromName: e.target.value })}
                      />
                    </FormField>

                    {cfgForm.mode === "SMTP" && (
                      <>
                        <FormField label="SMTP Host" htmlFor="em-host">
                          <Input
                            id="em-host"
                            value={cfgForm.smtpHost}
                            onChange={(e) => setCfgForm({ ...cfgForm, smtpHost: e.target.value })}
                            placeholder="smtp.example.com"
                          />
                        </FormField>
                        <FormField label="SMTP Port" htmlFor="em-port">
                          <Input
                            id="em-port"
                            type="number"
                            value={cfgForm.smtpPort}
                            onChange={(e) => setCfgForm({ ...cfgForm, smtpPort: e.target.value })}
                          />
                        </FormField>
                        <FormField label="SMTP Username" htmlFor="em-user">
                          <Input
                            id="em-user"
                            value={cfgForm.smtpUser}
                            onChange={(e) => setCfgForm({ ...cfgForm, smtpUser: e.target.value })}
                          />
                        </FormField>
                        <FormField label="SMTP Password" htmlFor="em-pass">
                          <Input
                            id="em-pass"
                            type="password"
                            value={cfgForm.smtpPassword}
                            onChange={(e) =>
                              setCfgForm({ ...cfgForm, smtpPassword: e.target.value })
                            }
                            placeholder={
                              config.hasSmtpPassword ? "Stored encrypted (leave blank)" : "Enter password"
                            }
                          />
                        </FormField>
                      </>
                    )}

                    {(cfgForm.mode === "GMAIL_API" || cfgForm.mode === "MICROSOFT_GRAPH") && (
                      <FormField label="OAuth Access Token" htmlFor="em-oauth">
                        <Input
                          id="em-oauth"
                          type="password"
                          value={cfgForm.oauthAccessToken}
                          onChange={(e) =>
                            setCfgForm({ ...cfgForm, oauthAccessToken: e.target.value })
                          }
                          placeholder={
                            config.hasOauthToken ? "Stored encrypted (leave blank)" : "Paste OAuth token"
                          }
                        />
                      </FormField>
                    )}

                    <FormField label="Webhook Signing Secret" htmlFor="em-whsec">
                      <Input
                        id="em-whsec"
                        type="password"
                        value={cfgForm.webhookSecret}
                        onChange={(e) =>
                          setCfgForm({ ...cfgForm, webhookSecret: e.target.value })
                        }
                        placeholder={
                          config.hasWebhookSecret
                            ? "Stored encrypted (leave blank)"
                            : "HMAC-SHA256 secret"
                        }
                      />
                    </FormField>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-3">
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={cfgForm.autoDraftAiReplies}
                        onChange={(e) =>
                          setCfgForm({ ...cfgForm, autoDraftAiReplies: e.target.checked })
                        }
                      />
                      Auto-draft AI replies (approval gated)
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={cfgForm.trackOpensClicks}
                        onChange={(e) =>
                          setCfgForm({ ...cfgForm, trackOpensClicks: e.target.checked })
                        }
                      />
                      Enable open/click telemetry
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={cfgForm.markConnected}
                        onChange={(e) =>
                          setCfgForm({ ...cfgForm, markConnected: e.target.checked })
                        }
                      />
                      Mark integration CONNECTED
                    </label>
                  </div>

                  <div className="flex flex-wrap justify-between gap-2 pt-2">
                    <div className="font-mono text-[11px] text-slate-500">
                      Webhook Path: /api/v1/webhooks/email
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={handleTestConnection}
                      >
                        Test Connection
                      </Button>
                      <Button type="submit" size="sm" disabled={busy}>
                        Save Configuration
                      </Button>
                    </div>
                  </div>
                </form>
              )}
            </PanelContent>
          </Panel>

          {/* Suppression List */}
          <Panel className="min-w-0 lg:col-span-5">
            <PanelHeader>
              <div>
                <PanelTitle>Suppression & Unsubscribe List</PanelTitle>
                <PanelDescription>
                  Auto-populated from hard bounces and one-click unsubscribe links.
                </PanelDescription>
              </div>
              <Ban className="h-4 w-4 text-slate-400" />
            </PanelHeader>
            <PanelContent className="space-y-4">
              <form onSubmit={handleAddSuppression} className="flex flex-wrap gap-2">
                <Input
                  type="email"
                  required
                  value={supForm.email}
                  onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
                  placeholder="suppress@example.com"
                  className="flex-1 text-xs"
                />
                <Select
                  value={supForm.reason}
                  onChange={(e) => setSupForm({ ...supForm, reason: e.target.value })}
                  className="w-36 text-xs"
                >
                  {EMAIL_SUPPRESSION_REASON_VALUES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
                <Button type="submit" size="sm" disabled={busy}>
                  Suppress
                </Button>
              </form>

              <div className="max-h-72 divide-y divide-slate-200 overflow-y-auto rounded border border-slate-200">
                {suppressions.length === 0 ? (
                  <p className="p-4 text-center text-xs text-slate-500">
                    No suppressed recipients.
                  </p>
                ) : (
                  suppressions.map((sup) => (
                    <div
                      key={sup.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-mono text-slate-900">{sup.email}</div>
                        <div className="text-[11px] text-slate-500">
                          {sup.reason} · {sup.source ?? "system"}
                        </div>
                      </div>
                      {canManageIntegrations && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void handleRemoveSuppression(sup.id)}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </PanelContent>
          </Panel>
        </div>
      )}

      {/* COMPOSE DIALOG */}
      <Dialog open={composeOpen} onOpenChange={setComposeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Compose Enterprise Email</DialogTitle>
            <DialogDescription>
              Enforces tenant suppression checks, header injection protection, and validated attachments (max 5 MB/file).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleComposeSubmit} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="To Email" htmlFor="cmp-to" required>
                <Input
                  id="cmp-to"
                  type="email"
                  required
                  value={composeForm.toEmail}
                  onChange={(e) => setComposeForm({ ...composeForm, toEmail: e.target.value })}
                  placeholder="buyer@example.com"
                />
              </FormField>
              <FormField label="CC (comma separated)" htmlFor="cmp-cc">
                <Input
                  id="cmp-cc"
                  value={composeForm.ccEmailsText}
                  onChange={(e) =>
                    setComposeForm({ ...composeForm, ccEmailsText: e.target.value })
                  }
                />
              </FormField>
            </div>

            {approvedTemplates.length > 0 && (
              <FormField label="Load Approved Template (optional)" htmlFor="cmp-tpl">
                <Select
                  id="cmp-tpl"
                  value={composeForm.templateId}
                  onChange={(e) => {
                    const tpl = approvedTemplates.find((t) => t.id === e.target.value);
                    setComposeForm((prev) => ({
                      ...prev,
                      templateId: e.target.value,
                      ...(tpl
                        ? { subject: tpl.subjectTemplate, bodyText: tpl.bodyText }
                        : {}),
                    }));
                  }}
                >
                  <option value="">Custom Email</option>
                  {approvedTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.purpose})
                    </option>
                  ))}
                </Select>
              </FormField>
            )}

            <FormField label="Subject" htmlFor="cmp-subj" required>
              <Input
                id="cmp-subj"
                required
                value={composeForm.subject}
                onChange={(e) => setComposeForm({ ...composeForm, subject: e.target.value })}
              />
            </FormField>

            <FormField label="Body" htmlFor="cmp-body" required>
              <textarea
                id="cmp-body"
                required
                rows={6}
                value={composeForm.bodyText}
                onChange={(e) => setComposeForm({ ...composeForm, bodyText: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </FormField>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700" htmlFor="cmp-att">
                Attachments (PDF, PNG, JPEG, TXT, CSV, DOCX, XLSX · max 5 MB/file)
              </label>
              <Input id="cmp-att" type="file" onChange={handleAttachmentPick} />
              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {attachments.map((att, idx) => (
                    <Badge key={`${att.filename}-${idx}`} variant="neutral">
                      {att.filename} ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Dispatch Mode" htmlFor="cmp-action">
                <Select
                  id="cmp-action"
                  value={composeForm.action}
                  onChange={(e) =>
                    setComposeForm({
                      ...composeForm,
                      action: e.target.value as "SEND_NOW" | "SAVE_DRAFT" | "SCHEDULE",
                    })
                  }
                >
                  <option value="SEND_NOW">Send Now</option>
                  <option value="SAVE_DRAFT">Save as Draft</option>
                  <option value="SCHEDULE">Schedule Later</option>
                </Select>
              </FormField>
              {composeForm.action === "SCHEDULE" && (
                <FormField label="Scheduled Date & Time" htmlFor="cmp-sched" required>
                  <Input
                    id="cmp-sched"
                    type="datetime-local"
                    required
                    value={composeForm.scheduledAt}
                    onChange={(e) =>
                      setComposeForm({ ...composeForm, scheduledAt: e.target.value })
                    }
                  />
                </FormField>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setComposeOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                <Send className="mr-1.5 h-3.5 w-3.5" />
                {composeForm.action === "SAVE_DRAFT"
                  ? "Save Draft"
                  : composeForm.action === "SCHEDULE"
                    ? "Schedule Email"
                    : "Send Email"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* SIMULATE INBOUND DIALOG */}
      <Dialog open={simOpen} onOpenChange={setSimOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Simulate Inbound Email Enquiry</DialogTitle>
            <DialogDescription>
              Tests CRM deduplication, LangGraph requirement extraction, thread summarization, and human-approval AI drafting.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSimulateInbound} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="From Email" htmlFor="sim-email" required>
                <Input
                  id="sim-email"
                  type="email"
                  required
                  value={simForm.fromEmail}
                  onChange={(e) => setSimForm({ ...simForm, fromEmail: e.target.value })}
                />
              </FormField>
              <FormField label="Sender Name" htmlFor="sim-name">
                <Input
                  id="sim-name"
                  value={simForm.fromName}
                  onChange={(e) => setSimForm({ ...simForm, fromName: e.target.value })}
                />
              </FormField>
            </div>
            <FormField label="Subject" htmlFor="sim-subj" required>
              <Input
                id="sim-subj"
                required
                value={simForm.subject}
                onChange={(e) => setSimForm({ ...simForm, subject: e.target.value })}
              />
            </FormField>
            <FormField label="Email Body" htmlFor="sim-body" required>
              <textarea
                id="sim-body"
                rows={5}
                required
                value={simForm.bodyText}
                onChange={(e) => setSimForm({ ...simForm, bodyText: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setSimOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                <ShieldAlert className="mr-1.5 h-3.5 w-3.5" />
                Run Inbound + AI Draft
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* CREATE TEMPLATE DIALOG */}
      <Dialog open={tplOpen} onOpenChange={setTplOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Email Template</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateTemplate} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Slug Name" htmlFor="etpl-name" required>
                <Input
                  id="etpl-name"
                  required
                  value={tplForm.name}
                  onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })}
                  placeholder="villa_launch_invite"
                />
              </FormField>
              <FormField label="Purpose" htmlFor="etpl-purp">
                <Select
                  id="etpl-purp"
                  value={tplForm.purpose}
                  onChange={(e) => setTplForm({ ...tplForm, purpose: e.target.value })}
                >
                  {EMAIL_TEMPLATE_PURPOSE_VALUES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <FormField label="Subject Template" htmlFor="etpl-subj" required>
              <Input
                id="etpl-subj"
                required
                value={tplForm.subjectTemplate}
                onChange={(e) => setTplForm({ ...tplForm, subjectTemplate: e.target.value })}
              />
            </FormField>
            <FormField label="Body Text" htmlFor="etpl-body" required>
              <textarea
                id="etpl-body"
                rows={5}
                required
                value={tplForm.bodyText}
                onChange={(e) => setTplForm({ ...tplForm, bodyText: e.target.value })}
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Status" htmlFor="etpl-stat">
                <Select
                  id="etpl-stat"
                  value={tplForm.status}
                  onChange={(e) => setTplForm({ ...tplForm, status: e.target.value })}
                >
                  {EMAIL_TEMPLATE_STATUS_VALUES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Trigger Event (optional)" htmlFor="etpl-trig">
                <Input
                  id="etpl-trig"
                  value={tplForm.triggerEvent}
                  onChange={(e) => setTplForm({ ...tplForm, triggerEvent: e.target.value })}
                  placeholder="lead.qualified"
                />
              </FormField>
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setTplOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Save Template
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* PREVIEW TEMPLATE DIALOG */}
      <Dialog open={Boolean(previewTpl)} onOpenChange={(o) => !o && setPreviewTpl(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Template Preview: {previewTpl?.name}</DialogTitle>
            <DialogDescription>Rendered with sample CRM variables.</DialogDescription>
          </DialogHeader>
          {previewTpl && (
            <div className="space-y-3 text-xs">
              <div className="grid gap-2 sm:grid-cols-2">
                {previewTpl.variables.map((v) => (
                  <FormField key={v} label={`{{${v}}}`} htmlFor={`pv-${v}`}>
                    <Input
                      id={`pv-${v}`}
                      value={previewVars[v] ?? ""}
                      onChange={(e) =>
                        setPreviewVars((prev) => ({ ...prev, [v]: e.target.value }))
                      }
                    />
                  </FormField>
                ))}
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-3">
                <div className="font-semibold text-slate-900">
                  Subject: {renderInterpolated(previewTpl.subjectTemplate)}
                </div>
                <pre className="mt-2 whitespace-pre-wrap font-sans leading-relaxed text-slate-700">
                  {renderInterpolated(previewTpl.bodyText)}
                </pre>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* CREATE CAMPAIGN DIALOG */}
      <Dialog open={campOpen} onOpenChange={setCampOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Opted-In Email Campaign</DialogTitle>
            <DialogDescription>
              Automatically filters out unsubscribed leads and suppressed email addresses.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateCampaign} className="space-y-3">
            <FormField label="Campaign Name" htmlFor="ec-name" required>
              <Input
                id="ec-name"
                required
                value={campForm.name}
                onChange={(e) => setCampForm({ ...campForm, name: e.target.value })}
                placeholder="Whitefield Q1 Villa Showcase"
              />
            </FormField>
            <FormField label="Email Subject" htmlFor="ec-subj" required>
              <Input
                id="ec-subj"
                required
                value={campForm.subject}
                onChange={(e) => setCampForm({ ...campForm, subject: e.target.value })}
                placeholder="Exclusive Residences in {{location}} — {{company}}"
              />
            </FormField>
            <FormField label="Approved Template" htmlFor="ec-tpl" required>
              <Select
                id="ec-tpl"
                required
                value={campForm.templateId}
                onChange={(e) => setCampForm({ ...campForm, templateId: e.target.value })}
              >
                <option value="">Select approved template...</option>
                {approvedTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.purpose})
                  </option>
                ))}
              </Select>
            </FormField>
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700">
                Segment by Lead Status (leave empty for all opted-in leads)
              </span>
              <div className="flex flex-wrap gap-2">
                {LEAD_STATUS_VALUES.map((st) => {
                  const checked = campForm.selectedStatuses.includes(st);
                  return (
                    <label key={st} className="inline-flex items-center gap-1 text-[11px]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setCampForm((prev) => ({
                            ...prev,
                            selectedStatuses: e.target.checked
                              ? [...prev.selectedStatuses, st]
                              : prev.selectedStatuses.filter((x) => x !== st),
                          }));
                        }}
                      />
                      {st}
                    </label>
                  );
                })}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setCampOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !campForm.templateId}>
                Create Campaign
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
