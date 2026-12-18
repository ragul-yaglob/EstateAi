import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { requireAuth } from "@/server/security/session";
import { assertSameTenant, requirePermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { apiSuccess, getRequestMeta, handleApiError, ServiceError } from "@/server/http/api-response";

const updateCompanySettingsSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  currency: z.enum(["INR", "USD", "AED", "EUR", "GBP"]).optional(),
});

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    const targetCompanyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        planTier: true,
        timezone: true,
        currency: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!company) {
      throw new ServiceError("COMPANY_NOT_FOUND", "Company not found.", 404);
    }

    return apiSuccess({ company }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}

export async function PATCH(request: NextRequest) {
  const meta = getRequestMeta(request);
  let ctxCompanyId: string | null = null;
  let ctxUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    ctxCompanyId = ctx.companyId;
    ctxUserId = ctx.userId;
    requirePermission(ctx, "company:settings:write");
    const targetCompanyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);
    const body = await request.json();
    const input = updateCompanySettingsSchema.parse(body);

    const company = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
      const updated = await tx.company.update({
        where: { id: companyId },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.timezone ? { timezone: input.timezone } : {}),
          ...(input.currency ? { currency: input.currency } : {}),
        },
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          planTier: true,
          timezone: true,
          currency: true,
          updatedAt: true,
        },
      });

      await writeAuditLog(
        {
          companyId,
          actorUserId: ctx.userId,
          action: "company.settings_updated",
          resourceType: "company",
          resourceId: companyId,
          metadata: input,
          ipAddress: meta.ipAddress,
        },
        tx
      );

      return updated;
    });

    return apiSuccess({ company }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId: ctxCompanyId,
      actorUserId: ctxUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
