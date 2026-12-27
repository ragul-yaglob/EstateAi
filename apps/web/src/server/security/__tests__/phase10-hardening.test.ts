import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auditProductionEnvReadiness, getServerEnv, resetServerEnvCacheForTest } from "@/lib/env";
import { getSecurityHeaders } from "../../../../next.config";
import {
  enforceAuthRateLimit,
  extractTrustedClientIp,
  getLocalRateLimitFallbackSizeForTest,
  parseRedisUrlTarget,
  resetLocalRateLimitFallbackForTest,
  setRateLimitCounterForTest,
} from "@/server/security/rate-limit";
import { GET as getHealth } from "@/app/api/v1/health/route";
import { GET as getReady } from "@/app/api/v1/ready/route";
import { POST as postLogin } from "@/app/api/v1/auth/login/route";

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
  },
}));

vi.mock("@/server/clients/ai-service", () => ({
  checkAiServiceHealth: vi.fn().mockResolvedValue({
    reachable: true,
    status: "ok",
  }),
}));

vi.mock("@/server/security/session", () => ({
  SESSION_COOKIE_NAME: "estateai_session",
  resolveAuthContextFromToken: vi.fn().mockResolvedValue(null),
}));

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  resetServerEnvCacheForTest();
  setRateLimitCounterForTest(null);
  resetLocalRateLimitFallbackForTest();
});

