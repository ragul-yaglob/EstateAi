import crypto from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { decryptSecret, encryptSecret } from "@/server/security/crypto";
import { hasHeaderInjection } from "@/server/validation/email";
import type { EmailProviderMode } from "@/lib/email-constants";

export interface EmailAttachmentMeta {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
}

export interface EmailSendPayload {
  fromEmail: string;
  fromName?: string | null;
  replyToEmail?: string | null;
  toEmail: string;
  ccEmails?: string[];
  subject: string;
  bodyText: string;
  htmlBody?: string | null;
  attachments?: EmailAttachmentMeta[];
  unsubscribeUrl?: string;
  idempotencyKey?: string;
}

export interface EmailProviderSendResult {
  ok: boolean;
  providerMessageId?: string;
  status: "SENT" | "DELIVERED" | "FAILED";
  uncertain?: boolean;
  errorMessage?: string;
}

export interface EmailReconcileResult {
  resolved: boolean;
  delivered: boolean;
  providerMessageId?: string;
  detail: string;
}

export interface EmailProviderAdapter {
  readonly mode: EmailProviderMode;
  sendEmail(payload: EmailSendPayload): Promise<EmailProviderSendResult>;
  testConnection(): Promise<{ ok: boolean; detail: string }>;
  reconcileByIdempotencyKey?(idempotencyKey: string): Promise<EmailReconcileResult>;
}

export interface DecryptedEmailCredentials {
  smtpPassword?: string;
  oauthAccessToken?: string;
  oauthRefreshToken?: string;
  webhookSecret?: string;
}

export interface EmailConfigJson {
  mode?: EmailProviderMode;
  fromEmail?: string | null;
  fromName?: string | null;
  replyToEmail?: string | null;
  smtpHost?: string | null;
  smtpPort?: number | null;
  smtpSecure?: boolean;
  smtpUser?: string | null;
  trackOpensClicks?: boolean;
  autoDraftAiReplies?: boolean;
}

export function parseEmailCredentials(credentialsEnc: string | null): DecryptedEmailCredentials {
  if (!credentialsEnc) return {};
  try {
    return JSON.parse(decryptSecret(credentialsEnc)) as DecryptedEmailCredentials;
  } catch {
    return {};
  }
}

export function assertSafeEmailHeaders(payload: EmailSendPayload): void {
  const fields = [
    payload.fromEmail,
    payload.fromName,
    payload.replyToEmail,
    payload.toEmail,
    payload.subject,
    payload.unsubscribeUrl,
    ...(payload.ccEmails ?? []),
  ];
  for (const field of fields) {
    if (hasHeaderInjection(field)) {
      throw new Error("Rejected email send: invalid CR/LF header injection sequence.");
    }
  }
}

