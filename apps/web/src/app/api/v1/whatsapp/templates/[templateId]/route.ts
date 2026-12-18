import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { updateTemplateSchema } from "@/server/validation/whatsapp";
import { updateWhatsAppTemplate } from "@/server/services/whatsapp.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid template ID.");

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ templateId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const { templateId } = await context.params;
    const parsedId = uuidSchema.parse(templateId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const body = await request.json();
    const input = updateTemplateSchema.parse(body);
    const template = await updateWhatsAppTemplate(ctx, parsedId, input, meta.ipAddress, companyId);
    return apiSuccess({ template }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
