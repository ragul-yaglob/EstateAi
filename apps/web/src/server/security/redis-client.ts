import net from "node:net";
import tls from "node:tls";
import { getServerEnv } from "@/lib/env";

export interface RedisTarget {
  protocol: "redis:" | "rediss:";
  host: string;
  port: number;
  username?: string;
  password?: string;
  db: number;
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

export function encodeRespCommand(args: string[]): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    out += `$${Buffer.byteLength(arg, "utf8")}\r\n${arg}\r\n`;
  }
  return out;
}

function resolveRedisUrl(override?: string): string {
  if (override) return override;
  try {
    return getServerEnv().REDIS_URL;
  } catch {
    return "redis://127.0.0.1:6380/0";
  }
}

function openRedisSocket(target: RedisTarget): net.Socket | tls.TLSSocket {
  return target.protocol === "rediss:"
    ? tls.connect({ host: target.host, port: target.port, servername: target.host })
    : net.createConnection({ host: target.host, port: target.port });
}

function buildAuthPrefix(target: RedisTarget): { prefix: string; okCount: number } {
  let prefix = "";
  let okCount = 0;
  if (target.password && target.username) {
    prefix += encodeRespCommand(["AUTH", target.username, target.password]);
    okCount += 1;
  } else if (target.password) {
    prefix += encodeRespCommand(["AUTH", target.password]);
    okCount += 1;
  }
  if (target.db > 0) {
    prefix += encodeRespCommand(["SELECT", String(target.db)]);
    okCount += 1;
  }
  return { prefix, okCount };
}

export async function incrementRedisFixedWindow(
  key: string,
  windowSeconds: number,
  redisUrl?: string,
  timeoutMs = 600
): Promise<number | null> {
  const target = parseRedisUrlTarget(resolveRedisUrl(redisUrl));
  const { prefix, okCount } = buildAuthPrefix(target);

  return new Promise<number | null>((resolve) => {
    const socket = openRedisSocket(target);
    let settled = false;
    let buf = "";

    const done = (val: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(val);
    };

    const timer = setTimeout(() => done(null), timeoutMs);
    socket.on("error", () => {
      clearTimeout(timer);
      done(null);
    });

    const sendPipeline = () => {
      const pipeline =
        prefix +
        encodeRespCommand(["INCR", key]) +
        encodeRespCommand(["EXPIRE", key, String(windowSeconds)]);
      socket.write(pipeline);
    };

    socket.on(target.protocol === "rediss:" ? "secureConnect" : "connect", sendPipeline);
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\r\n");
      if (lines.some((line) => line.startsWith("-"))) {
        clearTimeout(timer);
        done(null);
        return;
      }
      const completeLines = lines.slice(0, -1);
      if (completeLines.length > okCount) {
        const incrReply = completeLines[okCount];
        if (incrReply && incrReply.startsWith(":")) {
          const parsed = Number(incrReply.slice(1));
          clearTimeout(timer);
          done(Number.isFinite(parsed) && parsed > 0 ? parsed : null);
        }
      }
    });
  });
}

export async function readRedisKeyTls(
  key: string,
  timeoutMs = 1500,
  redisUrl?: string
): Promise<{ connected: boolean; value: string | null }> {
  const target = parseRedisUrlTarget(resolveRedisUrl(redisUrl));
  const { prefix, okCount } = buildAuthPrefix(target);

  return new Promise((resolve) => {
    const socket = openRedisSocket(target);
    let buffer = "";
    let settled = false;

    const finish = (connected: boolean, value: string | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ connected, value });
    };

    const timer = setTimeout(() => finish(false, null), timeoutMs);
    socket.on("error", () => {
      clearTimeout(timer);
      finish(false, null);
    });

    const sendPipeline = () => {
      socket.write(
        prefix + encodeRespCommand(["GET", key]) + encodeRespCommand(["QUIT"])
      );
    };

    socket.on(target.protocol === "rediss:" ? "secureConnect" : "connect", sendPipeline);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\r\n");
      if (lines.some((line) => line.startsWith("-"))) {
        clearTimeout(timer);
        finish(false, null);
        return;
      }

      let idx = 0;
      let skipped = 0;
      while (idx < lines.length && skipped < okCount) {
        if (lines[idx].startsWith("+")) skipped += 1;
        idx += 1;
      }
      if (idx < lines.length) {
        const marker = lines[idx];
        if (marker === "$-1") {
          clearTimeout(timer);
          finish(true, null);
        } else if (marker?.startsWith("$") && idx + 1 < lines.length) {
          const expectedLen = Number(marker.slice(1));
          const val = lines[idx + 1] ?? "";
          if (Buffer.byteLength(val, "utf8") >= expectedLen) {
            clearTimeout(timer);
            finish(true, val);
          }
        }
      }
    });
  });
}

export async function deleteRedisKeysTls(
  keys: string[],
  timeoutMs = 1500,
  redisUrl?: string
): Promise<number> {
  if (keys.length === 0) return 0;
  const target = parseRedisUrlTarget(resolveRedisUrl(redisUrl));
  const { prefix, okCount } = buildAuthPrefix(target);

  return new Promise<number>((resolve) => {
    const socket = openRedisSocket(target);
    let buffer = "";
    let settled = false;

    const finish = (deleted: number) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(deleted);
    };

    const timer = setTimeout(() => finish(0), timeoutMs);
    socket.on("error", () => {
      clearTimeout(timer);
      finish(0);
    });

    const sendPipeline = () => {
      socket.write(prefix + encodeRespCommand(["DEL", ...keys]));
    };

    socket.on(target.protocol === "rediss:" ? "secureConnect" : "connect", sendPipeline);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\r\n");
      if (lines.some((line) => line.startsWith("-"))) {
        clearTimeout(timer);
        finish(0);
        return;
      }
      const completeLines = lines.slice(0, -1);
      if (completeLines.length > okCount) {
        const delReply = completeLines[okCount];
        if (delReply && delReply.startsWith(":")) {
          clearTimeout(timer);
          finish(Number(delReply.slice(1)) || 0);
        }
      }
    });
  });
}
