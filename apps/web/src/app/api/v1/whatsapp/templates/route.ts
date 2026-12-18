import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { createTemplateSchema } from "@/server/validation/whatsapp";
import {
  createWhatsAppTemplate,
  listWhatsAppTemplates,
  seedDefaultWhatsAppTemplates,
} from "@/server/services/whatsapp.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const items = await listWhatsAppTemplates(ctx, companyId);
    return apiSuccess({ items }, { requestId: meta.requestId });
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

    const body = await request.json();
    if (body && body.action === "SEED_DEFAULTS") {
      const items = await seedDefaultWhatsAppTemplates(
        ctx,
        typeof body.companyId === "string" ? body.companyId : undefined,
        meta.ipAddress
      );
      return apiSuccess({ items }, { status: 201, requestId: meta.requestId });
    }

    const input = createTemplateSchema.parse(body);
    const template = await createWhatsAppTemplate(ctx, input, meta.ipAddress);
    return apiSuccess({ template }, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
