"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Ban,
  Bot,
  CheckCircle2,
  History,
  Languages,
  Lock,
  MicOff,
  PhoneCall,
  PhoneForwarded,
  PhoneIncoming,
  PhoneOutgoing,
  Search,
  ShieldAlert,
  VolumeX,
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
import { LeadStatusBadge } from "@/components/crm/crm-badges";
import { cn, formatTimestamp } from "@/lib/utils";
import {
  DATE_PRESET_VALUES,
  VOICE_CALL_DIRECTION_VALUES,
  VOICE_CALL_STATUS_VALUES,
  VOICE_DND_SCOPE_VALUES,
  VOICE_LANGUAGE_VALUES,
  VOICE_PROVIDER_MODE_VALUES,
} from "@/lib/voice-constants";

type VoiceTab = "dashboard" | "simulator" | "history" | "settings" | "provider";

interface VoiceDashboardData {
  range: { preset: string; start: string; end: string; label: string };
  provider: VoiceProviderConfigState;
  metrics: {
    totalCalls: number;
    answeredCalls: number;
    missedCalls: number;
    failedCalls: number;
    totalDurationSeconds: number;
    avgDurationSeconds: number;
    qualifiedLeads: number;
    convertedLeadsFromVoice: number;
    conversionRate: number;
    inboundCalls: number;
    outboundCalls: number;
    handoverCount: number;
  };
}

interface VoiceProviderConfigState {
  configured: boolean;
  status: string;
  provider: string;
  mode: string;
  callerIdNumber: string | null;
  apiEndpoint: string | null;
  hasApiKey: boolean;
  hasWebhookSecret: boolean;
  externalProvidersDisabled: boolean;
  lastSyncedAt: string | null;
}

interface VoiceCallListItem {
  id: string;
  direction: string;
  status: string;
  providerMode: string;
  fromNumber: string | null;
  toNumber: string | null;
  language: string;
  activeLanguage: string;
  durationSeconds: number;
  qualifiedFromCall: boolean;
  handoverStatus: string;
  handoverReason: string | null;
  consentRecorded: boolean;
  aiSummary: string | null;
  createdAt: string;
  lead: {
    id: string;
    fullName: string;
    phone: string | null;
    status: string;
    voiceOptIn: boolean;
  } | null;
  assignedToUser: { id: string; fullName: string; role: string } | null;
}

interface VoiceCallDetailData extends VoiceCallListItem {
  customerClaimedDataJson: Record<string, unknown>;
  verifiedCrmDataJson: Record<string, unknown>;
  hasRecording: boolean;
  recordingRetentionUntil: string | null;
  turns: Array<{
    id: string;
    turnIndex: number;
    speaker: string;
    language: string;
    utteranceText: string;
    wasInterrupted: boolean;
    wasSilenceTimeout: boolean;
    createdAt: string;
  }>;
  recommendedProperties: Array<{
    id: string;
    title: string;
    location: string;
    propertyType: string;
    bhk: number | null;
    price: string | number | null;
    status: string;
  }>;
}

interface VoiceAgentSettingsState {
  agentName: string;
  personality: string;
  language: string;
  greetingEn: string;
  greetingTa: string;
  instructions: string;
  businessInfo: string;
  workingHours: { enabled: boolean; startHour: number; endHour: number; weekdays: number[] };
  callingSchedule: { enabled: boolean; startHour: number; endHour: number; weekdays: number[] };
  escalationRules: {
    autoEscalateOnNegotiation?: boolean;
    autoEscalateOnLegalQuery?: boolean;
    autoEscalateOnExplicitRequest?: boolean;
  };
  maxCallDurationSec: number;
  dailyCallLimit: number;
  outboundCooldownMinutes: number;
  silenceMaxRetries: number;
  recordingEnabled: boolean;
  recordingRetentionDays: number;
  timezone: string;
  companyName: string;
}

interface EligibleLeadItem {
  id: string;
  fullName: string;
  phone: string | null;
  status: string;
  voiceOptIn: boolean;
  voiceConsentSource: string | null;
  voiceConsentRecordedAt: string | null;
}

interface VoiceOptOutItem {
  id: string;
  phone: string;
  reason: string;
  source: string;
  evidence: string | null;
  createdAt: string;
}

interface EmergencyControlState {
  outboundCallingDisabled: boolean;
  allVoiceCallingDisabled: boolean;
  envEmergencyLocked: boolean;
  reason: string | null;
  updatedAt: string | null;
}

interface GlobalDndItem {
  id: string;
  phone: string;
  reason: string;
  source: string;
  createdAt: string;
}

interface VoiceWorkspaceProps {
  initialDashboard: VoiceDashboardData;
  initialCalls: VoiceCallListItem[];
  initialAgentSettings: VoiceAgentSettingsState;
  initialProviderConfig: VoiceProviderConfigState;
  initialOptOuts: VoiceOptOutItem[];
  initialLeads: EligibleLeadItem[];
  initialEmergencyControl: EmergencyControlState;
  initialGlobalDnds: GlobalDndItem[];
  companyId: string;
  isSuperAdmin: boolean;
  isSalesRep: boolean;
  canManageIntegrations: boolean;
  canManageVoiceAgent: boolean;
  tenantOptions: Array<{ id: string; name: string }>;
}

function callStatusVariant(status: string): "success" | "warning" | "danger" | "info" | "neutral" {
  switch (status) {
    case "ANSWERED":
    case "COMPLETED":
      return "success";
    case "IN_PROGRESS":
    case "INITIATED":
      return "info";
    case "NO_ANSWER":
    case "BUSY":
      return "warning";
    case "FAILED":
      return "danger";
    default:
      return "neutral";
  }
}

