import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { createTeamMemberSchema } from "@/server/validation/auth";
import { createTeamMember, listTeamMembers } from "@/server/services/team.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await requireAuth(request);
    const targetCompanyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const members = await listTeamMembers(ctx, targetCompanyId);
    return apiSuccess({ members }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await requireAuth(request);
    const body = await request.json();
    const input = createTeamMemberSchema.parse(body);
    const member = await createTeamMember(ctx, input, meta.ipAddress);
    return apiSuccess({ member }, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
