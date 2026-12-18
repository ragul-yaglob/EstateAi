import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { createTeamMemberSchema } from "@/server/validation/auth";
import { createTeamMember, listTeamMembers } from "@/server/services/team.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const targetCompanyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const members = await listTeamMembers(ctx, targetCompanyId);
    return apiSuccess({ members }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const targetCompanyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const body = await request.json();
    const input = createTeamMemberSchema.parse(body);
    const member = await createTeamMember(ctx, input, meta.ipAddress, targetCompanyId);
    return apiSuccess({ member }, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
