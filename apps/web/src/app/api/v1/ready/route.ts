import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { getServerEnv } from "@/lib/env";
import { prisma } from "@/server/db/prisma";
import { checkAiServiceHealth } from "@/server/clients/ai-service";
import { resolveAuthContextFromToken, SESSION_COOKIE_NAME } from "@/server/security/session";
import { apiSuccess, getRequestMeta } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

function hasValidInternalSecret(request: NextRequest): boolean {
  const provided = request.headers.get("x-internal-service-secret");
  if (!provided) {
    return false;
  }
  const expected = getServerEnv().INTERNAL_SERVICE_SECRET;
  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Deep readiness probe for PostgreSQL and AI service connectivity.
 * Full dependency details are returned only to internal callers (X-Internal-Service-Secret)
 * or authenticated SUPER_ADMIN / COMPANY_OWNER / COMPANY_ADMIN sessions.
 */
export async function GET(request: NextRequest) {
  const { requestId } = getRequestMeta(request);

  let dbStatus: "connected" | "unavailable" = "unavailable";
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbStatus = "connected";
  } catch {
    dbStatus = "unavailable";
  }

  const aiHealth = await checkAiServiceHealth();
  const isReady = dbStatus === "connected";

  let includeDetails = hasValidInternalSecret(request);
  if (!includeDetails) {
    try {
      const auth = await resolveAuthContextFromToken(
        request.cookies.get(SESSION_COOKIE_NAME)?.value
      );
      if (
        auth &&
        (auth.role === "SUPER_ADMIN" ||
          auth.role === "COMPANY_OWNER" ||
          auth.role === "COMPANY_ADMIN")
      ) {
        includeDetails = true;
      }
    } catch {
      includeDetails = false;
    }
  }

  const payload = includeDetails
    ? {
        service: "estateai-web",
        status: isReady ? "ready" : "degraded",
        dependencies: {
          database: dbStatus,
          aiService: aiHealth,
        },
        timestamp: new Date().toISOString(),
      }
    : {
        service: "estateai-web",
        status: isReady ? "ready" : "degraded",
        timestamp: new Date().toISOString(),
      };

  const response = apiSuccess(payload, { status: isReady ? 200 : 503, requestId });
  response.headers.set("Cache-Control", "no-store, private");
  return response;
}
