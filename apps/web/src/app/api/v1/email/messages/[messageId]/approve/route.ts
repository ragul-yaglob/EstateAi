import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { approveEmailDraftSchema } from "@/server/validation/email";
import { approveAndSendEmail } from "@/server/services/email.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid email message ID.");

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ messageId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const { messageId } = await context.params;
    const parsedId = uuidSchema.parse(messageId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const body = await request.json().catch(() => ({}));
    const input = approveEmailDraftSchema.parse(body);
    const result = await approveAndSendEmail(ctx, parsedId, input, meta.ipAddress, companyId);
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
