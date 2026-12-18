import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/security/session";
import { linkPropertyInterestSchema } from "@/server/validation/crm";
import { linkLeadPropertyInterest } from "@/server/services/lead.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";

const uuidSchema = z.string().uuid("Invalid lead ID.");

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ leadId: string }> }
) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;

  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;

    const { leadId } = await context.params;
    const parsedId = uuidSchema.parse(leadId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const body = await request.json();
    const { propertyId, notes } = linkPropertyInterestSchema.parse(body);
    const interest = await linkLeadPropertyInterest(
      ctx,
      parsedId,
      propertyId,
      notes,
      meta.ipAddress,
      companyId
    );

    return apiSuccess({ interest }, { status: 201, requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
