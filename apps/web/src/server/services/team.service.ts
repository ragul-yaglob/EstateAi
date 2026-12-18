import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { hashPassword } from "@/server/security/crypto";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { CreateTeamMemberInput, UpdateTeamMemberInput } from "@/server/validation/auth";

export async function listTeamMembers(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "team:users:read");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return tx.user.findMany({
      where: { companyId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });
  });
}

export async function createTeamMember(
  ctx: AuthContext,
  input: CreateTeamMemberInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "team:users:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existing) {
    throw new ServiceError("EMAIL_ALREADY_EXISTS", "Email is already registered.", 409);
  }

  const passwordHash = await hashPassword(input.password);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const member = await tx.user.create({
      data: {
        companyId,
        email: input.email,
        fullName: input.fullName,
        passwordHash,
        role: input.role,
        status: "ACTIVE",
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        createdAt: true,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "team.member_created",
        resourceType: "user",
        resourceId: member.id,
        metadata: { email: member.email, role: member.role },
        ipAddress,
      },
      tx
    );

    return member;
  });
}

export async function updateTeamMember(
  ctx: AuthContext,
  memberId: string,
  input: UpdateTeamMemberInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "team:users:manage");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  if (memberId === ctx.userId && input.status === "SUSPENDED") {
    throw new ServiceError("CANNOT_SUSPEND_SELF", "You cannot suspend your own account.", 400);
  }

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const target = await tx.user.findFirst({
      where: { id: memberId, companyId },
      select: { id: true, role: true, status: true, email: true },
    });

    if (!target) {
      throw new ServiceError("USER_NOT_FOUND", "Team member not found.", 404);
    }

    if (target.role === "COMPANY_OWNER") {
      throw new ServiceError(
        "OWNER_PROTECTED",
        "Company owner role and status cannot be modified here.",
        403
      );
    }

    const updated = await tx.user.update({
      where: { id: target.id },
      data: {
        ...(input.role ? { role: input.role } : {}),
        ...(input.status ? { status: input.status } : {}),
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });

    if (input.status === "SUSPENDED") {
      await tx.session.updateMany({
        where: { userId: target.id, companyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "team.member_updated",
        resourceType: "user",
        resourceId: target.id,
        metadata: { previousRole: target.role, next: input },
        ipAddress,
      },
      tx
    );

    return updated;
  });
}
