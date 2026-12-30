import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { applyTenantContext, prisma } from "@/server/db/prisma";
import { slugifyCompanyName } from "@/lib/utils";
import { hashPassword, hashSessionToken, verifyPassword } from "@/server/security/crypto";
import {
  createUserSession,
  revokeSessionByToken,
  SessionClientMeta,
} from "@/server/security/session";
import { writeAuditLog } from "@/server/services/audit.service";
import { ServiceError } from "@/server/http/api-response";
import {
  AcceptTeamInvitationInput,
  CompletePasswordResetInput,
  LoginInput,
  RegisterInput,
} from "@/server/validation/auth";

export async function registerCompanyOwner(input: RegisterInput, meta: SessionClientMeta = {}) {
  const existingUser = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.auth_login_email', ${input.email}, true)`;
    return tx.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });
  });

  if (existingUser) {
    throw new ServiceError(
      "EMAIL_ALREADY_EXISTS",
      "An account with this email address already exists.",
      409
    );
  }

  const passwordHash = await hashPassword(input.password);
  const baseSlug = slugifyCompanyName(input.companyName);
  const uniqueSuffix = crypto.randomBytes(3).toString("hex");
  const slug = `${baseSlug}-${uniqueSuffix}`;
  const companyId = crypto.randomUUID();

  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.auth_registration', 'true', true)`;
    await applyTenantContext(tx, companyId, false);
    const company = await tx.company.create({
      data: {
        id: companyId,
        name: input.companyName,
        slug,
        status: "ACTIVE",
        planTier: "STARTER",
        timezone: input.timezone,
        currency: "INR",
      },
    });

    const user = await tx.user.create({
      data: {
        companyId: company.id,
        email: input.email,
        passwordHash,
        fullName: input.fullName,
        role: "COMPANY_OWNER",
        status: "ACTIVE",
        lastLoginAt: new Date(),
      },
    });

    await writeAuditLog(
      {
        companyId: company.id,
        actorUserId: user.id,
        action: "auth.company_registered",
        resourceType: "company",
        resourceId: company.id,
        metadata: { companyName: company.name, slug: company.slug, role: user.role },
        ipAddress: meta.ipAddress,
      },
      tx
    );

    return { company, user };
  });

  const session = await createUserSession(
    { userId: result.user.id, companyId: result.company.id },
    meta
  );

  return {
    user: {
      id: result.user.id,
      email: result.user.email,
      fullName: result.user.fullName,
      role: result.user.role,
      companyId: result.company.id,
      companyName: result.company.name,
      companySlug: result.company.slug,
    },
    session,
  };
}

export async function loginWithPassword(input: LoginInput, meta: SessionClientMeta = {}) {
  const user = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.auth_login_email', ${input.email}, true)`;
    const found = await tx.user.findUnique({
      where: { email: input.email },
    });
    if (!found) {
      return null;
    }
    await applyTenantContext(tx, found.companyId, found.role === "SUPER_ADMIN");
    await tx.$executeRaw`SELECT set_config('app.auth_user_id', ${found.id}, true)`;
    const company = found.companyId
      ? await tx.company.findUnique({
          where: { id: found.companyId },
          select: { id: true, name: true, slug: true, status: true },
        })
      : null;
    return { ...found, company };
  });

  // Always run verification against a dummy hash when user is missing to mitigate timing enumeration.
  const dummyHash =
    "scrypt$16384$8$1$00000000000000000000000000000000$00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000";
  const isValid = await verifyPassword(input.password, user?.passwordHash ?? dummyHash);

  if (!user || !isValid) {
    if (user) {
      await writeAuditLog({
        companyId: user.companyId,
        actorUserId: user.id,
        action: "auth.login_failed",
        resourceType: "user",
        resourceId: user.id,
        metadata: { reason: "invalid_password" },
        ipAddress: meta.ipAddress,
      });
    }
    throw new ServiceError("INVALID_CREDENTIALS", "Invalid email or password.", 401);
  }

  if (user.status !== "ACTIVE") {
    throw new ServiceError("ACCOUNT_INACTIVE", "This user account is not active.", 403);
  }

  if (user.role !== "SUPER_ADMIN" && (!user.company || user.company.status === "SUSPENDED")) {
    throw new ServiceError("TENANT_SUSPENDED", "This company account is currently suspended.", 403);
  }

  await prisma.$transaction(async (tx) => {
    await applyTenantContext(tx, user.companyId, user.role === "SUPER_ADMIN");
    await tx.$executeRaw`SELECT set_config('app.auth_user_id', ${user.id}, true)`;
    await tx.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
  });

  const session = await createUserSession({ userId: user.id, companyId: user.companyId }, meta);

  await writeAuditLog({
    companyId: user.companyId,
    actorUserId: user.id,
    action: "auth.login_success",
    resourceType: "session",
    resourceId: session.sessionId,
    ipAddress: meta.ipAddress,
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      companyId: user.companyId,
      companyName: user.company?.name ?? null,
      companySlug: user.company?.slug ?? null,
    },
    session,
  };
}

