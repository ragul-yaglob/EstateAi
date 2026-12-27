import crypto from "node:crypto";
import { decryptSecret } from "@/server/security/crypto";
import type { VoiceProviderMode } from "@/lib/voice-constants";

export interface DecryptedVoiceCredentials {
  apiKey?: string;
  webhookSecret?: string;
}

export interface VoiceProviderConfigJson {
  mode?: VoiceProviderMode;
  apiEndpoint?: string | null;
  callerIdNumber?: string | null;
}

export interface VoiceCallInitResult {
  ok: boolean;
  providerCallId?: string;
  status: "INITIATED" | "FAILED";
  uncertain?: boolean;
  errorMessage?: string;
}

export interface VoiceTransferResult {
  supported: boolean;
  transferred: boolean;
  detail: string;
}

export interface VoiceReconcileResult {
  resolved: boolean;
  initiated: boolean;
  providerCallId?: string;
  detail: string;
}

export interface VoiceProviderAdapter {
  readonly mode: VoiceProviderMode;
  readonly isEnabled: boolean;
  readonly supportsLiveTransfer: boolean;
  initiateOutboundCall(params: {
    toNumber: string;
    fromNumber?: string | null;
    language: string;
    idempotencyKey?: string;
  }): Promise<VoiceCallInitResult>;
  transferCall(params: { providerCallId: string; targetAgentPhone?: string }): Promise<VoiceTransferResult>;
  testConnection(): Promise<{ ok: boolean; detail: string }>;
  reconcileByIdempotencyKey?(idempotencyKey: string): Promise<VoiceReconcileResult>;
}

export function parseVoiceCredentials(credentialsEnc: string | null): DecryptedVoiceCredentials {
  if (!credentialsEnc) return {};
  try {
    return JSON.parse(decryptSecret(credentialsEnc)) as DecryptedVoiceCredentials;
  } catch {
    return {};
  }
}

/**
 * Default Rs.0 Simulated Voice Provider (ONLY enabled provider in Stage 6).
 * Never transmits PSTN calls or connects external telecom APIs.
 */
export class SimulatedVoiceProvider implements VoiceProviderAdapter {
  public readonly mode = "SIMULATED" as const;
  public readonly isEnabled = true;
  public readonly supportsLiveTransfer = false;

  async initiateOutboundCall(params: {
    toNumber: string;
    fromNumber?: string | null;
    language: string;
    idempotencyKey?: string;
  }): Promise<VoiceCallInitResult> {
    if (!params.toNumber) {
      return { ok: false, status: "FAILED", errorMessage: "Missing destination phone number." };
    }
    const suffix = params.idempotencyKey
      ? crypto.createHash("sha256").update(params.idempotencyKey).digest("hex").slice(0, 16)
      : crypto.randomBytes(10).toString("hex");
    return {
      ok: true,
      providerCallId: `vcall.sim_${suffix}`,
      status: "INITIATED",
    };
  }

  async reconcileByIdempotencyKey(idempotencyKey: string): Promise<VoiceReconcileResult> {
    return {
      resolved: true,
      initiated: false,
      detail: `Simulated voice adapter verified key=${idempotencyKey} cleanly.`,
    };
  }

  async transferCall(): Promise<VoiceTransferResult> {
    return {
      supported: false,
      transferred: false,
      detail: "Live PSTN transfer unavailable in SIMULATED mode; scheduled CRM advisor callback.",
    };
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    return {
      ok: true,
      detail: "Simulated voice telephony adapter healthy (zero external calls, Rs.0 safe mode).",
    };
  }
}

/**
 * Explicitly disabled placeholder for external providers (Thunaivi / Asterisk ARI).
 * Remains locked until real integration contracts & user credentials are explicitly approved.
 */
export class DisabledExternalVoiceProvider implements VoiceProviderAdapter {
  public readonly mode: VoiceProviderMode;
  public readonly isEnabled = false;
  public readonly supportsLiveTransfer = false;

  constructor(mode: "THUNAIVI" | "ASTERISK_ARI") {
    this.mode = mode;
  }