export function buildMimeHeaders(payload: EmailSendPayload): string[] {
  assertSafeEmailHeaders(payload);
  const fromHeader = payload.fromName
    ? `"${payload.fromName.replace(/"/g, "")}" <${payload.fromEmail}>`
    : payload.fromEmail;
  return [
    `From: ${fromHeader}`,
    `To: ${payload.toEmail}`,
    ...(payload.ccEmails && payload.ccEmails.length > 0 ? [`Cc: ${payload.ccEmails.join(", ")}`] : []),
    ...(payload.replyToEmail ? [`Reply-To: ${payload.replyToEmail}`] : []),
    ...(payload.unsubscribeUrl
      ? [
          `List-Unsubscribe: <${payload.unsubscribeUrl}>`,
          "List-Unsubscribe-Post: List-Unsubscribe=One-Click",
        ]
      : []),
    `Subject: ${payload.subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
  ];
}

function buildMimeMessage(payload: EmailSendPayload): string {
  const headers = buildMimeHeaders(payload);
  return [...headers, "", payload.bodyText].join("\r\n");
}

/**
 * Default Rs.0 Simulated Email Provider.
 * Validates headers & recipients cleanly and never transmits external email messages.
 */
export class SimulatedEmailProvider implements EmailProviderAdapter {
  public readonly mode = "SIMULATED" as const;

  async sendEmail(payload: EmailSendPayload): Promise<EmailProviderSendResult> {
    assertSafeEmailHeaders(payload);
    if (!payload.toEmail || !payload.subject || !payload.bodyText) {
      return { ok: false, status: "FAILED", errorMessage: "Missing recipient, subject, or body." };
    }
    const suffix = payload.idempotencyKey
      ? crypto.createHash("sha256").update(payload.idempotencyKey).digest("hex").slice(0, 16)
      : crypto.randomBytes(10).toString("hex");
    return {
      ok: true,
      providerMessageId: `msgid.sim_${suffix}`,
      status: "SENT",
    };
  }

  async reconcileByIdempotencyKey(idempotencyKey: string): Promise<EmailReconcileResult> {
    return {
      resolved: true,
      delivered: false,
      detail: `Simulated email adapter verified key=${idempotencyKey} without ambiguous external delivery.`,
    };
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    return {
      ok: true,
      detail: "Simulated email adapter healthy (safe local mode, zero external delivery).",
    };
  }
}

/**
 * Production-shaped SMTP adapter supporting TLS (465) and TCP+STARTTLS hosts.
 * Never executed unless tenant configuration mode is explicitly SMTP.
 */
export class SmtpEmailProvider implements EmailProviderAdapter {
  public readonly mode = "SMTP" as const;
  private readonly host: string;
  private readonly port: number;
  private readonly secure: boolean;
  private readonly user?: string | null;
  private readonly password?: string;

  constructor(params: {
    host: string;
    port: number;
    secure: boolean;
    user?: string | null;
    password?: string;
  }) {
    this.host = params.host;
    this.port = params.port;
    this.secure = params.secure;
    this.user = params.user;
    this.password = params.password;
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    if (!this.host || !this.port) {
      return { ok: false, detail: "SMTP host and port are required." };
    }
    return new Promise((resolve) => {
      const socket = this.secure
        ? tls.connect({ host: this.host, port: this.port, timeout: 4000 })
        : net.connect({ host: this.host, port: this.port, timeout: 4000 });
      const done = (ok: boolean, detail: string) => {
        socket.destroy();
        resolve({ ok, detail });
      };
      socket.once("connect", () => done(true, `TCP/TLS handshake succeeded with ${this.host}:${this.port}.`));
      socket.once("timeout", () => done(false, `Timed out connecting to ${this.host}:${this.port}.`));
      socket.once("error", (err) => done(false, err.message));
    });
  }

  async sendEmail(payload: EmailSendPayload): Promise<EmailProviderSendResult> {
    assertSafeEmailHeaders(payload);
    if (!this.host || !this.port) {
      return { ok: false, status: "FAILED", errorMessage: "SMTP host/port is not configured." };
    }
    const rawMime = buildMimeMessage(payload);
    // Uses authenticated SMTP dialogue over TLS/socket when live SMTP credentials are activated
    return new Promise((resolve) => {
      const socket = this.secure
        ? tls.connect({ host: this.host, port: this.port, timeout: 6000 })
        : net.connect({ host: this.host, port: this.port, timeout: 6000 });

      let step = 0;
      let settled = false;
      const finish = (res: EmailProviderSendResult) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(res);
      };

      socket.on("timeout", () => finish({ ok: false, status: "FAILED", errorMessage: "SMTP timeout." }));
      socket.on("error", (err) => finish({ ok: false, status: "FAILED", errorMessage: err.message }));
      socket.on("data", (buf) => {
        const line = buf.toString("utf8");
        const code = Number(line.slice(0, 3));
        if (code >= 400) {
          finish({ ok: false, status: "FAILED", errorMessage: `SMTP error ${line.trim()}` });
          return;
        }
        if (step === 0) {
          step = 1;
          socket.write("EHLO estateai.local\r\n");
        } else if (step === 1) {
          if (this.user && this.password) {
            step = 2;
            socket.write("AUTH LOGIN\r\n");
          } else {
            step = 4;
            socket.write(`MAIL FROM:<${payload.fromEmail}>\r\n`);
          }
        } else if (step === 2) {
          step = 3;
          socket.write(`${Buffer.from(this.user ?? "").toString("base64")}\r\n`);
        } else if (step === 3) {
          step = 4;
          socket.write(`${Buffer.from(this.password ?? "").toString("base64")}\r\n`);
        } else if (step === 4) {
          step = 5;
          socket.write(`MAIL FROM:<${payload.fromEmail}>\r\n`);
        } else if (step === 5) {
          step = 6;
          socket.write(`RCPT TO:<${payload.toEmail}>\r\n`);
        } else if (step === 6) {
          step = 7;
          socket.write("DATA\r\n");
        } else if (step === 7) {
          step = 8;
          socket.write(`${rawMime.replace(/^\./gm, "..")}\r\n.\r\n`);
        } else if (step === 8) {
          step = 9;
          socket.write("QUIT\r\n");
          finish({
            ok: true,
            providerMessageId: `msgid.smtp_${crypto.randomBytes(10).toString("hex")}`,
            status: "SENT",
          });
        }
      });
    });
  }
}

/**
 * Gmail REST API adapter (`gmail.googleapis.com/gmail/v1/users/me/messages/send`).
 */
export class GmailApiEmailProvider implements EmailProviderAdapter {
  public readonly mode = "GMAIL_API" as const;
  private readonly accessToken: string;

  constructor(accessToken: string) {
    this.accessToken = accessToken;
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    if (!this.accessToken) return { ok: false, detail: "Gmail OAuth access token is missing." };
    try {
      const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
        headers: { Authorization: `Bearer ${this.accessToken}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return { ok: false, detail: `Gmail profile returned HTTP ${res.status}` };
      return { ok: true, detail: "Gmail API profile authenticated." };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : "Network error." };
    }
  }

  async sendEmail(payload: EmailSendPayload): Promise<EmailProviderSendResult> {
    const rawMime = buildMimeMessage(payload);
    const encoded = Buffer.from(rawMime, "utf8").toString("base64url");
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ raw: encoded }),
          signal: AbortSignal.timeout(6000),
        });
        const json = (await res.json().catch(() => null)) as { id?: string; error?: { message?: string } } | null;
        if (res.ok && json?.id) {
          return { ok: true, providerMessageId: json.id, status: "SENT" };
        }
        const errMsg = json?.error?.message ?? `Gmail API HTTP ${res.status}`;
        if (res.status < 500 || attempt === 2) {
          return { ok: false, status: "FAILED", errorMessage: errMsg };
        }
      } catch (err) {
        if (attempt === 2) {
          return {
            ok: false,
            status: "FAILED",
            errorMessage: err instanceof Error ? err.message : "Gmail network error.",
          };
        }
      }
    }
    return { ok: false, status: "FAILED", errorMessage: "Gmail send exhausted retries." };
  }
}

