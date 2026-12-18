import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { updateFollowUpSchema } from "@/server/validation/crm";
import { updateFollowUp } from "@/server/services/followup.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid follow-up ID.");

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ followUpId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;

  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const { followUpId } = await context.params;
    const parsedId = uuidSchema.parse(followUpId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const body = await request.json();
    const input = updateFollowUpSchema.parse(body);
    const followUp = await updateFollowUp(ctx, parsedId, input, meta.ipAddress, companyId);

    return apiSuccess({ followUp }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