  async initiateOutboundCall(): Promise<VoiceCallInitResult> {
    return {
      ok: false,
      status: "FAILED",
      errorMessage: `${this.mode} provider adapter is disabled until verified integration contract is approved.`,
    };
  }

  async transferCall(): Promise<VoiceTransferResult> {
    return {
      supported: false,
      transferred: false,
      detail: `${this.mode} provider adapter is disabled.`,
    };
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    return {
      ok: false,
      detail: `${this.mode} adapter is locked and disabled. Only SIMULATED mode is enabled initially.`,
    };
  }
}

export function createVoiceProvider(
  integration: { configJson: unknown } | null
): VoiceProviderAdapter {
  const cfg = (integration?.configJson ?? {}) as VoiceProviderConfigJson;
  if (cfg.mode === "THUNAIVI" || cfg.mode === "ASTERISK_ARI") {
    return new DisabledExternalVoiceProvider(cfg.mode);
  }
  return new SimulatedVoiceProvider();
}

export interface ExotelCallStatusPayload {
  companyId?: string;
  callSid: string;
  direction?: "INBOUND" | "OUTBOUND";
  fromNumber?: string;
  toNumber?: string;
  status: "initiated" | "in-progress" | "answered" | "completed" | "no-answer" | "failed";
  durationSeconds?: number;
  recordingUrl?: string;
  costMinor?: number;
}

/**
 * Exotel telephony provider adapter.
 * Remains locked/disabled by default unless ENABLE_LIVE_VOICE="true" and explicit
 * tenant credentials are approved.
 */
export class ExotelVoiceProvider implements VoiceProviderAdapter {
  public readonly mode = "THUNAIVI" as const;
  public readonly isEnabled: boolean;
  public readonly supportsLiveTransfer = false;
  private readonly accountSid: string;
  private readonly apiKey: string;
  private readonly callerId: string;

  constructor(params: { accountSid: string; apiKey: string; callerId: string; liveEnabled?: boolean }) {
    this.accountSid = params.accountSid;
    this.apiKey = params.apiKey;
    this.callerId = params.callerId;
    this.isEnabled = Boolean(params.liveEnabled && process.env.ENABLE_LIVE_VOICE === "true");
  }

  async initiateOutboundCall(params: {
    toNumber: string;
    fromNumber?: string | null;
    language: string;
  }): Promise<VoiceCallInitResult> {
    if (!this.isEnabled) {
      return {
        ok: false,
        status: "FAILED",
        errorMessage: "Exotel live voice adapter is disabled by default until approved.",
      };
    }
    return {
      ok: false,
      status: "FAILED",
      errorMessage: `Exotel outbound call (${this.accountSid} -> ${params.toNumber}) requires live gateway activation.`,
    };
  }

  async transferCall(): Promise<VoiceTransferResult> {
    return { supported: false, transferred: false, detail: "Exotel live transfer disabled." };
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    return {
      ok: this.isEnabled && Boolean(this.apiKey && this.callerId),
      detail: this.isEnabled
        ? "Exotel adapter ready."
        : "Exotel adapter configured in locked/disabled safety mode.",
    };
  }

  async fetchRecordingMetadata(recordingUrl: string): Promise<{ ok: boolean; storageKey?: string; detail: string }> {
    if (!recordingUrl.startsWith("https://")) {
      return { ok: false, detail: "Recording URL must use HTTPS." };
    }
    return {
      ok: true,
      storageKey: `voice/exotel/${crypto.createHash("sha256").update(recordingUrl).digest("hex").slice(0, 24)}`,
      detail: "Recording reference validated for tenant retention storage.",
    };
  }
}

export function verifyExotelWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string | null;
  webhookSecret: string;
}): boolean {
  if (!params.signatureHeader || !params.webhookSecret) {
    return false;
  }
  const expected = crypto
    .createHmac("sha256", params.webhookSecret)
    .update(params.rawBody)
    .digest("hex");
  const providedBuf = Buffer.from(params.signatureHeader.trim(), "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (providedBuf.length === 0 || providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
