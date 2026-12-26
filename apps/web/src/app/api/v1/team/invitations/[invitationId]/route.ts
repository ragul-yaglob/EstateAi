import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { revokeTeamInvitation } from "@/server/services/team.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid invitation ID.");

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ invitationId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const { invitationId } = await context.params;
    const parsedId = uuidSchema.parse(invitationId);
    const targetCompanyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const result = await revokeTeamInvitation(ctx, parsedId, meta.ipAddress, targetCompanyId);
    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
