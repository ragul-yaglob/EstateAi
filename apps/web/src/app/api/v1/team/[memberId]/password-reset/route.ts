import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { createTeamPasswordReset } from "@/server/services/team.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid team member ID.");

export async function POST(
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
    const result = await createTeamPasswordReset(
      ctx,
      parsedId,
      meta.ipAddress,
      targetCompanyId
    );
    const response = apiSuccess(result, { status: 201, requestId: meta.requestId });
    response.headers.set("Cache-Control", "no-store, private");
    return response;
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