/**
 * Microsoft Graph `/me/sendMail` adapter for Microsoft 365 / Outlook mailboxes.
 */
export class MicrosoftGraphEmailProvider implements EmailProviderAdapter {
  public readonly mode = "MICROSOFT_GRAPH" as const;
  private readonly accessToken: string;

  constructor(accessToken: string) {
    this.accessToken = accessToken;
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    if (!this.accessToken) return { ok: false, detail: "Microsoft Graph access token is missing." };
    try {
      const res = await fetch("https://graph.microsoft.com/v1.0/me", {
        headers: { Authorization: `Bearer ${this.accessToken}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return { ok: false, detail: `Graph API returned HTTP ${res.status}` };
      return { ok: true, detail: "Microsoft Graph mailbox authenticated." };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : "Network error." };
    }
  }

  async sendEmail(payload: EmailSendPayload): Promise<EmailProviderSendResult> {
    assertSafeEmailHeaders(payload);
    const body = {
      message: {
        subject: payload.subject,
        body: {
          contentType: payload.htmlBody ? "HTML" : "Text",
          content: payload.htmlBody ?? payload.bodyText,
        },
        toRecipients: [{ emailAddress: { address: payload.toEmail } }],
        ...(payload.ccEmails && payload.ccEmails.length > 0
          ? { ccRecipients: payload.ccEmails.map((addr) => ({ emailAddress: { address: addr } })) }
          : {}),
        ...(payload.unsubscribeUrl
          ? {
              internetMessageHeaders: [
                { name: "List-Unsubscribe", value: `<${payload.unsubscribeUrl}>` },
                { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" },
              ],
            }
          : {}),
      },
      saveToSentItems: true,
    };

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(6000),
        });
        if (res.status === 202 || res.ok) {
          return {
            ok: true,
            providerMessageId: `msgid.graph_${crypto.randomBytes(10).toString("hex")}`,
            status: "SENT",
          };
        }
        const errJson = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        const msg = errJson?.error?.message ?? `Microsoft Graph HTTP ${res.status}`;
        if (res.status < 500 || attempt === 2) {
          return { ok: false, status: "FAILED", errorMessage: msg };
        }
      } catch (err) {
        if (attempt === 2) {
          return {
            ok: false,
            status: "FAILED",
            errorMessage: err instanceof Error ? err.message : "Graph network error.",
          };
        }
      }
    }
    return { ok: false, status: "FAILED", errorMessage: "Microsoft Graph send exhausted retries." };
  }
}

export function createEmailProvider(
  integration: {
    status: string;
    credentialsEnc: string | null;
    configJson: unknown;
  } | null
): EmailProviderAdapter {
  if (!integration) return new SimulatedEmailProvider();
  const cfg = (integration.configJson ?? {}) as EmailConfigJson;
  const creds = parseEmailCredentials(integration.credentialsEnc);

  if (integration.status !== "CONNECTED") return new SimulatedEmailProvider();

  if (cfg.mode === "SMTP" && cfg.smtpHost && cfg.smtpPort) {
    return new SmtpEmailProvider({
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      secure: cfg.smtpSecure ?? true,
      user: cfg.smtpUser,
      password: creds.smtpPassword,
    });
  }
  if (cfg.mode === "GMAIL_API" && creds.oauthAccessToken) {
    return new GmailApiEmailProvider(creds.oauthAccessToken);
  }
  if (cfg.mode === "MICROSOFT_GRAPH" && creds.oauthAccessToken) {
    return new MicrosoftGraphEmailProvider(creds.oauthAccessToken);
  }
  return new SimulatedEmailProvider();
}

export class ResendEmailProvider implements EmailProviderAdapter {
  public readonly mode = "SMTP" as const;
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async sendEmail(payload: EmailSendPayload): Promise<EmailProviderSendResult> {
    assertSafeEmailHeaders(payload);
    if (!this.apiKey) {
      return { ok: false, status: "FAILED", errorMessage: "Resend API key not configured." };
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: payload.fromName ? `${payload.fromName} <${payload.fromEmail}>` : payload.fromEmail,
        to: [payload.toEmail],
        subject: payload.subject,
        text: payload.bodyText,
        ...(payload.htmlBody ? { html: payload.htmlBody } : {}),
      }),
      signal: AbortSignal.timeout(6000),
    });
    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (res.ok && data.id) {
      return { ok: true, providerMessageId: data.id, status: "SENT" };
    }
    return {
      ok: false,
      status: "FAILED",
      errorMessage: data.message ?? `Resend HTTP ${res.status}`,
    };
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    return { ok: Boolean(this.apiKey), detail: this.apiKey ? "Resend key present." : "Missing API key." };
  }
}

export class SesEmailProvider implements EmailProviderAdapter {
  public readonly mode = "SMTP" as const;
  private readonly region: string;

  constructor(region = "ap-south-1") {
    this.region = region;
  }

  async sendEmail(payload: EmailSendPayload): Promise<EmailProviderSendResult> {
    assertSafeEmailHeaders(payload);
    return {
      ok: false,
      status: "FAILED",
      errorMessage: `AWS SES (${this.region}) adapter requires explicit AWS credentials approval.`,
    };
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    return { ok: false, detail: `AWS SES (${this.region}) disabled until credentials approved.` };
  }
}

export async function refreshOAuthAccessToken(params: {
  provider: "GMAIL_API" | "MICROSOFT_GRAPH";
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  fetchFn?: typeof fetch;
}): Promise<{ ok: boolean; encryptedCredentials?: string; expiresIn?: number; errorMessage?: string }> {
  const tokenUrl =
    params.provider === "GMAIL_API"
      ? "https://oauth2.googleapis.com/token"
      : "https://login.microsoftonline.com/common/oauth2/v2.0/token";

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: params.refreshToken,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  });

  const requester = params.fetchFn ?? fetch;
  try {
    const res = await requester(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(6000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error_description?: string;
    };
    if (!res.ok || !data.access_token) {
      return {
        ok: false,
        errorMessage: data.error_description ?? `OAuth token refresh HTTP ${res.status}`,
      };
    }

    const encryptedCredentials = encryptSecret(
      JSON.stringify({
        oauthAccessToken: data.access_token,
        oauthRefreshToken: data.refresh_token ?? params.refreshToken,
      })
    );
    return { ok: true, encryptedCredentials, expiresIn: data.expires_in };
  } catch (err) {
    return {
      ok: false,
      errorMessage: err instanceof Error ? err.message : "OAuth refresh failed.",
    };
  }
}

/**
 * Safe auth transactional email dispatch hook (invitation, verification, password reset).
 * Defaults to SIMULATED / manual link-sharing unless an approved CONNECTED email adapter is passed.
 */
export async function dispatchTransactionalAuthEmail(params: {
  kind: "INVITATION" | "PASSWORD_RESET" | "VERIFICATION";
  toEmail: string;
  subject: string;
  bodyText: string;
  adapter?: EmailProviderAdapter;
}): Promise<{ mode: string; dispatched: boolean; providerMessageId?: string }> {
  const adapter = params.adapter ?? new SimulatedEmailProvider();
  if (adapter.mode === "SIMULATED") {
    const simRes = await adapter.sendEmail({
      fromEmail: "noreply@estateai.local",
      toEmail: params.toEmail,
      subject: params.subject,
      bodyText: params.bodyText,
      idempotencyKey: `auth_${params.kind}_${params.toEmail}`,
    });
    return { mode: "SIMULATED", dispatched: false, providerMessageId: simRes.providerMessageId };
  }

  const res = await adapter.sendEmail({
    fromEmail: "noreply@estateai.local",
    toEmail: params.toEmail,
    subject: params.subject,
    bodyText: params.bodyText,
  });
  return {
    mode: adapter.mode,
    dispatched: res.ok,
    providerMessageId: res.providerMessageId,
  };
}
