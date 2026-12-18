import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { sendMessageSchema } from "@/server/validation/whatsapp";
import { sendConversationMessage } from "@/server/services/whatsapp.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid conversation ID.");

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ conversationId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const { conversationId } = await context.params;
    const parsedId = uuidSchema.parse(conversationId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const body = await request.json();
    const input = sendMessageSchema.parse(body);
    const result = await sendConversationMessage(ctx, parsedId, input, meta.ipAddress, companyId);
    return apiSuccess(result, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
