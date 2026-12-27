import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db/prisma";
import { AuthorizationError } from "@/server/security/rbac";

export const DEFAULT_WEBHOOK_REPLAY_TOLERANCE_SECONDS = 300;

/**
 * Validates a webhook timestamp header (Unix seconds or ISO-8601) against a 300-second replay window.
 */
export function verifyWebhookTimestamp(
  timestampHeader: string | null,
  toleranceSeconds = DEFAULT_WEBHOOK_REPLAY_TOLERANCE_SECONDS,
  nowSeconds = Math.floor(Date.now() / 1000)
): { valid: boolean; reason?: string } {
  if (!timestampHeader || !timestampHeader.trim()) {
    return { valid: false, reason: "Missing webhook timestamp header." };
  }
  const trimmed = timestampHeader.trim();
  const numeric = Number(trimmed);
  let eventSeconds: number;
  if (Number.isFinite(numeric)) {
    eventSeconds = numeric > 1e12 ? Math.floor(numeric / 1000) : Math.floor(numeric);
  } else {
    const parsedMs = Date.parse(trimmed);
    if (!Number.isFinite(parsedMs)) {
      return { valid: false, reason: "Invalid webhook timestamp format." };
    }
    eventSeconds = Math.floor(parsedMs / 1000);
  }

  if (Math.abs(nowSeconds - eventSeconds) > toleranceSeconds) {
    return { valid: false, reason: "Webhook timestamp outside allowed replay window." };
  }
  return { valid: true };
}

export function assertValidWebhookTimestamp(
  timestampHeader: string | null,
  toleranceSeconds = DEFAULT_WEBHOOK_REPLAY_TOLERANCE_SECONDS,
  nowSeconds = Math.floor(Date.now() / 1000)
): void {
  const res = verifyWebhookTimestamp(timestampHeader, toleranceSeconds, nowSeconds);
  if (!res.valid) {
    throw new AuthorizationError(
      res.reason ?? "Webhook replay timestamp rejected.",
      "WEBHOOK_REPLAY_REJECTED",
      401
    );
  }
}

export function verifyHmacSha256Signature(params: {
  payload: string;
  signatureHeader: string | null;
  secret: string;
  prefix?: string;
}): boolean {
  if (!params.signatureHeader || !params.secret) {
    return false;
  }
  const expectedHex = crypto
    .createHmac("sha256", params.secret)
    .update(params.payload)
    .digest("hex");
  const expectedFull = `${params.prefix ?? ""}${expectedHex}`;
  const providedBuf = Buffer.from(params.signatureHeader.trim(), "utf8");
  const expectedBuf = Buffer.from(expectedFull, "utf8");
  if (providedBuf.length === 0 || providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Executes a narrow transaction-local lookup on `integrations` with `app.webhook_lookup = 'true'`
 * so NOBYPASSRLS runtime role (`estateai_app`) can resolve tenant webhook integrations cleanly.
 */
export async function withWebhookIntegrationLookup<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.webhook_lookup', 'true', true)`;
    return fn(tx);
  });
}