export async function acceptTeamInvitation(
  input: AcceptTeamInvitationInput,
  meta: SessionClientMeta = {}
) {
  const tokenHash = hashSessionToken(input.token);
  const now = new Date();

  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.invitation_token_hash', ${tokenHash}, true)`;
      const invitation = await tx.userInvitation.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          companyId: true,
          email: true,
          fullName: true,
          role: true,
          expiresAt: true,
          acceptedAt: true,
          revokedAt: true,
        },
      });

      if (
        !invitation ||
        invitation.acceptedAt ||
        invitation.revokedAt ||
        invitation.expiresAt <= now
      ) {
        throw new ServiceError(
          "INVITATION_INVALID",
          "This invitation is invalid, expired, or has already been used.",
          400
        );
      }

      const passwordHash = await hashPassword(input.password);
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${invitation.companyId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.is_super_admin', 'false', true)`;
      const claimed = await tx.userInvitation.updateMany({
        where: {
          id: invitation.id,
          tokenHash,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { acceptedAt: now },
      });

      if (claimed.count !== 1) {
        throw new ServiceError(
          "INVITATION_INVALID",
          "This invitation is invalid, expired, or has already been used.",
          400
        );
      }

      const user = await tx.user.create({
        data: {
          companyId: invitation.companyId,
          email: invitation.email,
          fullName: invitation.fullName,
          passwordHash,
          role: invitation.role,
          status: "ACTIVE",
        },
        select: { id: true, companyId: true, email: true, fullName: true, role: true },
      });

      await writeAuditLog(
        {
          companyId: user.companyId,
          actorUserId: user.id,
          action: "team.invitation_accepted",
          resourceType: "user",
          resourceId: user.id,
          metadata: { email: user.email, role: user.role, invitationId: invitation.id },
          ipAddress: meta.ipAddress,
        },
        tx
      );

      return { accepted: true, email: user.email };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ServiceError(
        "EMAIL_ALREADY_EXISTS",
        "An account with this email address already exists.",
        409
      );
    }
    throw error;
  }
}

export async function completePasswordReset(
  input: CompletePasswordResetInput,
  meta: SessionClientMeta = {}
) {
  const tokenHash = hashSessionToken(input.token);
  const now = new Date();

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.password_reset_token_hash', ${tokenHash}, true)`;
      const reset = await tx.passwordResetToken.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          companyId: true,
          userId: true,
          expiresAt: true,
          consumedAt: true,
          revokedAt: true,
        },
      });

      if (!reset || reset.consumedAt || reset.revokedAt || reset.expiresAt <= now) {
        throw new ServiceError(
          "PASSWORD_RESET_INVALID",
          "This password reset link is invalid, expired, or has already been used.",
          400
        );
      }

      const passwordHash = await hashPassword(input.password);
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${reset.companyId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.is_super_admin', 'false', true)`;
      await tx.$executeRaw`SELECT set_config('app.auth_user_id', ${reset.userId}, true)`;
      const claimed = await tx.passwordResetToken.updateMany({
        where: {
          id: reset.id,
          tokenHash,
          consumedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });

      if (claimed.count !== 1) {
        throw new ServiceError(
          "PASSWORD_RESET_INVALID",
          "This password reset link is invalid, expired, or has already been used.",
          400
        );
      }

      await tx.user.update({
        where: { id: reset.userId },
        data: { passwordHash },
      });
      await tx.session.updateMany({
        where: { userId: reset.userId, companyId: reset.companyId, revokedAt: null },
        data: { revokedAt: now },
      });
      await writeAuditLog(
        {
          companyId: reset.companyId,
          actorUserId: reset.userId,
          action: "auth.password_reset_completed",
          resourceType: "user",
          resourceId: reset.userId,
          ipAddress: meta.ipAddress,
        },
        tx
      );
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      throw new ServiceError(
        "PASSWORD_RESET_INVALID",
        "This password reset link is invalid, expired, or has already been used.",
        400
      );
    }
    throw error;
  }
}

export async function logoutSession(
  rawToken: string | undefined,
  actor?: { userId: string; companyId: string | null },
  meta: SessionClientMeta = {}
): Promise<void> {
  const revoked = await revokeSessionByToken(rawToken);
  if (revoked && actor) {
    await writeAuditLog({
      companyId: actor.companyId,
      actorUserId: actor.userId,
      action: "auth.logout",
      resourceType: "session",
      ipAddress: meta.ipAddress,
    });
  }
}
