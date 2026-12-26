import { NextRequest } from "next/server";
import { NotificationType } from "@prisma/client";
import { z } from "zod";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { requireAuth } from "@/server/security/session";
import { listNotifications } from "@/server/services/notification.service";
import { resolveNotificationCompanyId } from "@/server/notifications/tenant";

const listQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
  unreadOnly: z.enum(["true", "false"]).optional().transform((value) => value === "true"),
  type: z.nativeEnum(NotificationType).optional(),
});

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let companyId: string | null = null;
  let actorUserId: string | null = null;

  try {
    const ctx = await requireAuth(request);
    companyId = ctx.companyId;
    actorUserId = ctx.userId;
    const query = listQuerySchema.parse({
      companyId: request.nextUrl.searchParams.get("companyId") ?? undefined,
      page: request.nextUrl.searchParams.get("page") ?? undefined,
      pageSize: request.nextUrl.searchParams.get("pageSize") ?? undefined,
      unreadOnly: request.nextUrl.searchParams.get("unreadOnly") ?? undefined,
      type: request.nextUrl.searchParams.get("type") ?? undefined,
    });
    const targetCompanyId = await resolveNotificationCompanyId(ctx, request, query.companyId);
    const result = await listNotifications(ctx, targetCompanyId, query);

    return apiSuccess(
      { items: result.items, unreadCount: result.unreadCount },
      {
        requestId: meta.requestId,
        meta: { page: result.page, pageSize: result.pageSize, total: result.total },
      }
    );
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId,
      actorUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
