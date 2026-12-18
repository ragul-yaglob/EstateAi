import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { updateTeamMemberSchema } from "@/server/validation/auth";
import { updateTeamMember } from "@/server/services/team.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid team member ID.");

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ memberId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const { memberId } = await context.params;
    const parsedId = uuidSchema.parse(memberId);
    const targetCompanyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const body = await request.json();
    const input = updateTeamMemberSchema.parse(body);
    const member = await updateTeamMember(ctx, parsedId, input, meta.ipAddress, targetCompanyId);
    return apiSuccess({ member }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
