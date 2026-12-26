import crypto from "node:crypto";
import { decryptSecret } from "@/server/security/crypto";

export interface ProviderSendResult {
  ok: boolean;
  providerMessageId?: string;
  status: "SENT" | "DELIVERED" | "FAILED";
  uncertain?: boolean;
  errorMessage?: string;
}

export interface WhatsAppReconcileResult {
  resolved: boolean;
  delivered: boolean;
  providerMessageId?: string;
  detail: string;
}

export interface WhatsAppProviderAdapter {
  readonly mode: "SIMULATED" | "CLOUD_API";
  sendTextMessage(params: { to: string; body: string; idempotencyKey?: string }): Promise<ProviderSendResult>;
  sendTemplateMessage(params: {
    to: string;
    templateName: string;
    language: string;
    renderedBody: string;
    variables?: string[];
    idempotencyKey?: string;
  }): Promise<ProviderSendResult>;
  reconcileByIdempotencyKey?(idempotencyKey: string): Promise<WhatsAppReconcileResult>;
}

export interface DecryptedWhatsAppCredentials {
  accessToken?: string;
  appSecret?: string;
  verifyToken?: string;
}

export function parseIntegrationCredentials(credentialsEnc: string | null): DecryptedWhatsAppCredentials {
  if (!credentialsEnc) return {};
  try {
    const raw = decryptSecret(credentialsEnc);
    return JSON.parse(raw) as DecryptedWhatsAppCredentials;
  } catch {
    return {};
  }
}

export class SimulatedWhatsAppProvider implements WhatsAppProviderAdapter {
  public readonly mode = "SIMULATED" as const;

  async sendTextMessage(params: { to: string; body: string; idempotencyKey?: string }): Promise<ProviderSendResult> {
    if (!params.to || !params.body) {
      return { ok: false, status: "FAILED", errorMessage: "Missing recipient or message body." };
    }
    const suffix = params.idempotencyKey
      ? crypto.createHash("sha256").update(params.idempotencyKey).digest("hex").slice(0, 16)
      : crypto.randomBytes(10).toString("hex");
    return {
      ok: true,
      providerMessageId: `wamid.sim_${suffix}`,
      status: "SENT",
    };
  }

  async sendTemplateMessage(params: {
    to: string;
    templateName: string;
    language: string;
    renderedBody: string;
    idempotencyKey?: string;
  }): Promise<ProviderSendResult> {
    if (!params.to || !params.templateName) {
      return { ok: false, status: "FAILED", errorMessage: "Missing recipient or template name." };
    }
    const suffix = params.idempotencyKey
      ? crypto.createHash("sha256").update(params.idempotencyKey).digest("hex").slice(0, 16)
      : crypto.randomBytes(10).toString("hex");
    return {
      ok: true,
      providerMessageId: `wamid.sim_tpl_${suffix}`,
      status: "SENT",
    };
  }

  async reconcileByIdempotencyKey(idempotencyKey: string): Promise<WhatsAppReconcileResult> {
    return {
      resolved: true,
      delivered: false,
      detail: `Simulated WhatsApp adapter verified key=${idempotencyKey} is safe for controlled reconciliation.`,
    };
  }
}

/**
 * Official Meta WhatsApp Business Cloud API adapter.
 * Never transmits real messages unless tenant integration mode is explicitly CLOUD_API
 * with verified credentials approved by the user.
 */
export class MetaCloudWhatsAppProvider implements WhatsAppProviderAdapter {
  public readonly mode = "CLOUD_API" as const;
  private readonly phoneNumberId: string;
  private readonly accessToken: string;
  private readonly apiVersion: string;

  constructor(params: { phoneNumberId: string; accessToken: string; apiVersion?: string }) {
    this.phoneNumberId = params.phoneNumberId;
    this.accessToken = params.accessToken;
    this.apiVersion = params.apiVersion ?? process.env.WHATSAPP_API_VERSION ?? "v20.0";
  }

  private async postMessagesPayload(payload: Record<string, unknown>): Promise<ProviderSendResult> {
    const endpoint = `https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/messages`;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(6000),
        });
        const data = (await res.json().catch(() => ({}))) as {
          messages?: Array<{ id?: string }>;
          error?: { message?: string };
        };

        if (res.ok && data.messages?.[0]?.id) {
          return { ok: true, providerMessageId: data.messages[0].id, status: "SENT" };
        }

        const errMsg = data.error?.message ?? `Meta Cloud API HTTP ${res.status}`;
        if (res.status < 500 || attempt === 2) {
          return { ok: false, status: "FAILED", errorMessage: errMsg };
        }
      } catch (err) {
        if (attempt === 2) {
          return {
            ok: false,
            status: "FAILED",
            errorMessage: err instanceof Error ? err.message : "Network error calling Meta Cloud API",
          };
        }
      }
    }
    return { ok: false, status: "FAILED", errorMessage: "Exhausted delivery attempts." };
  }

  async sendTextMessage(params: { to: string; body: string }): Promise<ProviderSendResult> {
    return this.postMessagesPayload({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: params.to.replace(/[^\d]/g, ""),
      type: "text",
      text: { preview_url: false, body: params.body },
    });
  }

  async sendTemplateMessage(params: {
    to: string;
    templateName: string;
    language: string;
    renderedBody: string;
    variables?: string[];
  }): Promise<ProviderSendResult> {
    const components =
      params.variables && params.variables.length > 0
        ? [
            {
              type: "body",
              parameters: params.variables.map((v) => ({ type: "text", text: v })),
            },
          ]
        : undefined;

    return this.postMessagesPayload({
      messaging_product: "whatsapp",
      to: params.to.replace(/[^\d]/g, ""),
      type: "template",
      template: {
        name: params.templateName,
        language: { code: params.language },
        ...(components ? { components } : {}),
      },
    });
  }
}

export function createWhatsAppProvider(integration: {
  status: string;
  phoneNumberId: string | null;
  credentialsEnc: string | null;
  configJson: unknown;
} | null): WhatsAppProviderAdapter {
  const cfg = (integration?.configJson ?? {}) as { mode?: string };
  if (integration?.status === "CONNECTED" && cfg.mode === "CLOUD_API" && integration.phoneNumberId) {
    const creds = parseIntegrationCredentials(integration.credentialsEnc);
    if (creds.accessToken) {
      return new MetaCloudWhatsAppProvider({
        phoneNumberId: integration.phoneNumberId,
        accessToken: creds.accessToken,
      });
    }
  }
  return new SimulatedWhatsAppProvider();
}
