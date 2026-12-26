import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const transaction = {
    $executeRaw: vi.fn(),
    passwordResetToken: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    userInvitation: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    user: {
      create: vi.fn(),
      update: vi.fn(),
    },
    session: {
      updateMany: vi.fn(),
    },
  };

  return {
    tx: transaction,
    prisma: {
      $transaction: vi.fn(async (callback: (client: typeof transaction) => Promise<unknown>) =>
        callback(transaction)
      ),
    },
  };
});

const { tx } = mocks;

vi.mock("@/server/db/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/server/security/crypto", () => ({
  hashPassword: vi.fn(async () => "scrypt$test"),
  hashSessionToken: vi.fn(() => "token-hash"),
  verifyPassword: vi.fn(),
}));
vi.mock("@/server/security/session", () => ({
  createUserSession: vi.fn(),
  revokeSessionByToken: vi.fn(),
}));
vi.mock("@/server/services/audit.service", () => ({ writeAuditLog: vi.fn() }));

import { acceptTeamInvitation, completePasswordReset } from "@/server/services/auth.service";

describe("authentication lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("accepts a valid invitation once and creates the user without a session", async () => {
    tx.userInvitation.findUnique.mockResolvedValue({
      id: "invitation-1",
      companyId: "company-1",
      email: "agent@example.test",
      fullName: "Test Agent",
      role: "SALES_REP",
      expiresAt: new Date(Date.now() + 60_000),
      acceptedAt: null,
      revokedAt: null,
    });
    tx.userInvitation.updateMany.mockResolvedValue({ count: 1 });
    tx.user.create.mockResolvedValue({
      id: "user-1",
      companyId: "company-1",
      email: "agent@example.test",
      fullName: "Test Agent",
      role: "SALES_REP",
    });

    await expect(
      acceptTeamInvitation({ token: "raw-invitation-token", password: "a-secure-password" })
    ).resolves.toEqual({ accepted: true, email: "agent@example.test" });

    expect(tx.userInvitation.updateMany).toHaveBeenCalledOnce();
    expect(tx.user.create).toHaveBeenCalledOnce();
    expect(tx.session.updateMany).not.toHaveBeenCalled();
  });

  it("rejects used invitations without creating an account", async () => {
    tx.userInvitation.findUnique.mockResolvedValue({
      id: "invitation-1",
      companyId: "company-1",
      email: "agent@example.test",
      fullName: "Test Agent",
      role: "SALES_REP",
      expiresAt: new Date(Date.now() + 60_000),
      acceptedAt: new Date(),
      revokedAt: null,
    });

    await expect(
      acceptTeamInvitation({ token: "raw-invitation-token", password: "a-secure-password" })
    ).rejects.toMatchObject({ code: "INVITATION_INVALID" });

    expect(tx.userInvitation.updateMany).not.toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled();
  });

  it("resets the password and revokes existing sessions", async () => {
    tx.passwordResetToken.findUnique.mockResolvedValue({
      id: "reset-1",
      companyId: "company-1",
      userId: "user-1",
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      revokedAt: null,
    });
    tx.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      completePasswordReset({ token: "raw-reset-token", password: "a-new-secure-password" })
    ).resolves.toBeUndefined();

    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { passwordHash: "scrypt$test" },
    });
    expect(tx.session.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1", companyId: "company-1", revokedAt: null },
        data: expect.objectContaining({ revokedAt: expect.any(Date) }),
      })
    );
  });

  it("does not change credentials when a reset token is expired", async () => {
    tx.passwordResetToken.findUnique.mockResolvedValue({
      id: "reset-1",
      companyId: "company-1",
      userId: "user-1",
      expiresAt: new Date(Date.now() - 60_000),
      consumedAt: null,
      revokedAt: null,
    });

    await expect(
      completePasswordReset({ token: "raw-reset-token", password: "a-new-secure-password" })
    ).rejects.toMatchObject({ code: "PASSWORD_RESET_INVALID" });

    expect(tx.passwordResetToken.updateMany).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.session.updateMany).not.toHaveBeenCalled();
  });
});
