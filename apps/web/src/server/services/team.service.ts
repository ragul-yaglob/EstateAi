import { Prisma } from "@prisma/client";
import { getServerEnv } from "@/lib/env";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { generateSessionToken, hashSessionToken } from "@/server/security/crypto";
import { AuthContext, requirePermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import {
  CreateTeamInvitationInput,
  UpdateTeamMemberInput,
} from "@/server/validation/auth";
import { resolveSelectedTenant } from "@/server/services/tenant-context.service";

async function resolveTeamCompanyId(ctx: AuthContext, targetCompanyId?: string): Promise<string> {
  const selection = await resolveSelectedTenant(ctx, targetCompanyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError("TENANT_REQUIRED", "Select a tenant before managing team members.", 400);
  }
  return selection.selectedCompanyId;
}

export async function listTeamMembers(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "team:users:read");
  const companyId = await resolveTeamCompanyId(ctx, targetCompanyId);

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

export async function listTeamInvitations(ctx: AuthContext, targetCompanyId?: string) {
  requirePermission(ctx, "team:users:manage");
  const companyId = await resolveTeamCompanyId(ctx, targetCompanyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    return tx.userInvitation.findMany({
      where: {
        companyId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        expiresAt: true,
        createdAt: true,
      },
    });
  });
}

export async function createTeamInvitation(
  ctx: AuthContext,
  input: CreateTeamInvitationInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "team:users:manage");
  const companyId = await resolveTeamCompanyId(ctx, targetCompanyId);
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  try {
    const invitation = await runInTenantTransaction(
      companyId,
      ctx.role === "SUPER_ADMIN",
      async (tx) => {
        const existingUser = await tx.user.findFirst({
          where: { companyId, email: input.email },
          select: { id: true },
        });
        if (existingUser) {
          throw new ServiceError("EMAIL_ALREADY_EXISTS", "Email is already registered.", 409);
        }

        await tx.userInvitation.updateMany({
          where: {
            companyId,
            email: input.email,
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { lte: now },
          },
          data: { revokedAt: now },
        });

        const pending = await tx.userInvitation.findFirst({
          where: {
            companyId,
            email: input.email,
            acceptedAt: null,
            revokedAt: null,
          },
          select: { id: true },
        });
        if (pending) {
          throw new ServiceError(
            "INVITATION_ALREADY_PENDING",
            "A pending invitation already exists for this email.",
            409
          );
        }

        const created = await tx.userInvitation.create({
          data: {
            companyId,
            invitedByUserId: ctx.userId,
            email: input.email,
            fullName: input.fullName,
            role: input.role,
            tokenHash,
            expiresAt,
          },
          select: {
            id: true,
            email: true,
            fullName: true,
            role: true,
            expiresAt: true,
            createdAt: true,
          },
        });

        await writeAuditLog(
          {
            companyId,
            actorUserId: ctx.userId,
            action: "team.invitation_created",
            resourceType: "user_invitation",
            resourceId: created.id,
            metadata: { email: created.email, role: created.role },
            ipAddress,
          },
          tx
        );

        return created;
      }
    );

    const inviteUrl = new URL("/accept-invitation", getServerEnv().NEXT_PUBLIC_APP_URL);
    inviteUrl.hash = new URLSearchParams({ token: rawToken }).toString();
    return { invitation, inviteUrl: inviteUrl.toString() };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ServiceError(
        "INVITATION_ALREADY_PENDING",
        "A pending invitation already exists for this email.",
        409
      );
    }
    throw error;
  }
}

export async function revokeTeamInvitation(
  ctx: AuthContext,
  invitationId: string,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "team:users:manage");
  const companyId = await resolveTeamCompanyId(ctx, targetCompanyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const invitation = await tx.userInvitation.findFirst({
      where: {
        id: invitationId,
        companyId,
        acceptedAt: null,
        revokedAt: null,
      },
      select: { id: true, email: true, role: true },
    });

    if (!invitation) {
      throw new ServiceError("INVITATION_NOT_FOUND", "Pending invitation not found.", 404);
    }

    await tx.userInvitation.update({
      where: { id: invitation.id },
      data: { revokedAt: new Date() },
    });
    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "team.invitation_revoked",
        resourceType: "user_invitation",
        resourceId: invitation.id,
        metadata: { email: invitation.email, role: invitation.role },
        ipAddress,
      },
      tx
    );

    return { id: invitation.id };
  });
}

export async function createTeamPasswordReset(
  ctx: AuthContext,
  memberId: string,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "team:users:manage");
  const companyId = await resolveTeamCompanyId(ctx, targetCompanyId);
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 2 * 60 * 60 * 1000);

  const reset = await runInTenantTransaction(
    companyId,
    ctx.role === "SUPER_ADMIN",
    async (tx) => {
      const member = await tx.user.findFirst({
        where: { id: memberId, companyId },
        select: { id: true, email: true, role: true, status: true },
      });

      if (!member) {
        throw new ServiceError("USER_NOT_FOUND", "Team member not found.", 404);
      }
      if (member.role === "COMPANY_OWNER" || member.role === "SUPER_ADMIN") {
        throw new ServiceError(
          "OWNER_PROTECTED",
          "Protected owner or platform administrator credentials cannot be reset here.",
          403
        );
      }
      if (member.status !== "ACTIVE") {
        throw new ServiceError(
          "ACCOUNT_INACTIVE",
          "Reactivate this account before issuing a password reset.",
          409
        );
      }

      await tx.passwordResetToken.updateMany({
        where: { companyId, userId: member.id, consumedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.passwordResetToken.create({
        data: { companyId, userId: member.id, tokenHash, expiresAt },
      });
      await writeAuditLog(
        {
          companyId,
          actorUserId: ctx.userId,
          action: "team.password_reset_issued",
          resourceType: "user",
          resourceId: member.id,
          metadata: { email: member.email },
          ipAddress,
        },
        tx
      );
      return { userId: member.id, email: member.email, expiresAt };
    }
  );

  const resetUrl = new URL("/reset-password", getServerEnv().NEXT_PUBLIC_APP_URL);
  resetUrl.hash = new URLSearchParams({ token: rawToken }).toString();
  return { ...reset, resetUrl: resetUrl.toString() };
}

export async function updateTeamMember(
  ctx: AuthContext,
  memberId: string,
  input: UpdateTeamMemberInput,
  ipAddress?: string | null,
  targetCompanyId?: string
) {
  requirePermission(ctx, "team:users:manage");
  const companyId = await resolveTeamCompanyId(ctx, targetCompanyId);

  if (memberId === ctx.userId && input.status === "SUSPENDED") {
    throw new ServiceError("CANNOT_SUSPEND_SELF", "You cannot suspend your own account.", 400);
  }
  if (memberId === ctx.userId && input.role !== undefined && input.role !== ctx.role) {
    throw new ServiceError("CANNOT_CHANGE_OWN_ROLE", "You cannot change your own role.", 403);
  }

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const target = await tx.user.findFirst({
      where: { id: memberId, companyId },
      select: { id: true, role: true, status: true, email: true },
    });

    if (!target) {
      throw new ServiceError("USER_NOT_FOUND", "Team member not found.", 404);
    }

    if (target.role === "COMPANY_OWNER" || target.role === "SUPER_ADMIN") {
      throw new ServiceError(
        "OWNER_PROTECTED",
        "Company owner and platform administrator accounts cannot be modified here.",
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

    // Role changes must take effect at the next request rather than waiting for
    // an already-issued session to expire with stale authorization claims.
    if (input.status === "SUSPENDED" || (input.role !== undefined && input.role !== target.role)) {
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
