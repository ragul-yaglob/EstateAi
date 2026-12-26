import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import {
  createTeamInvitation,
  listTeamInvitations,
  listTeamMembers,
} from "@/server/services/team.service";
import { createTeamInvitationSchema } from "@/server/validation/auth";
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
    const canManageTeam = hasPermission(ctx.role, "team:users:manage");
    const [members, invitations] = await Promise.all([
      listTeamMembers(ctx, targetCompanyId),
      canManageTeam ? listTeamInvitations(ctx, targetCompanyId) : Promise.resolve([]),
    ]);
    return apiSuccess({ members, invitations }, { requestId: meta.requestId });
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
    const input = createTeamInvitationSchema.parse(body);
    const result = await createTeamInvitation(ctx, input, meta.ipAddress, targetCompanyId);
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
