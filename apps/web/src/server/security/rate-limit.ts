import crypto from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { NextRequest, NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import { apiError } from "@/server/http/api-response";

export interface RedisTarget {
  protocol: "redis:" | "rediss:";
  host: string;
  port: number;
  username?: string;
  password?: string;
  db: number;
}

const MAX_LOCAL_RATE_LIMIT_ENTRIES = 10_000;
const localRateLimitStore = new Map<string, { count: number; expiresAt: number }>();

export function resetLocalRateLimitFallbackForTest(): void {
  localRateLimitStore.clear();
}

export function getLocalRateLimitFallbackSizeForTest(): number {
  return localRateLimitStore.size;
}

/**
 * Bounded per-instance in-memory fixed-window counter used when Redis is
 * unavailable, times out, or rejects a command.
 */
export function incrementLocalFallback(key: string, windowSeconds: number): number {
  const now = Date.now();
  const existing = localRateLimitStore.get(key);
  if (existing && existing.expiresAt > now) {
    existing.count += 1;
    return existing.count;
  }

  if (existing) {
    localRateLimitStore.delete(key);
  }

  if (localRateLimitStore.size >= MAX_LOCAL_RATE_LIMIT_ENTRIES) {
    for (const [entryKey, entryVal] of localRateLimitStore) {
      if (entryVal.expiresAt <= now) {
        localRateLimitStore.delete(entryKey);
      }
      if (localRateLimitStore.size < MAX_LOCAL_RATE_LIMIT_ENTRIES) {
        break;
      }
    }
    if (localRateLimitStore.size >= MAX_LOCAL_RATE_LIMIT_ENTRIES) {
      const oldestKey = localRateLimitStore.keys().next().value;
      if (oldestKey !== undefined) {
        localRateLimitStore.delete(oldestKey);
      }
    }
  }

  const expiresAt = now + windowSeconds * 1000;
  localRateLimitStore.set(key, { count: 1, expiresAt });
  return 1;
}

export function parseRedisUrlTarget(rawUrl: string): RedisTarget {
  try {
    const parsed = new URL(rawUrl);
    const protocol = parsed.protocol === "rediss:" ? "rediss:" : "redis:";
    const dbNum = Number(parsed.pathname.replace("/", "") || "0");
    return {
      protocol,
      host: parsed.hostname || "127.0.0.1",
      port: Number(parsed.port || (protocol === "rediss:" ? 6380 : 6379)),
      username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
      db: Number.isFinite(dbNum) && dbNum >= 0 ? dbNum : 0,
    };
  } catch {
    return { protocol: "redis:", host: "127.0.0.1", port: 6380, db: 0 };
  }
}

/**
 * Extract the client IP safely without trusting client-spoofed forwarding headers.
 * - When TRUSTED_PROXY_IPS is empty, forwarding headers are NOT trusted (returns null).
 * - When TRUSTED_PROXY_IPS is "*", single-hop proxy headers (x-real-ip or rightmost x-forwarded-for) are used.
 * - When TRUSTED_PROXY_IPS lists proxy IPs, x-forwarded-for is walked right-to-left skipping trusted proxies.
 */
export function extractTrustedClientIp(
  request: Pick<NextRequest, "headers">,
  trustedProxiesCsv?: string
): string | null {
  const configured = (
    trustedProxiesCsv !== undefined
      ? trustedProxiesCsv
      : (() => {
          try {
            return getServerEnv().TRUSTED_PROXY_IPS;
          } catch {
            return "";
          }
        })()
  ).trim();

  if (!configured) {
    return null;
  }

  const realIp = request.headers.get("x-real-ip")?.trim() || null;
  const forwardedRaw = request.headers.get("x-forwarded-for");
  const forwardedParts = forwardedRaw
    ? forwardedRaw
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
    : [];

  if (configured === "*") {
    if (realIp) {
      return realIp;
    }
    if (forwardedParts.length > 0) {
      return forwardedParts[forwardedParts.length - 1];
    }
    return null;
  }

  const trustedSet = new Set(
    configured
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && item !== "*")
  );

  if (trustedSet.size === 0) {
    return null;
  }

  for (let i = forwardedParts.length - 1; i >= 0; i -= 1) {
    if (!trustedSet.has(forwardedParts[i])) {
      return forwardedParts[i];
    }
  }
  if (realIp && !trustedSet.has(realIp)) {
    return realIp;
  }
  return null;
}

export async function incrementRedisFixedWindow(
  key: string,
  windowSeconds: number,
  redisUrl?: string
): Promise<number | null> {
  const targetUrl =
    redisUrl ??
    (() => {
      try {
        return getServerEnv().REDIS_URL;
      } catch {
        return "redis://127.0.0.1:6380/0";
      }
    })();

  const { protocol, host, port, username, password, db } = parseRedisUrlTarget(targetUrl);

  return new Promise<number | null>((resolve) => {
    const socket =
      protocol === "rediss:"
        ? tls.connect({ host, port, servername: host })
        : net.createConnection({ host, port });

    let settled = false;
    let buf = "";
    const expectedOkReplies = (password ? 1 : 0) + (db > 0 ? 1 : 0);

    const done = (val: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(val);
    };

    const timer = setTimeout(() => done(null), 600);
    socket.on("error", () => {
      clearTimeout(timer);
      done(null);
    });

    const sendPipeline = () => {
      const cmd = (args: string[]) =>
        `*${args.length}\r\n` +
        args.map((a) => `$${Buffer.byteLength(a, "utf8")}\r\n${a}\r\n`).join("");

      let pipeline = "";
      if (password && username) {
        pipeline += cmd(["AUTH", username, password]);
      } else if (password) {
        pipeline += cmd(["AUTH", password]);
      }
      if (db > 0) {
        pipeline += cmd(["SELECT", String(db)]);
      }
      pipeline += cmd(["INCR", key]);
      pipeline += cmd(["EXPIRE", key, String(windowSeconds)]);
      socket.write(pipeline);
    };

    if (protocol === "rediss:") {
      socket.on("secureConnect", sendPipeline);
    } else {
      socket.on("connect", sendPipeline);
    }

    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\r\n");
      if (lines.some((line) => line.startsWith("-"))) {
        clearTimeout(timer);
        done(null);
        return;
      }
      const completeLines = lines.slice(0, -1);
      if (completeLines.length > expectedOkReplies) {
        const incrReply = completeLines[expectedOkReplies];
        if (incrReply && incrReply.startsWith(":")) {
          const parsed = Number(incrReply.slice(1));
          clearTimeout(timer);
          done(Number.isFinite(parsed) && parsed > 0 ? parsed : null);
        }
      }
    });
  });
}

