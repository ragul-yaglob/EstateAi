import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetServerEnvCacheForTest } from "@/lib/env";
import { encodeRespCommand, parseRedisUrlTarget } from "@/server/security/redis-client";
import { deleteTenantRedisKeys } from "@/server/ai-agents/memory-lifecycle";
import { readRedisKey } from "@/server/workflows/worker-health";
import { checkAiServiceHealth } from "@/server/clients/ai-service";
import { POST as postRegister } from "@/app/api/v1/auth/register/route";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  resetServerEnvCacheForTest();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Phase 13 zero-cost public demo safeguards", () => {
  it("parses rediss:// TLS URLs and encodes RESP2 commands cleanly", () => {
    const upstash = parseRedisUrlTarget("rediss://default:tok123@flying-owl.upstash.io:6380/0");
    expect(upstash).toEqual({
      protocol: "rediss:",
      host: "flying-owl.upstash.io",
      port: 6380,
      username: "default",
      password: "tok123",
      db: 0,
    });
    expect(encodeRespCommand(["PING"])).toBe("*1\r\n$4\r\nPING\r\n");
  });

  it("enforces tenant prefix on deleteTenantRedisKeys and fails safely when Redis is unreachable", async () => {
    vi.stubEnv("REDIS_URL", "rediss://default:tok@127.0.0.1:59999/0");
    resetServerEnvCacheForTest();

    const wrongTenantRes = await deleteTenantRedisKeys("company-1", [
      "estateai:ai_ckpt:company-2:WHATSAPP:thread-1",
    ]);
    expect(wrongTenantRes).toEqual({ deleted: 0, attempted: 0 });

    const unreachableDel = await deleteTenantRedisKeys(
      "company-1",
      ["estateai:ai_ckpt:company-1:WHATSAPP:thread-1"],
      50
    );
    expect(unreachableDel).toEqual({ deleted: 0, attempted: 1 });

    const unreachableGet = await readRedisKey("estateai:workflow_worker:heartbeat", 50);
    expect(unreachableGet).toEqual({ connected: false, value: null });
  });

  it("blocks public registration when DISABLE_PUBLIC_REGISTRATION=true while keeping validation active when false", async () => {
    vi.stubEnv("DISABLE_PUBLIC_REGISTRATION", "true");
    resetServerEnvCacheForTest();

    const blockedReq = new NextRequest("https://estateai-demo.netlify.app/api/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const blockedRes = await postRegister(blockedReq);
    expect(blockedRes.status).toBe(403);
    const blockedJson = (await blockedRes.json()) as { error: { code: string } };
    expect(blockedJson.error.code).toBe("PUBLIC_REGISTRATION_DISABLED");

    vi.stubEnv("DISABLE_PUBLIC_REGISTRATION", "false");
    resetServerEnvCacheForTest();

    const allowedReq = new NextRequest("https://estateai-demo.netlify.app/api/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const allowedRes = await postRegister(allowedReq);
    expect(allowedRes.status).toBe(400); // Reached Zod validation instead of 403 block
  });

  it("returns instant DETERMINISTIC_V1 fallback when AI_FALLBACK_MODE=deterministic", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    vi.stubEnv("AI_FALLBACK_MODE", "deterministic");
    vi.stubEnv("AI_SERVICE_URL", "disabled");
    resetServerEnvCacheForTest();

    const health = await checkAiServiceHealth();
    expect(health).toEqual({
      reachable: false,
      status: "deterministic_fallback",
      details: { mode: "DETERMINISTIC_V1" },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
