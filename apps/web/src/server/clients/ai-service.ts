import { getServerEnv } from "@/lib/env";
import { signInternalServiceRequest } from "@/server/security/crypto";

export interface AiHealthResult {
  reachable: boolean;
  status: string;
  details?: Record<string, unknown>;
}

export async function checkAiServiceHealth(): Promise<AiHealthResult> {
  const { AI_SERVICE_URL, AI_FALLBACK_MODE } = getServerEnv();
  if (AI_FALLBACK_MODE === "deterministic" || AI_SERVICE_URL === "disabled") {
    return {
      reachable: false,
      status: "deterministic_fallback",
      details: { mode: "DETERMINISTIC_V1" },
    };
  }
  try {
    const response = await fetch(`${AI_SERVICE_URL}/ready`, {
      method: "GET",
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    });

    if (!response.ok) {
      return { reachable: true, status: "degraded", details: { httpStatus: response.status } };
    }

    const data = (await response.json()) as Record<string, unknown>;
    return {
      reachable: true,
      status: String(data.status ?? "ok"),
      details: data,
    };
  } catch (error) {
    return {
      reachable: false,
      status: "offline",
      details: { message: error instanceof Error ? error.message : "Connection failed" },
    };
  }
}

export async function pingAiServiceSigned(companyId: string, actorUserId: string) {
  const { AI_SERVICE_URL } = getServerEnv();
  const body = JSON.stringify({ companyId, actorUserId, source: "nextjs-web" });
  const { timestamp, signature } = signInternalServiceRequest(companyId, body);

  const response = await fetch(`${AI_SERVICE_URL}/api/v1/internal/ping`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Company-Id": companyId,
      "X-Actor-User-Id": actorUserId,
      "X-Service-Timestamp": timestamp,
      "X-Service-Signature": signature,
    },
    body,
    signal: AbortSignal.timeout(3000),
  });

  if (!response.ok) {
    throw new Error(`AI service ping failed with HTTP ${response.status}`);
  }
  return response.json();
}
