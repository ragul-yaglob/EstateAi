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
