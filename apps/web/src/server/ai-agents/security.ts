import { Prisma } from "@prisma/client";
import { ServiceError } from "@/server/http/api-response";
import { assertSameTenant, AuthContext, requirePermission } from "@/server/security/rbac";

export const DEFAULT_AI_DAILY_RUN_CAP = 500;

/**
 * Verifies `ai_agents:manage` permission and resolves tenant scope.
 * Denied for SALES_MANAGER and SALES_REP.
 */
export function assertCanManageAiAgents(
  ctx: AuthContext,
  targetCompanyId?: string | null
): string {
  requirePermission(ctx, "ai_agents:manage");
  return assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);
}

/**
 * Verifies `ai_agents:insights` permission and resolves tenant scope.
 * Allowed for SUPER_ADMIN, COMPANY_OWNER, COMPANY_ADMIN, SALES_MANAGER; denied for SALES_REP.
 */
export function assertCanQueryManagerInsights(
  ctx: AuthContext,
  targetCompanyId?: string | null
): string {
  requirePermission(ctx, "ai_agents:insights");
  return assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);
}

/**
 * Server-side record-level authorization guard for AI Lead Assistance (`ai_agents:assist`).
 * Enforces that SALES_REP can access ONLY active leads explicitly assigned to them.
 */
export async function assertCanAssistLead(
  tx: Prisma.TransactionClient,
  ctx: AuthContext,
  targetCompanyId: string | null | undefined,
  leadId: string
): Promise<{
  companyId: string;
  lead: {
    id: string;
    fullName: string;
    status: string;
    assignedToUserId: string | null;
    whatsappOptIn: boolean;
    emailOptIn: boolean;
    voiceOptIn: boolean;
  };
}> {
  requirePermission(ctx, "ai_agents:assist");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  const lead = await tx.lead.findFirst({
    where: {
      id: leadId,
      companyId,
      archivedAt: null,
      ...(ctx.role === "SALES_REP" ? { assignedToUserId: ctx.userId } : {}),
    },
    select: {
      id: true,
      fullName: true,
      status: true,
      assignedToUserId: true,
      whatsappOptIn: true,
      emailOptIn: true,
      voiceOptIn: true,
    },
  });

  if (!lead) {
    throw new ServiceError(
      "LEAD_NOT_FOUND",
      "Lead not found or not assigned to the current sales representative.",
      404
    );
  }

  return { companyId, lead };
}