function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function VoiceWorkspace({
  initialDashboard,
  initialCalls,
  initialAgentSettings,
  initialProviderConfig,
  initialOptOuts,
  initialLeads,
  initialEmergencyControl,
  initialGlobalDnds,
  companyId,
  isSuperAdmin,
  isSalesRep,
  canManageIntegrations,
  canManageVoiceAgent,
  tenantOptions,
}: VoiceWorkspaceProps) {
  const [tab, setTab] = React.useState<VoiceTab>("dashboard");
  const [activeCompanyId, setActiveCompanyId] = React.useState(companyId);
  const [dashboard, setDashboard] = React.useState(initialDashboard);
  const [preset, setPreset] = React.useState(initialDashboard.range.preset || "30d");

  const [calls, setCalls] = React.useState(initialCalls);
  const [selectedCallId, setSelectedCallId] = React.useState<string | null>(
    initialCalls[0]?.id ?? null
  );
  const [activeCall, setActiveCall] = React.useState<VoiceCallDetailData | null>(null);
  const [agentSettings, setAgentSettings] = React.useState(initialAgentSettings);
  const [providerConfig, setProviderConfig] = React.useState(initialProviderConfig);
  const [optOuts, setOptOuts] = React.useState(initialOptOuts);
  const [leads, setLeads] = React.useState(initialLeads);
  const [emergencyControl, setEmergencyControl] = React.useState(initialEmergencyControl);
  const [globalDnds, setGlobalDnds] = React.useState(initialGlobalDnds);

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // History filters
  const [filterDir, setFilterDir] = React.useState("");
  const [filterStatus, setFilterStatus] = React.useState("");
  const [filterLang, setFilterLang] = React.useState("");
  const [searchTerm, setSearchTerm] = React.useState("");

  // Interactive turn inputs
  const [utteranceInput, setUtteranceInput] = React.useState("");
  const [turnLang, setTurnLang] = React.useState<"en" | "ta">("en");
  const [recordingVaultInfo, setRecordingVaultInfo] = React.useState<string | null>(null);

  // Modals
  const [inboundOpen, setInboundOpen] = React.useState(false);
  const [inboundForm, setInboundForm] = React.useState({
    fromNumber: "+919840011223",
    language: "en" as "en" | "ta",
    initialUtterance:
      "Hello, I am looking to buy a 3 BHK villa in Whitefield under 1.6 Cr within 3 months.",
    recordingConsentGranted: false,
    recordingConsentEvidence: "",
  });

  const [outboundOpen, setOutboundOpen] = React.useState(false);
  const [outboundForm, setOutboundForm] = React.useState({
    leadId: initialLeads[0]?.id ?? "",
    language: "en" as "en" | "ta",
    recordingConsentGranted: false,
    recordingConsentEvidence: "",
  });

  const [consentModalLeadId, setConsentModalLeadId] = React.useState<string | null>(null);
  const [consentForm, setConsentForm] = React.useState({
    optIn: true,
    source: "web_enquiry_form",
    evidence: "Consent checkbox verified ref #FORM-2026",
  });

  const [optOutForm, setOptOutForm] = React.useState({
    phone: "",
    reason: "TENANT_DND",
    evidence: "Manual console DND request",
  });

  const [globalDndForm, setGlobalDndForm] = React.useState({
    phone: "",
    reason: "GLOBAL_DND",
  });

  const [providerForm, setProviderForm] = React.useState({
    mode: initialProviderConfig.mode,
    provider: initialProviderConfig.provider,
    callerIdNumber: initialProviderConfig.callerIdNumber ?? "+918040001000",
    apiKey: "",
    webhookSecret: "",
    markConnected: true,
  });

  const companyQs = isSuperAdmin ? `?companyId=${encodeURIComponent(activeCompanyId)}` : "";

  const loadCallDetail = React.useCallback(
    async (callId: string | null) => {
      setRecordingVaultInfo(null);
      if (!callId) {
        setActiveCall(null);
        return;
      }
      const res = await fetch(`/api/v1/voice/calls/${callId}${companyQs}`, { cache: "no-store" });
      const payload = await res.json();
      if (res.ok && payload.ok) {
        const detail = payload.data.call as VoiceCallDetailData;
        setActiveCall(detail);
        setTurnLang(detail.activeLanguage === "ta" ? "ta" : "en");
      }
    },
    [companyQs]
  );

  React.useEffect(() => {
    void loadCallDetail(selectedCallId);
  }, [selectedCallId, loadCallDetail]);

  async function refreshDashboard(targetPreset = preset, targetCompany = activeCompanyId) {
    const params = new URLSearchParams({ preset: targetPreset });
    if (isSuperAdmin) params.set("companyId", targetCompany);
    const res = await fetch(`/api/v1/voice/dashboard?${params.toString()}`, { cache: "no-store" });
    const payload = await res.json();
    if (res.ok && payload.ok) setDashboard(payload.data);
  }

  async function refreshCalls(targetCompany = activeCompanyId) {
    const params = new URLSearchParams({ page: "1", pageSize: "25" });
    if (isSuperAdmin) params.set("companyId", targetCompany);
    if (filterDir) params.set("direction", filterDir);
    if (filterStatus) params.set("status", filterStatus);
    if (filterLang) params.set("language", filterLang);
    if (searchTerm.trim()) params.set("search", searchTerm.trim());

    const res = await fetch(`/api/v1/voice/calls?${params.toString()}`, { cache: "no-store" });
    const payload = await res.json();
    if (res.ok && payload.ok) {
      setCalls(payload.data.items);
    }
  }

  async function handleSimulateInbound(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/voice/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          ...inboundForm,
          ...(inboundForm.recordingConsentGranted
            ? { recordingConsentEvidence: inboundForm.recordingConsentEvidence }
            : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to simulate inbound call.");
        return;
      }
      setInboundOpen(false);
      const created = payload.data.call as VoiceCallDetailData;
      setSelectedCallId(created.id);
      setActiveCall(created);
      setTab("simulator");
      await Promise.all([refreshCalls(), refreshDashboard()]);
      setNotice("Simulated inbound AI voice call created and linked to CRM.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStartOutboundCall(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/voice/calls/outbound", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          leadId: outboundForm.leadId,
          language: outboundForm.language,
          recordingConsentGranted: outboundForm.recordingConsentGranted,
          ...(outboundForm.recordingConsentGranted
            ? { recordingConsentEvidence: outboundForm.recordingConsentEvidence }
            : {}),
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Outbound call blocked by compliance policy.");
        return;
      }
      setOutboundOpen(false);
      setSelectedCallId(payload.data.call.id);
      setTab("simulator");
      await Promise.all([
        loadCallDetail(payload.data.call.id),
        refreshCalls(),
        refreshDashboard(),
      ]);
      setNotice("Simulated outbound call initiated after consent, DND & schedule checks.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendVoiceTurn(
    turnEvent: "SPEECH" | "INTERRUPTION" | "SILENCE",
    endCall = false
  ) {
    if (!activeCall) return;
    if (turnEvent !== "SILENCE" && !utteranceInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/voice/calls/${activeCall.id}/turn${companyQs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turnEvent,
          utteranceText: turnEvent === "SILENCE" ? "" : utteranceInput.trim(),
          language: turnLang,
          durationDeltaSeconds: 22,
          endCall,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to process voice turn.");
        return;
      }
      const updated = payload.data.call as VoiceCallDetailData;
      setActiveCall(updated);
      setTurnLang(updated.activeLanguage === "ta" ? "ta" : "en");
      if (turnEvent !== "SILENCE") setUtteranceInput("");
      await Promise.all([refreshCalls(), refreshDashboard()]);
    } finally {
      setBusy(false);
    }
  }

  async function handleHandover() {
    if (!activeCall) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/voice/calls/${activeCall.id}/handover${companyQs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "Agent triggered human advisor callback",
          preferLiveTransfer: false,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Handover request failed.");
        return;
      }
      await Promise.all([loadCallDetail(activeCall.id), refreshCalls(), refreshDashboard()]);
      setNotice(payload.data.transfer?.detail ?? "Human callback scheduled in CRM.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckRecordingAccess() {
    if (!activeCall) return;
    setBusy(true);
    setError(null);
    setRecordingVaultInfo(null);
    try {
      const res = await fetch(`/api/v1/voice/calls/${activeCall.id}/recording${companyQs}`, {
        cache: "no-store",
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Recording access denied or unavailable.");
        return;
      }
      setRecordingVaultInfo(
        `Private Descriptor: ${payload.data.recording.privateMediaDescriptor} (Retention until ${formatTimestamp(payload.data.recording.retentionUntil)})`
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleGrantConsentSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!consentModalLeadId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/voice/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          leadId: consentModalLeadId,
          ...consentForm,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update voice consent.");
        return;
      }
      setLeads((prev) =>
        prev.map((l) =>
          l.id === consentModalLeadId
            ? {
                ...l,
                voiceOptIn: consentForm.optIn,
                voiceConsentSource: consentForm.source,
                voiceConsentRecordedAt: new Date().toISOString(),
              }
            : l
        )
      );
      setConsentModalLeadId(null);
      setNotice(
        consentForm.optIn
          ? "Explicit voice consent and evidence recorded."
          : "Lead opted out of outbound voice calling."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAgentSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/voice/agent-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          ...agentSettings,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to save voice agent settings.");
        return;
      }
      setNotice("Voice agent settings saved.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveProviderConfig(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/voice/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          mode: providerForm.mode,
          provider: providerForm.provider,
          callerIdNumber: providerForm.callerIdNumber || null,
          ...(providerForm.apiKey ? { apiKey: providerForm.apiKey } : {}),
          ...(providerForm.webhookSecret ? { webhookSecret: providerForm.webhookSecret } : {}),
          markConnected: providerForm.markConnected,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update voice provider config.");
        return;
      }
      setProviderConfig(payload.data.config);
      setProviderForm((prev) => ({ ...prev, apiKey: "", webhookSecret: "" }));
      setNotice("Voice provider settings saved cleanly.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddOptOut(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/voice/opt-outs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId: activeCompanyId } : {}),
          ...optOutForm,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to add tenant DND entry.");
        return;
      }
      setOptOutForm({ phone: "", reason: "TENANT_DND", evidence: "Manual console DND request" });
      const listRes = await fetch(`/api/v1/voice/opt-outs${companyQs}`, { cache: "no-store" });
      const listJson = await listRes.json();
      if (listRes.ok && listJson.ok) setOptOuts(listJson.data.items);
      setNotice("Phone added to tenant DND list.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleEmergency(outboundDisabled: boolean, allDisabled: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/voice/emergency-control", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outboundCallingDisabled: outboundDisabled,
          allVoiceCallingDisabled: allDisabled,
          reason: outboundDisabled || allDisabled ? "Emergency switch enabled by Super Admin" : null,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update emergency switch.");
        return;
      }
      setEmergencyControl((prev) => ({
        ...prev,
        outboundCallingDisabled: payload.data.control.outboundCallingDisabled,
        allVoiceCallingDisabled: payload.data.control.allVoiceCallingDisabled,
        reason: payload.data.control.reason,
      }));
      setNotice("Platform emergency voice control updated.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddGlobalDnd(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/voice/global-dnd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(globalDndForm),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to add Global DND number.");
        return;
      }
      setGlobalDndForm({ phone: "", reason: "GLOBAL_DND" });
      const listRes = await fetch("/api/v1/voice/global-dnd", { cache: "no-store" });
      const listJson = await listRes.json();
      if (listRes.ok && listJson.ok) setGlobalDnds(listJson.data.items);
      setNotice("Number added to Global DND registry.");
    } finally {
      setBusy(false);
    }
  }

  const claimed = (activeCall?.customerClaimedDataJson ?? {}) as Record<string, unknown>;
  const verified = (activeCall?.verifiedCrmDataJson ?? {}) as Record<string, unknown>;

  return (
    <div className="space-y-4">
      <PageHeader
        breadcrumb="Automation & Channels / AI Voice"
        title="AI Voice Automation"
        description="Multilingual English & Tamil AI voice qualification, consent/DND enforcement, and simulated telephony controls."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isSalesRep && <Badge variant="warning">Assigned Calls Only</Badge>}
            {(emergencyControl.outboundCallingDisabled ||
              emergencyControl.allVoiceCallingDisabled) && (
              <Badge variant="danger">EMERGENCY SWITCH ACTIVE</Badge>
            )}
            <Badge variant="success">{providerConfig.mode} ONLY</Badge>
            {isSuperAdmin && tenantOptions.length > 0 && (
              <Select
                aria-label="Select tenant company"
                className="h-9 w-44 text-xs"
                value={activeCompanyId}
                onChange={(e) => {
                  setActiveCompanyId(e.target.value);
                  setSelectedCallId(null);
                  void Promise.all([
                    refreshDashboard(preset, e.target.value),
                    refreshCalls(e.target.value),
                  ]);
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
              onClick={() => setInboundOpen(true)}
            >
              <PhoneIncoming className="mr-1.5 h-3.5 w-3.5" />
              Simulate Inbound Call
            </Button>
            <Button type="button" size="sm" onClick={() => setOutboundOpen(true)}>
              <PhoneOutgoing className="mr-1.5 h-3.5 w-3.5" />
              Outbound Call
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner title="Voice Safety / Operation Notice" message={error} />}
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
          { id: "dashboard" as const, label: "Voice Dashboard", icon: PhoneCall },
          { id: "simulator" as const, label: "Call Simulator", icon: Bot },
          { id: "history" as const, label: "Call History", icon: History },
          { id: "settings" as const, label: "Agent Settings", icon: Languages },
          { id: "provider" as const, label: "Provider & DND Safety", icon: ShieldAlert },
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
            </button>
          );
        })}
      </div>

      {/* TAB 1: VOICE DASHBOARD */}
      {tab === "dashboard" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              Live database telemetry for {dashboard.range.label}.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {DATE_PRESET_VALUES.filter((p) => p !== "custom").map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setPreset(p);
                    void refreshDashboard(p, activeCompanyId);
                  }}
                  className={cn(
                    "rounded border px-2.5 py-1 text-xs font-medium",
                    preset === p
                      ? "border-blue-700 bg-blue-50 text-blue-800"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  )}
                >
                  {p.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Total Calls", value: String(dashboard.metrics.totalCalls) },
              {
                label: "Answered / Missed / Failed",
                value: `${dashboard.metrics.answeredCalls} / ${dashboard.metrics.missedCalls} / ${dashboard.metrics.failedCalls}`,
              },
              {
                label: "Avg / Total Duration",
                value: `${fmtDur(dashboard.metrics.avgDurationSeconds)} / ${fmtDur(dashboard.metrics.totalDurationSeconds)}`,
              },
              {
                label: "Qualified / Conversion Rate",
                value: `${dashboard.metrics.qualifiedLeads} (${dashboard.metrics.conversionRate}%)`,
              },
            ].map((card) => (
              <Panel key={card.label}>
                <PanelContent className="p-4">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    {card.label}
                  </p>
                  <p className="mt-1.5 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                    {card.value}
                  </p>
                </PanelContent>
              </Panel>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel>
              <PanelHeader>
                <PanelTitle>Inbound vs Outbound Breakdown</PanelTitle>
              </PanelHeader>
              <PanelContent>
                <dl className="divide-y divide-slate-200 text-xs">
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Inbound Calls</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {dashboard.metrics.inboundCalls}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Outbound Calls (Consented)</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {dashboard.metrics.outboundCalls}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Human Handovers / Callbacks</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {dashboard.metrics.handoverCount}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-slate-600">Converted Leads from Voice</dt>
                    <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                      {dashboard.metrics.convertedLeadsFromVoice}
                    </dd>
                  </div>
                </dl>
              </PanelContent>
            </Panel>

            <Panel>
              <PanelHeader>
                <PanelTitle>Compliance & Telephony Mode</PanelTitle>
              </PanelHeader>
              <PanelContent className="space-y-2 text-xs text-slate-700">
                <div className="flex justify-between border-b border-slate-200 py-1.5">
                  <span>Active Provider Adapter</span>
                  <Badge variant="success">{providerConfig.mode} (Rs.0 safe)</Badge>
                </div>
                <div className="flex justify-between border-b border-slate-200 py-1.5">
                  <span>External PSTN (Thunaivi / Asterisk)</span>
                  <Badge variant="neutral">DISABLED UNTIL CONTRACT VERIFIED</Badge>
                </div>
                <div className="flex justify-between border-b border-slate-200 py-1.5">
                  <span>Lead Outbound Consent Default</span>
                  <Badge variant="warning">OPT-IN REQUIRED (default false)</Badge>
                </div>
                <div className="flex justify-between py-1.5">
                  <span>Tenant Timezone / Daily Limit</span>
                  <span className="font-mono text-slate-900">
                    {agentSettings.timezone} · {agentSettings.dailyCallLimit}/day
                  </span>
                </div>
              </PanelContent>
            </Panel>
          </div>
        </div>
      )}

      {/* TAB 2: CALL SIMULATOR & ACTIVE SESSION */}
      {tab === "simulator" && (
        <div className="grid gap-4 lg:grid-cols-12">
          <Panel className="min-w-0 lg:col-span-7">
            <PanelHeader className="flex-wrap gap-2 border-b border-slate-200">
              <div>
                <PanelTitle>
                  {activeCall
                    ? `${activeCall.direction} Call · ${activeCall.lead?.fullName ?? activeCall.fromNumber ?? activeCall.toNumber}`
                    : "No Active Voice Call Selected"}
                </PanelTitle>
                <PanelDescription className="font-mono text-[11px]">
                  {activeCall
                    ? `Status: ${activeCall.status} · Lang: ${activeCall.activeLanguage.toUpperCase()} · Handover: ${activeCall.handoverStatus}`
                    : "Simulate an inbound or consented outbound call to step through multi-turn EN/TA dialogue."}
                </PanelDescription>
              </div>
              {activeCall && (
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant={callStatusVariant(activeCall.status)}>{activeCall.status}</Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={handleHandover}
                  >
                    <PhoneForwarded className="mr-1.5 h-3.5 w-3.5" />
                    Request Callback
                  </Button>
                </div>
              )}
            </PanelHeader>

            <PanelContent className="space-y-4">
              {!activeCall ? (
                <EmptyState
                  icon={PhoneCall}
                  title="Start a Simulated Call"
                  description="Use 'Simulate Inbound Call' or 'Outbound Call' above, or pick a call from Call History."
                />
              ) : (
                <>
                  {/* Transcript */}
                  <div className="max-h-80 space-y-2 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-3">
                    {activeCall.turns.map((turn) => (
                      <div
                        key={turn.id}
                        className={cn(
                          "rounded border p-2.5 text-xs",
                          turn.speaker === "AI_AGENT"
                            ? "border-blue-200 bg-white"
                            : "border-slate-200 bg-slate-100"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
                          <span>
                            #{turn.turnIndex + 1} · {turn.speaker} ({turn.language.toUpperCase()})
                            {turn.wasInterrupted ? " · INTERRUPTED" : ""}
                            {turn.wasSilenceTimeout ? " · SILENCE" : ""}
                          </span>
                          <span>{formatTimestamp(turn.createdAt)}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-slate-900">
                          {turn.utteranceText}
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Interactive Turn Controls */}
                  <div className="space-y-2 rounded border border-slate-200 bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Simulate Caller Turn
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-500">Turn Language:</span>
                        <Select
                          aria-label="Turn language"
                          className="h-8 w-28 text-xs"
                          value={turnLang}
                          onChange={(e) => setTurnLang(e.target.value as "en" | "ta")}
                        >
                          <option value="en">English</option>
                          <option value="ta">Tamil (தமிழ்)</option>
                        </Select>
                      </div>
                    </div>
                    <textarea
                      rows={3}
                      value={utteranceInput}
                      onChange={(e) => setUtteranceInput(e.target.value)}
                      placeholder="Type caller speech in English or Tamil (e.g. 'தமிழில் பேசுங்க, Adyar இல் 2 BHK வீடு 1.2 கோடிக்கு வேண்டும்')..."
                      className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy || !utteranceInput.trim()}
                        onClick={() => void handleSendVoiceTurn("SPEECH")}
                      >
                        Send Speech Turn
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy || !utteranceInput.trim()}
                        onClick={() => void handleSendVoiceTurn("INTERRUPTION")}
                      >
                        Simulate Interruption
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void handleSendVoiceTurn("SILENCE")}
                      >
                        <VolumeX className="mr-1.5 h-3.5 w-3.5" />
                        Simulate Silence
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy || !utteranceInput.trim()}
                        onClick={() => void handleSendVoiceTurn("SPEECH", true)}
                      >
                        Send & End Call
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </PanelContent>
          </Panel>

          {/* Right Panel: Verified CRM vs Caller Claims + Property Matches + Recording Privacy */}
          <Panel className="min-w-0 lg:col-span-5">
            <PanelHeader>
              <div>
                <PanelTitle>Verified CRM vs Caller Claims</PanelTitle>
                <PanelDescription>
                  Caller statements remain isolated from verified CRM identity and DB inventory.
                </PanelDescription>
              </div>
            </PanelHeader>
            <PanelContent className="space-y-4 text-xs">
              {!activeCall ? (
                <p className="text-slate-500">Select a call to view verification state.</p>
              ) : (
                <>
                  {activeCall.lead && (
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
                      <div>
                        <Link
                          href={`/console/crm/leads/${activeCall.lead.id}`}
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          {activeCall.lead.fullName}
                        </Link>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <LeadStatusBadge status={activeCall.lead.status} />
                          <Badge variant={activeCall.lead.voiceOptIn ? "success" : "warning"}>
                            {activeCall.lead.voiceOptIn ? "VOICE OPT-IN" : "NO VOICE CONSENT"}
                          </Badge>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setConsentModalLeadId(activeCall.lead!.id);
                          setConsentForm({
                            optIn: !activeCall.lead!.voiceOptIn,
                            source: "voice_console",
                            evidence: "Manual CRM verification #VOICE-2026",
                          });
                        }}
                      >
                        Manage Consent
                      </Button>
                    </div>
                  )}

                  {activeCall.aiSummary && (
                    <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700">
                      <span className="block font-semibold text-slate-900">AI Call Summary</span>
                      <p className="mt-1">{activeCall.aiSummary}</p>
                    </div>
                  )}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded border border-amber-200 bg-amber-50/50 p-2.5">
                      <span className="block text-[11px] font-semibold uppercase text-amber-900">
                        Customer-Provided (Claimed)
                      </span>
                      <dl className="mt-1.5 space-y-1 text-[11px]">
                        <div>
                          <span className="text-slate-500">Stated Name: </span>
                          <span className="font-medium text-slate-900">
                            {String(claimed.claimed_name ?? "—")}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Intent / Unit: </span>
                          <span className="font-medium text-slate-900">
                            {String(claimed.intent ?? "—")} · {String(claimed.preferred_bhk ?? "")}{" "}
                            {String(claimed.preferred_property_type ?? "")}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Location / BudgetMax: </span>
                          <span className="font-medium text-slate-900">
                            {String(claimed.preferred_location ?? "—")} ·{" "}
                            {String(claimed.budget_max ?? "—")}
                          </span>
                        </div>
                      </dl>
                    </div>

                    <div className="rounded border border-emerald-200 bg-emerald-50/50 p-2.5">
                      <span className="block text-[11px] font-semibold uppercase text-emerald-900">
                        Verified CRM Baseline
                      </span>
                      <dl className="mt-1.5 space-y-1 text-[11px]">
                        <div>
                          <span className="text-slate-500">CRM Name: </span>
                          <span className="font-medium text-slate-900">
                            {String(verified.full_name ?? "—")}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">CRM Phone: </span>
                          <span className="font-mono text-slate-900">
                            {String(verified.phone ?? "—")}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Consent Source: </span>
                          <span className="font-medium text-slate-900">
                            {String(verified.voiceConsentSource ?? "None recorded")}
                          </span>
                        </div>
                      </dl>
                    </div>
                  </div>

                  {/* Strictly DB AVAILABLE Properties */}
                  <div>
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Recommended Verified Inventory (AVAILABLE Only)
                    </span>
                    {activeCall.recommendedProperties.length === 0 ? (
                      <p className="mt-1 text-slate-500">No inventory matched yet.</p>
                    ) : (
                      <ul className="mt-1.5 space-y-1.5">
                        {activeCall.recommendedProperties.map((p) => (
                          <li
                            key={p.id}
                            className="flex items-center justify-between rounded border border-slate-200 bg-white px-2.5 py-1.5"
                          >
                            <div>
                              <span className="font-medium text-slate-900">{p.title}</span>
                              <span className="block text-[11px] text-slate-500">
                                {p.location} · {p.bhk ? `${p.bhk} BHK ` : ""}
                                {p.propertyType}
                              </span>
                            </div>
                            <Badge variant="success">{p.status}</Badge>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Recording Privacy Check */}
                  <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="flex items-center gap-1 font-semibold text-slate-800">
                          <Lock className="h-3.5 w-3.5" />
                          Recording Privacy & Access
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {activeCall.consentRecorded
                            ? `Consent recorded (Retention: ${activeCall.recordingRetentionUntil ? formatTimestamp(activeCall.recordingRetentionUntil) : "n/a"})`
                            : "Disabled (no caller recording consent)"}
                        </span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={handleCheckRecordingAccess}
                      >
                        Verify Vault Access
                      </Button>
                    </div>
                    {recordingVaultInfo && (
                      <p className="mt-2 font-mono text-[11px] text-emerald-800">
                        {recordingVaultInfo}
                      </p>
                    )}
                  </div>
                </>
              )}
            </PanelContent>
          </Panel>
        </div>
      )}

      {/* TAB 3: CALL HISTORY */}
      {tab === "history" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search number, lead name, AI summary..."
                className="pl-8 text-xs"
              />
            </div>
            <Select
              aria-label="Direction filter"
              className="w-36 text-xs"
              value={filterDir}
              onChange={(e) => setFilterDir(e.target.value)}
            >
              <option value="">All Directions</option>
              {VOICE_CALL_DIRECTION_VALUES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Status filter"
              className="w-36 text-xs"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
            >
              <option value="">All Statuses</option>
              {VOICE_CALL_STATUS_VALUES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Language filter"
              className="w-32 text-xs"
              value={filterLang}
              onChange={(e) => setFilterLang(e.target.value)}
            >
              <option value="">All Languages</option>
              {VOICE_LANGUAGE_VALUES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
            <Button type="button" size="sm" variant="secondary" onClick={() => void refreshCalls()}>
              Filter
            </Button>
          </div>

          {calls.length === 0 ? (
            <EmptyState
              icon={History}
              title="No voice calls recorded"
              description="Simulate an inbound call or place a consented outbound call to inspect full transcripts and outcomes."
            />
          ) : (
            <DataTableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Direction / Phone</TableHeaderCell>
                    <TableHeaderCell>CRM Lead</TableHeaderCell>
                    <TableHeaderCell>Language</TableHeaderCell>
                    <TableHeaderCell>Status</TableHeaderCell>
                    <TableHeaderCell>Duration</TableHeaderCell>
                    <TableHeaderCell>Qualified</TableHeaderCell>
                    <TableHeaderCell>Handover</TableHeaderCell>
                    <TableHeaderCell className="text-right">Action</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {calls.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <div className="font-mono text-xs font-medium text-slate-900">
                          {c.direction} · {c.direction === "INBOUND" ? c.fromNumber : c.toNumber}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatTimestamp(c.createdAt)}
                        </div>
                      </TableCell>
                      <TableCell>{c.lead?.fullName ?? "Unlinked"}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {c.activeLanguage.toUpperCase()}
                      </TableCell>
                      <TableCell>
                        <Badge variant={callStatusVariant(c.status)}>{c.status}</Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {fmtDur(c.durationSeconds)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={c.qualifiedFromCall ? "success" : "neutral"}>
                          {c.qualifiedFromCall ? "YES" : "NO"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{c.handoverStatus}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setSelectedCallId(c.id);
                            setTab("simulator");
                          }}
                        >
                          Open Transcript
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </DataTableContainer>
          )}
        </div>
      )}

      {/* TAB 4: VOICE AGENT SETTINGS */}
      {tab === "settings" && (
        <Panel>
          <PanelHeader>
            <div>
              <PanelTitle>AI Voice Agent Settings ({agentSettings.timezone})</PanelTitle>
              <PanelDescription>
                Configure English & Tamil persona, working hours, calling schedule limits, and recording privacy defaults.
              </PanelDescription>
            </div>
          </PanelHeader>
          <PanelContent>
            {!canManageVoiceAgent ? (
              <p className="text-xs text-slate-600">
                Only Company Owners, Admins, or Super Admins can modify AI Voice Agent configuration.
              </p>
            ) : (
              <form onSubmit={handleSaveAgentSettings} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <FormField label="Agent Name" htmlFor="va-name" required>
                    <Input
                      id="va-name"
                      value={agentSettings.agentName}
                      onChange={(e) =>
                        setAgentSettings({ ...agentSettings, agentName: e.target.value })
                      }
                    />
                  </FormField>
                  <FormField label="Supported Language" htmlFor="va-lang">
                    <Select
                      id="va-lang"
                      value={agentSettings.language}
                      onChange={(e) =>
                        setAgentSettings({ ...agentSettings, language: e.target.value })
                      }
                    >
                      {VOICE_LANGUAGE_VALUES.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField label="Personality" htmlFor="va-pers" required>
                    <Input
                      id="va-pers"
                      value={agentSettings.personality}
                      onChange={(e) =>
                        setAgentSettings({ ...agentSettings, personality: e.target.value })
                      }
                    />
                  </FormField>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label="English Greeting" htmlFor="va-gen" required>
                    <textarea
                      id="va-gen"
                      rows={3}
                      value={agentSettings.greetingEn}
                      onChange={(e) =>
                        setAgentSettings({ ...agentSettings, greetingEn: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </FormField>
                  <FormField label="Tamil Greeting (தமிழ்)" htmlFor="va-gta" required>
                    <textarea
                      id="va-gta"
                      rows={3}
                      value={agentSettings.greetingTa}
                      onChange={(e) =>
                        setAgentSettings({ ...agentSettings, greetingTa: e.target.value })
                      }
                      className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </FormField>
                </div>

                <FormField label="System Instructions & Non-Fabrication Guardrails" htmlFor="va-inst">
                  <textarea
                    id="va-inst"
                    rows={3}
                    value={agentSettings.instructions}
                    onChange={(e) =>
                      setAgentSettings({ ...agentSettings, instructions: e.target.value })
                    }
                    className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </FormField>

                <div className="grid gap-4 sm:grid-cols-4">
                  <FormField label="Daily Outbound Call Limit" htmlFor="va-dlimit">
                    <Input
                      id="va-dlimit"
                      type="number"
                      value={agentSettings.dailyCallLimit}
                      onChange={(e) =>
                        setAgentSettings({
                          ...agentSettings,
                          dailyCallLimit: Number(e.target.value),
                        })
                      }
                    />
                  </FormField>
                  <FormField label="Outbound Cooldown (min)" htmlFor="va-cool">
                    <Input
                      id="va-cool"
                      type="number"
                      value={agentSettings.outboundCooldownMinutes}
                      onChange={(e) =>
                        setAgentSettings({
                          ...agentSettings,
                          outboundCooldownMinutes: Number(e.target.value),
                        })
                      }
                    />
                  </FormField>
                  <FormField label="Outbound Window Start Hour" htmlFor="va-csh">
                    <Input
                      id="va-csh"
                      type="number"
                      min={0}
                      max={23}
                      value={agentSettings.callingSchedule.startHour}
                      onChange={(e) =>
                        setAgentSettings({
                          ...agentSettings,
                          callingSchedule: {
                            ...agentSettings.callingSchedule,
                            startHour: Number(e.target.value),
                          },
                        })
                      }
                    />
                  </FormField>
                  <FormField label="Outbound Window End Hour" htmlFor="va-ceh">
                    <Input
                      id="va-ceh"
                      type="number"
                      min={1}
                      max={24}
                      value={agentSettings.callingSchedule.endHour}
                      onChange={(e) =>
                        setAgentSettings({
                          ...agentSettings,
                          callingSchedule: {
                            ...agentSettings.callingSchedule,
                            endHour: Number(e.target.value),
                          },
                        })
                      }
                    />
                  </FormField>
                </div>

                <div className="grid gap-4 rounded border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={agentSettings.recordingEnabled}
                      onChange={(e) =>
                        setAgentSettings({ ...agentSettings, recordingEnabled: e.target.checked })
                      }
                    />
                    Allow consented call recording metadata (disabled by default)
                  </label>
                  <FormField label="Recording Retention (Days)" htmlFor="va-ret">
                    <Input
                      id="va-ret"
                      type="number"
                      min={1}
                      max={365}
                      value={agentSettings.recordingRetentionDays}
                      onChange={(e) =>
                        setAgentSettings({
                          ...agentSettings,
                          recordingRetentionDays: Number(e.target.value),
                        })
                      }
                    />
                  </FormField>
                </div>

                <div className="flex justify-end">
                  <Button type="submit" size="sm" disabled={busy}>
                    Save Voice Agent Settings
                  </Button>
                </div>
              </form>
            )}
          </PanelContent>
        </Panel>
      )}

      {/* TAB 5: PROVIDER, DND & PLATFORM EMERGENCY CONTROLS */}
      {tab === "provider" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-6">
            <Panel>
              <PanelHeader>
                <div>
                  <PanelTitle>Telephony Provider Lock & Adapter</PanelTitle>
                  <PanelDescription>
                    SIMULATED is the only enabled provider. External PSTN adapters remain locked until verified contracts are approved.
                  </PanelDescription>
                </div>
                <Badge variant="success">{providerConfig.mode}</Badge>
              </PanelHeader>
              <PanelContent>
                {!canManageIntegrations ? (
                  <p className="text-xs text-slate-600">
                    Provider configuration requires Company Owner, Admin, or Super Admin role.
                  </p>
                ) : (
                  <form onSubmit={handleSaveProviderConfig} className="space-y-3">
                    <FormField label="Provider Adapter" htmlFor="vp-mode">
                      <Select
                        id="vp-mode"
                        value={providerForm.mode}
                        onChange={(e) => setProviderForm({ ...providerForm, mode: e.target.value })}
                      >
                        {VOICE_PROVIDER_MODE_VALUES.map((m) => (
                          <option key={m} value={m} disabled={m !== "SIMULATED"}>
                            {m === "SIMULATED"
                              ? "SIMULATED (Enabled Default)"
                              : `${m} (Disabled Until Verified)`}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField label="Caller ID Label / Simulated Number" htmlFor="vp-cid">
                      <Input
                        id="vp-cid"
                        value={providerForm.callerIdNumber}
                        onChange={(e) =>
                          setProviderForm({ ...providerForm, callerIdNumber: e.target.value })
                        }
                      />
                    </FormField>
                    <Button type="submit" size="sm" disabled={busy}>
                      Save Provider Config
                    </Button>
                  </form>
                )}
              </PanelContent>
            </Panel>

            {/* Platform Emergency Calling Switch */}
            <Panel>
              <PanelHeader>
                <div>
                  <PanelTitle>Platform Emergency Calling Switch</PanelTitle>
                  <PanelDescription>
                    Immediately halts outbound or all automated voice calls across every tenant.
                  </PanelDescription>
                </div>
                <AlertTriangle className="h-4 w-4 text-amber-500" />
              </PanelHeader>
              <PanelContent className="space-y-3 text-xs">
                <div className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-2">
                  <span>Outbound Calling Status</span>
                  <Badge variant={emergencyControl.outboundCallingDisabled ? "danger" : "success"}>
                    {emergencyControl.outboundCallingDisabled ? "EMERGENCY DISABLED" : "SIMULATED READY"}
                  </Badge>
                </div>
                {isSuperAdmin && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={emergencyControl.outboundCallingDisabled ? "secondary" : "primary"}
                      disabled={busy}
                      onClick={() =>
                        void handleToggleEmergency(
                          !emergencyControl.outboundCallingDisabled,
                          emergencyControl.allVoiceCallingDisabled
                        )
                      }
                    >
                      <MicOff className="mr-1.5 h-3.5 w-3.5" />
                      {emergencyControl.outboundCallingDisabled
                        ? "Re-enable Outbound Calling"
                        : "Emergency Disable Outbound"}
                    </Button>
                  </div>
                )}
              </PanelContent>
            </Panel>
          </div>

          <div className="space-y-6 lg:col-span-6">
            {/* Tenant DND / Opt-out List */}
            <Panel>
              <PanelHeader>
                <div>
                  <PanelTitle>Tenant Voice Opt-Out & DND List</PanelTitle>
                  <PanelDescription>
                    Blocks outbound calls even if consent flags change externally.
                  </PanelDescription>
                </div>
                <Ban className="h-4 w-4 text-slate-400" />
              </PanelHeader>
              <PanelContent className="space-y-3">
                <form onSubmit={handleAddOptOut} className="flex flex-wrap gap-2">
                  <Input
                    required
                    value={optOutForm.phone}
                    onChange={(e) => setOptOutForm({ ...optOutForm, phone: e.target.value })}
                    placeholder="+919840099999"
                    className="flex-1 text-xs"
                  />
                  <Select
                    value={optOutForm.reason}
                    onChange={(e) => setOptOutForm({ ...optOutForm, reason: e.target.value })}
                    className="w-36 text-xs"
                  >
                    {VOICE_DND_SCOPE_VALUES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </Select>
                  <Button type="submit" size="sm" disabled={busy}>
                    Add DND
                  </Button>
                </form>

                <div className="max-h-56 divide-y divide-slate-200 overflow-y-auto rounded border border-slate-200">
                  {optOuts.length === 0 ? (
                    <p className="p-4 text-center text-xs text-slate-500">
                      No tenant voice DND records.
                    </p>
                  ) : (
                    optOuts.map((o) => (
                      <div key={o.id} className="flex items-center justify-between px-3 py-2 text-xs">
                        <div>
                          <span className="font-mono text-slate-900">{o.phone}</span>
                          <span className="block text-[11px] text-slate-500">
                            {o.reason} · {o.source}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-400">
                          {formatTimestamp(o.createdAt)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </PanelContent>
            </Panel>

            {/* SUPER_ADMIN Global DND Registry */}
            {isSuperAdmin && (
              <Panel>
                <PanelHeader>
                  <div>
                    <PanelTitle>Platform Global DND Registry</PanelTitle>
                    <PanelDescription>
                      Cross-platform Do Not Call protection enforced across every tenant.
                    </PanelDescription>
                  </div>
                </PanelHeader>
                <PanelContent className="space-y-3">
                  <form onSubmit={handleAddGlobalDnd} className="flex gap-2">
                    <Input
                      required
                      value={globalDndForm.phone}
                      onChange={(e) => setGlobalDndForm({ ...globalDndForm, phone: e.target.value })}
                      placeholder="+919900011111"
                      className="flex-1 text-xs"
                    />
                    <Button type="submit" size="sm" disabled={busy}>
                      Add Global DND
                    </Button>
                  </form>
                  <div className="max-h-40 divide-y divide-slate-200 overflow-y-auto rounded border border-slate-200">
                    {globalDnds.map((g) => (
                      <div key={g.id} className="flex justify-between px-3 py-2 text-xs">
                        <span className="font-mono text-slate-900">{g.phone}</span>
                        <span className="text-slate-500">{g.reason}</span>
                      </div>
                    ))}
                  </div>
                </PanelContent>
              </Panel>
            )}
          </div>
        </div>
      )}

      {/* SIMULATE INBOUND DIALOG */}
      <Dialog open={inboundOpen} onOpenChange={setInboundOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Simulate Inbound AI Voice Call</DialogTitle>
            <DialogDescription>
              Tests caller identification (no duplicate leads), EN/TA dialogue, and verified DB matching.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSimulateInbound} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Caller Phone Number" htmlFor="in-phone" required>
                <Input
                  id="in-phone"
                  required
                  value={inboundForm.fromNumber}
                  onChange={(e) => setInboundForm({ ...inboundForm, fromNumber: e.target.value })}
                />
              </FormField>
              <FormField label="Initial Language" htmlFor="in-lang">
                <Select
                  id="in-lang"
                  value={inboundForm.language}
                  onChange={(e) =>
                    setInboundForm({ ...inboundForm, language: e.target.value as "en" | "ta" })
                  }
                >
                  <option value="en">English</option>
                  <option value="ta">Tamil (தமிழ்)</option>
                </Select>
              </FormField>
            </div>
            <FormField label="Opening Caller Speech (optional)" htmlFor="in-utt">
              <textarea
                id="in-utt"
                rows={3}
                value={inboundForm.initialUtterance}
                onChange={(e) =>
                  setInboundForm({ ...inboundForm, initialUtterance: e.target.value })
                }
                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </FormField>
            {agentSettings.recordingEnabled && (
              <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-2.5 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={inboundForm.recordingConsentGranted}
                    onChange={(e) =>
                      setInboundForm({
                        ...inboundForm,
                        recordingConsentGranted: e.target.checked,
                      })
                    }
                  />
                  Caller explicitly consented to call recording
                </label>
                {inboundForm.recordingConsentGranted && (
                  <Input
                    required
                    placeholder="Recording consent evidence (e.g. DTMF press 1 logged)"
                    value={inboundForm.recordingConsentEvidence}
                    onChange={(e) =>
                      setInboundForm({
                        ...inboundForm,
                        recordingConsentEvidence: e.target.value,
                      })
                    }
                  />
                )}
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setInboundOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Start Simulated Inbound
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* OUTBOUND CALL DIALOG */}
      <Dialog open={outboundOpen} onOpenChange={setOutboundOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Initiate Simulated Outbound Call</DialogTitle>
            <DialogDescription>
              Requires explicit lead voiceOptIn, passes tenant/global DND, respects {agentSettings.timezone} calling hours and daily limits.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleStartOutboundCall} className="space-y-3">
            <FormField label="Select CRM Lead" htmlFor="out-lead" required>
              <Select
                id="out-lead"
                required
                value={outboundForm.leadId}
                onChange={(e) => setOutboundForm({ ...outboundForm, leadId: e.target.value })}
              >
                <option value="">Choose a lead with phone...</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.fullName} ({l.phone}) — {l.voiceOptIn ? "OPTED IN" : "NO CONSENT"}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Call Language" htmlFor="out-lang">
              <Select
                id="out-lang"
                value={outboundForm.language}
                onChange={(e) =>
                  setOutboundForm({ ...outboundForm, language: e.target.value as "en" | "ta" })
                }
              >
                <option value="en">English</option>
                <option value="ta">Tamil (தமிழ்)</option>
              </Select>
            </FormField>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setOutboundOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !outboundForm.leadId}>
                Place Simulated Call
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* CONSENT EVIDENCE DIALOG */}
      <Dialog
        open={Boolean(consentModalLeadId)}
        onOpenChange={(o) => !o && setConsentModalLeadId(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Voice Consent Evidence</DialogTitle>
            <DialogDescription>
              Voice opt-in defaults to false and requires auditable consent source & evidence.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleGrantConsentSubmit} className="space-y-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={consentForm.optIn}
                onChange={(e) => setConsentForm({ ...consentForm, optIn: e.target.checked })}
              />
              Lead explicitly opted in for AI voice outreach
            </label>
            <FormField label="Consent Source" htmlFor="cs-src" required>
              <Input
                id="cs-src"
                required
                value={consentForm.source}
                onChange={(e) => setConsentForm({ ...consentForm, source: e.target.value })}
              />
            </FormField>
            <FormField label="Consent Evidence" htmlFor="cs-ev" required={consentForm.optIn}>
              <Input
                id="cs-ev"
                required={consentForm.optIn}
                value={consentForm.evidence}
                onChange={(e) => setConsentForm({ ...consentForm, evidence: e.target.value })}
              />
            </FormField>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setConsentModalLeadId(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                Save Consent Record
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
