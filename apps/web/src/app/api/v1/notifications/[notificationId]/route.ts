import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { resolveNotificationCompanyId } from "@/server/notifications/tenant";
import { requireAuth } from "@/server/security/session";
import { markNotificationRead } from "@/server/services/notification.service";

const companyQuerySchema = z.object({ companyId: z.string().uuid().optional() });
const notificationIdSchema = z.string().uuid();

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ notificationId: string }> }
) {
  const meta = getRequestMeta(request);
  let companyId: string | null = null;
  let actorUserId: string | null = null;

  try {
    const ctx = await requireAuth(request);
    companyId = ctx.companyId;
    actorUserId = ctx.userId;
    const { notificationId: rawId } = await context.params;
    const notificationId = notificationIdSchema.parse(rawId);
    const query = companyQuerySchema.parse({
      companyId: request.nextUrl.searchParams.get("companyId") ?? undefined,
    });
    const targetCompanyId = await resolveNotificationCompanyId(ctx, request, query.companyId);
    const result = await markNotificationRead(ctx, targetCompanyId, notificationId);
    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId,
      actorUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
