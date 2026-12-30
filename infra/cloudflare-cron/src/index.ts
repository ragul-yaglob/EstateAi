export interface CronEnv {
  ESTATEAI_APP_URL?: string;
  INTERNAL_SERVICE_SECRET?: string;
}

export interface ScheduledLike {
  cron: string;
  scheduledTime?: number;
}

let activeTriggerInFlight = false;

export function resolveCronTarget(cronExpr: string): {
  path: string;
  workerId: string;
} {
  if (cronExpr === "0 2 * * *") {
    return {
      path: "/api/v1/voice/internal/cleanup-recordings",
      workerId: "cf-cron-cleanup",
    };
  }
  return {
    path: "/api/v1/workflows/internal/dispatch-due",
    workerId: "cf-cron-dispatch",
  };
}

export async function signInternalServicePayload(params: {
  secret: string;
  companyId: string;
  body: string;
  timestampSeconds?: number;
}): Promise<{ timestamp: string; signature: string }> {
  const ts = params.timestampSeconds ?? Math.floor(Date.now() / 1000);
  const timestamp = String(ts);
  const payload = `${timestamp}.${params.companyId}.${params.body}`;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(params.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  const signature = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return { timestamp, signature };
}

export async function executeScheduledDispatch(
  event: ScheduledLike,
  env: CronEnv,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; status?: number; skipped?: boolean; reason?: string }> {
  if (activeTriggerInFlight) {
    return { ok: true, skipped: true, reason: "OVERLAPPING_EXECUTION_GUARD" };
  }

  const baseUrl = env.ESTATEAI_APP_URL?.trim().replace(/\/$/, "");
  const secret = env.INTERNAL_SERVICE_SECRET?.trim();
  if (!baseUrl || !secret) {
    return { ok: false, reason: "MISSING_CRON_CONFIGURATION" };
  }

  activeTriggerInFlight = true;
  try {
    const target = resolveCronTarget(event.cron);
    const companyId = "platform";
    const body = JSON.stringify({
      workerId: target.workerId,
      cron: event.cron,
      scheduledTime: event.scheduledTime ?? Date.now(),
    });
    const { timestamp, signature } = await signInternalServicePayload({
      secret,
      companyId,
      body,
    });

    const response = await fetchFn(`${baseUrl}${target.path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Company-Id": companyId,
        "X-Worker-Id": target.workerId,
        "X-Service-Timestamp": timestamp,
        "X-Service-Signature": signature,
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });

    return { ok: response.ok, status: response.status };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "DISPATCH_FETCH_FAILED",
    };
  } finally {
    activeTriggerInFlight = false;
  }
}

export function resetOverlapGuardForTest(): void {
  activeTriggerInFlight = false;
}

const worker = {
  async scheduled(event: ScheduledLike, env: CronEnv): Promise<void> {
    await executeScheduledDispatch(event, env);
  },
};

export default worker;