export type RateLimitCounter = (
  key: string,
  windowSeconds: number
) => Promise<number | null>;

let customRateLimitCounterForTest: RateLimitCounter | null = null;

export function setRateLimitCounterForTest(counter: RateLimitCounter | null): void {
  customRateLimitCounterForTest = counter;
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export interface AuthRateLimitOptions {
  action: "login" | "register" | "password_reset_complete" | "invitation_accept";
  request: NextRequest;
  requestId: string;
  ipLimit?: number;
  identifier?: string | null;
  identifierLimit?: number;
  windowSeconds?: number;
}

/**
 * Shared Redis-backed fixed-window rate limiter for public authentication endpoints.
 * Falls back to a bounded in-memory fixed-window limiter if Redis is unavailable,
 * times out, or rejects a command — preventing fail-open bypasses while preserving
 * normal authentication behavior.
 */
export async function enforceAuthRateLimit(
  options: AuthRateLimitOptions
): Promise<NextResponse | null> {
  const windowSeconds = options.windowSeconds ?? 900; // 15 minutes
  const ipLimit = options.ipLimit ?? 20;
  const identifierLimit = options.identifierLimit ?? 10;
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const counter = customRateLimitCounterForTest ?? incrementRedisFixedWindow;

  const clientIp = extractTrustedClientIp(options.request);
  const ipBucketKey = clientIp
    ? `estateai:auth_rl:${options.action}:ip:${sha256Hex(clientIp)}:${bucket}`
    : `estateai:auth_rl:${options.action}:ip:untrusted:${bucket}`;

  const keysToCheck: Array<{ key: string; limit: number }> = [
    { key: ipBucketKey, limit: ipLimit },
  ];

  const normalizedIdentifier = options.identifier?.trim().toLowerCase();
  if (normalizedIdentifier) {
    keysToCheck.push({
      key: `estateai:auth_rl:${options.action}:id:${sha256Hex(normalizedIdentifier)}:${bucket}`,
      limit: identifierLimit,
    });
  }

  const counts = await Promise.all(
    keysToCheck.map(async (entry) => {
      try {
        const redisCount = await counter(entry.key, windowSeconds);
        if (redisCount !== null) {
          return redisCount;
        }
      } catch {
        // Fall through to bounded local fallback
      }
      return incrementLocalFallback(entry.key, windowSeconds);
    })
  );

  const exceeded = counts.some((count, idx) => count > keysToCheck[idx].limit);
  if (!exceeded) {
    return null;
  }

  const response = apiError({
    code: "RATE_LIMIT_EXCEEDED",
    message: "Too many requests. Please try again later.",
    status: 429,
    requestId: options.requestId,
  });
  response.headers.set("Retry-After", String(windowSeconds));
  response.headers.set("Cache-Control", "no-store, private");
  return response;
}

/**
 * Provider-safe rate limiter for inbound webhook endpoints.
 * Protects against unauthenticated flood amplification without blocking
 * legitimate bursts of provider callbacks (default: 300 req / 60s per IP).
 */
export async function enforceWebhookRateLimit(options: {
  channel: "whatsapp" | "email" | "voice" | "billing";
  request: NextRequest;
  requestId: string;
  ipLimit?: number;
  windowSeconds?: number;
}): Promise<NextResponse | null> {
  const windowSeconds = options.windowSeconds ?? 60;
  const ipLimit = options.ipLimit ?? 300;
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const counter = customRateLimitCounterForTest ?? incrementRedisFixedWindow;
  const clientIp = extractTrustedClientIp(options.request);
  const key = clientIp
    ? `estateai:webhook_rl:${options.channel}:ip:${sha256Hex(clientIp)}:${bucket}`
    : `estateai:webhook_rl:${options.channel}:ip:untrusted:${bucket}`;

  let count: number;
  try {
    const redisCount = await counter(key, windowSeconds);
    count = redisCount !== null ? redisCount : incrementLocalFallback(key, windowSeconds);
  } catch {
    count = incrementLocalFallback(key, windowSeconds);
  }

  if (count <= ipLimit) {
    return null;
  }

  const response = apiError({
    code: "WEBHOOK_RATE_LIMIT_EXCEEDED",
    message: "Webhook rate limit exceeded. Retry shortly.",
    status: 429,
    requestId: options.requestId,
  });
  response.headers.set("Retry-After", String(windowSeconds));
  response.headers.set("Cache-Control", "no-store, private");
  return response;
}
