import { NextRequest } from "next/server";
import { prisma } from "@/server/db/prisma";
import { checkAiServiceHealth } from "@/server/clients/ai-service";
import { apiSuccess, getRequestMeta } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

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

  return apiSuccess(
    {
      service: "estateai-web",
      status: dbStatus === "connected" ? "healthy" : "degraded",
      dependencies: {
        database: dbStatus,
        aiService: aiHealth,
      },
      timestamp: new Date().toISOString(),
    },
    { status: dbStatus === "connected" ? 200 : 503, requestId }
  );
}
