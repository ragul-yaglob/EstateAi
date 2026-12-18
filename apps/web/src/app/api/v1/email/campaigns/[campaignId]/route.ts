import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { updateEmailCampaignSchema } from "@/server/validation/email";
import { updateEmailCampaignStatus } from "@/server/services/email.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid campaign ID.");

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ campaignId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const { campaignId } = await context.params;
    const parsedId = uuidSchema.parse(campaignId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const body = await request.json();
    const input = updateEmailCampaignSchema.parse(body);
    const campaign = await updateEmailCampaignStatus(ctx, parsedId, input, meta.ipAddress, companyId);
    return apiSuccess({ campaign }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