describe("Phase 10 production hardening", () => {
  it("rejects default or trivial ENCRYPTION_MASTER_KEY in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.DATABASE_URL = "postgresql://estateai_app:pw@db.example.com:5432/postgres?sslmode=require";
    process.env.SESSION_SECRET = "prod_session_secret_0000000000000000000000000000000000000000001";
    process.env.INTERNAL_SERVICE_SECRET = "prod_internal_secret_000000000000000000000000000000000000000002";
    process.env.ENCRYPTION_MASTER_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    resetServerEnvCacheForTest();
    expect(() => getServerEnv()).toThrow(/ENCRYPTION_MASTER_KEY/);

    process.env.ENCRYPTION_MASTER_KEY =
      "f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f00";
    resetServerEnvCacheForTest();
    expect(getServerEnv().ENCRYPTION_MASTER_KEY).toHaveLength(64);
    vi.unstubAllEnvs();
  });

  it("extracts trusted client IP and blocks client-spoofed X-Forwarded-For", () => {
    const spoofedReq = new NextRequest("https://app.example.com/api/v1/auth/login", {
      headers: {
        "x-forwarded-for": "1.2.3.4, 203.0.113.55, 172.18.0.2",
      },
    });
    expect(extractTrustedClientIp(spoofedReq, "172.18.0.2")).toBe("203.0.113.55");

    const singleHopProxyReq = new NextRequest("https://app.example.com/api/v1/auth/login", {
      headers: {
        "x-forwarded-for": "1.2.3.4, 198.51.100.77",
      },
    });
    expect(extractTrustedClientIp(singleHopProxyReq, "*")).toBe("198.51.100.77");
    expect(extractTrustedClientIp(singleHopProxyReq, "")).toBeNull();
  });

  it("parses rediss:// TLS URLs and enforces 429 rate limit without enumeration", async () => {
    const parsed = parseRedisUrlTarget("rediss://default:secret@redis.example.com:6380/2");
    expect(parsed).toMatchObject({
      protocol: "rediss:",
      host: "redis.example.com",
      port: 6380,
      username: "default",
      password: "secret",
      db: 2,
    });

    const req = new NextRequest("https://app.example.com/api/v1/auth/login", {
      method: "POST",
      headers: { "x-real-ip": "203.0.113.10" },
    });

    setRateLimitCounterForTest(async () => 11);
    const blocked = await enforceAuthRateLimit({
      action: "login",
      request: req,
      requestId: "req_test_1",
      ipLimit: 20,
      identifier: "user@example.com",
      identifierLimit: 10,
      windowSeconds: 900,
    });

    expect(blocked).not.toBeNull();
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("Retry-After")).toBe("900");
    expect(blocked?.headers.get("Cache-Control")).toBe("no-store, private");
    const json = (await blocked?.json()) as { error: { code: string; message: string } };
    expect(json.error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(json.error.message).toBe("Too many requests. Please try again later.");
  });

  it("enforces bounded local fallback during Redis outage without leaking internal details", async () => {
    vi.stubEnv("TRUSTED_PROXY_IPS", "*");
    resetServerEnvCacheForTest();

    setRateLimitCounterForTest(async () => {
      throw new Error("ECONNREFUSED 10.0.0.5:6380 WRONGPASS");
    });

    for (let i = 1; i <= 3; i += 1) {
      const allowed = await enforceAuthRateLimit({
        action: "register",
        request: new NextRequest("https://app.example.com/api/v1/auth/register", {
          method: "POST",
          headers: { "x-real-ip": "203.0.113.11" },
        }),
        requestId: `req_outage_${i}`,
        ipLimit: 3,
        windowSeconds: 900,
      });
      expect(allowed).toBeNull();
    }

    const blocked = await enforceAuthRateLimit({
      action: "register",
      request: new NextRequest("https://app.example.com/api/v1/auth/register", {
        method: "POST",
        headers: { "x-real-ip": "203.0.113.11" },
      }),
      requestId: "req_outage_4",
      ipLimit: 3,
      windowSeconds: 900,
    });
    expect(blocked?.status).toBe(429);
    const bodyText = await blocked?.text();
    expect(bodyText).not.toContain("ECONNREFUSED");
    expect(bodyText).not.toContain("WRONGPASS");
    expect(bodyText).not.toContain("10.0.0.5");
    expect(getLocalRateLimitFallbackSizeForTest()).toBeGreaterThan(0);
    vi.unstubAllEnvs();
  });

  it("prevents rotating/spoofed forwarding headers from bypassing register limits when proxy trust is unset", async () => {
    vi.stubEnv("TRUSTED_PROXY_IPS", "");
    resetServerEnvCacheForTest();
    setRateLimitCounterForTest(async () => null); // simulate Redis timeout/rejection -> local fallback

    for (let i = 1; i <= 2; i += 1) {
      const res = await enforceAuthRateLimit({
        action: "register",
        request: new NextRequest("https://app.example.com/api/v1/auth/register", {
          method: "POST",
          headers: {
            "x-forwarded-for": `198.51.100.${i}`,
            "x-real-ip": `198.51.100.${i}`,
          },
        }),
        requestId: `req_spoof_${i}`,
        ipLimit: 2,
        windowSeconds: 900,
      });
      expect(res).toBeNull();
    }

    const blocked = await enforceAuthRateLimit({
      action: "register",
      request: new NextRequest("https://app.example.com/api/v1/auth/register", {
        method: "POST",
        headers: {
          "x-forwarded-for": "198.51.100.99",
          "x-real-ip": "198.51.100.99",
        },
      }),
      requestId: "req_spoof_3",
      ipLimit: 2,
      windowSeconds: 900,
    });
    expect(blocked?.status).toBe(429);
    vi.unstubAllEnvs();
  });

  it("blocks /api/v1/auth/login route floods before validation when rate limit is exceeded", async () => {
    setRateLimitCounterForTest(async () => 25);
    const req = new NextRequest("https://app.example.com/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "attacker@example.com", password: "bad" }),
    });
    const res = await postLogin(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("900");
  });

  it("enables HSTS only for HTTPS production and preserves CSP & baseline headers", () => {
    const httpHeaders = getSecurityHeaders(false);
    expect(httpHeaders.some((h) => h.key === "Strict-Transport-Security")).toBe(false);
    expect(httpHeaders.some((h) => h.key === "Content-Security-Policy")).toBe(true);
    expect(httpHeaders.some((h) => h.key === "X-Frame-Options" && h.value === "DENY")).toBe(true);

    const httpsHeaders = getSecurityHeaders(true);
    expect(
      httpsHeaders.some(
        (h) =>
          h.key === "Strict-Transport-Security" &&
          h.value === "max-age=31536000; includeSubDomains"
      )
    ).toBe(true);
  });

  it("separates public /api/v1/health liveness from authenticated /api/v1/ready details", async () => {
    const healthRes = await getHealth(new NextRequest("http://localhost:3000/api/v1/health"));
    expect(healthRes.status).toBe(200);
    const healthBody = (await healthRes.json()) as { data: Record<string, unknown> };
    expect(healthBody.data.status).toBe("ok");
    expect(healthBody.data.dependencies).toBeUndefined();

    const anonReadyRes = await getReady(new NextRequest("http://localhost:3000/api/v1/ready"));
    expect(anonReadyRes.status).toBe(200);
    const anonReadyBody = (await anonReadyRes.json()) as { data: Record<string, unknown> };
    expect(anonReadyBody.data.status).toBe("ready");
    expect(anonReadyBody.data.dependencies).toBeUndefined();

    const internalSecret = getServerEnv().INTERNAL_SERVICE_SECRET;
    const internalReadyRes = await getReady(
      new NextRequest("http://localhost:3000/api/v1/ready", {
        headers: { "x-internal-service-secret": internalSecret },
      })
    );
    expect(internalReadyRes.status).toBe(200);
    const internalReadyBody = (await internalReadyRes.json()) as {
      data: { dependencies?: { database: string; aiService: { status: string } } };
    };
    expect(internalReadyBody.data.dependencies?.database).toBe("connected");
    expect(internalReadyBody.data.dependencies?.aiService.status).toBe("ok");
  });

  it("audits public production env readiness for HTTPS, rediss://, proxy trust, and LLM URL", () => {
    const baseEnv = getServerEnv();
    const notReady = auditProductionEnvReadiness(
      {
        ...baseEnv,
        NEXT_PUBLIC_APP_URL: "http://localhost:3100",
        REDIS_URL: "redis://host.docker.internal:6380",
        TRUSTED_PROXY_IPS: "",
        DATABASE_URL: "postgresql://estateai_app:pw@db.example.com:5432/postgres",
      },
      { OLLAMA_BASE_URL: "http://host.docker.internal:11434" }
    );
    expect(notReady.readyForPublicProd).toBe(false);
    expect(notReady.issues.length).toBe(5);

    const ready = auditProductionEnvReadiness(
      {
        ...baseEnv,
        NEXT_PUBLIC_APP_URL: "https://app.example.com",
        REDIS_URL: "rediss://:pw@redis.example.com:6380/0",
        TRUSTED_PROXY_IPS: "172.16.0.0/12",
        DATABASE_URL: "postgresql://estateai_app:pw@db.example.com:5432/postgres?sslmode=require",
      },
      { OLLAMA_BASE_URL: "https://ollama.internal.example.com" }
    );
    expect(ready.readyForPublicProd).toBe(true);
    expect(ready.issues).toEqual([]);
  });
});
