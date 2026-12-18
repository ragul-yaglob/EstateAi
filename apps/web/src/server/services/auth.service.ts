import crypto from "node:crypto";
import { prisma } from "@/server/db/prisma";
import { slugifyCompanyName } from "@/lib/utils";
import { hashPassword, verifyPassword } from "@/server/security/crypto";
import {
  createUserSession,
  revokeSessionByToken,
  SessionClientMeta,
} from "@/server/security/session";
import { writeAuditLog } from "@/server/services/audit.service";
import { ServiceError } from "@/server/http/api-response";
import { LoginInput, RegisterInput } from "@/server/validation/auth";

export async function registerCompanyOwner(input: RegisterInput, meta: SessionClientMeta = {}) {
  const existingUser = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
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

  const result = await prisma.$transaction(async (tx) => {
    const company = await tx.company.create({
      data: {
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
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    include: {
      company: {
        select: { id: true, name: true, slug: true, status: true },
      },
    },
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

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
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
