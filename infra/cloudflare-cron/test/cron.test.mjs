import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

// Node 22 supports running TypeScript syntax directly or we test the exact WebCrypto & fetch contract.
const mod = await import("../src/index.ts");

test("signInternalServicePayload matches Node HMAC-SHA256 verification", async () => {
  const secret = "test_internal_service_secret_0000000000000000000000000000000001";
  const body = JSON.stringify({ workerId: "cf-cron-dispatch" });
  const ts = 1_700_000_000;

  const { timestamp, signature } = await mod.signInternalServicePayload({
    secret,
    companyId: "platform",
    body,
    timestampSeconds: ts,
  });

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${ts}.platform.${body}`)
    .digest("hex");

  assert.equal(timestamp, String(ts));
  assert.equal(signature, expected);
});

test("resolveCronTarget routes 5-min workflow dispatch vs daily voice cleanup", () => {
  assert.equal(mod.resolveCronTarget("*/5 * * * *").path, "/api/v1/workflows/internal/dispatch-due");
  assert.equal(mod.resolveCronTarget("0 2 * * *").path, "/api/v1/voice/internal/cleanup-recordings");
});

test("executeScheduledDispatch fails safely when secrets are missing and prevents overlap", async () => {
  mod.resetOverlapGuardForTest();
  const missing = await mod.executeScheduledDispatch({ cron: "*/5 * * * *" }, {});
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, "MISSING_CRON_CONFIGURATION");

  let releaseFetch;
  let fetchStarted;
  const fetchStartedPromise = new Promise((resolve) => {
    fetchStarted = resolve;
  });
  const slowFetch = () => {
    fetchStarted();
    return new Promise((resolve) => {
      releaseFetch = () => resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    });
  };

  const firstPromise = mod.executeScheduledDispatch(
    { cron: "*/5 * * * *" },
    {
      ESTATEAI_APP_URL: "https://estateai-demo.netlify.app",
      INTERNAL_SERVICE_SECRET: "test_internal_service_secret_0000000000000000000000000000000001",
    },
    slowFetch
  );

  await fetchStartedPromise;

  const overlap = await mod.executeScheduledDispatch(
    { cron: "*/5 * * * *" },
    {
      ESTATEAI_APP_URL: "https://estateai-demo.netlify.app",
      INTERNAL_SERVICE_SECRET: "test_internal_service_secret_0000000000000000000000000000000001",
    },
    slowFetch
  );
  assert.equal(overlap.skipped, true);
  assert.equal(overlap.reason, "OVERLAPPING_EXECUTION_GUARD");

  releaseFetch();
  const firstResult = await firstPromise;
  assert.equal(firstResult.ok, true);
  assert.equal(firstResult.status, 200);
});
