import { describe, expect, it, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError } from "@/server/security/rbac";

const {
  mockFindFirst,
  mockFindMany,
  mockFindUnique,
  mockExecuteRaw,
  mockAuditCreate,
  mockUserUpdate,
  mockSessionUpdateMany,
  mockTx,
} = vi.hoisted(() => {
  const mockFindFirst = vi.fn();
  const mockFindMany = vi.fn();
  const mockFindUnique = vi.fn().mockResolvedValue({ id: "comp-a", name: "Alpha Realty", slug: "alpha" });
  const mockExecuteRaw = vi.fn();
  const mockAuditCreate = vi.fn();
  const mockUserUpdate = vi.fn();
  const mockSessionUpdateMany = vi.fn();

  const mockTx = {
    $executeRaw: mockExecuteRaw,
    user: {
      findFirst: mockFindFirst,
      findMany: mockFindMany,
      update: mockUserUpdate,
    },
    company: { findUnique: mockFindUnique },
    session: {
      updateMany: mockSessionUpdateMany,
    },
    auditLog: {
      create: mockAuditCreate,
      findMany: mockFindMany,
      count: vi.fn(),
    },
  };

  return {
    mockFindFirst,
    mockFindMany,
    mockFindUnique,
    mockExecuteRaw,
    mockAuditCreate,
    mockUserUpdate,
    mockSessionUpdateMany,
    mockTx,
  };
});

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const fakeClient = {
    ...mockTx,
    $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
  } as unknown as PrismaClient;

  return {
    ...actual,
    prisma: fakeClient,
    runInTenantTransaction: (
      companyId: string | null,
      isSuperAdmin: boolean,
      fn: (tx: unknown) => Promise<unknown>
    ) => actual.runInTenantTransaction(companyId, isSuperAdmin, fn as never, fakeClient),
  };
});

import { listAuditLogs } from "@/server/services/audit.service";
import { listTeamMembers, updateTeamMember } from "@/server/services/team.service";
import { AuthContext } from "@/server/security/rbac";
import { updateTeamMemberSchema } from "@/server/validation/auth";

const companyAOwner: AuthContext = {
  userId: "u-a1",
  companyId: "comp-a",
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "owner@alpha.com",
  fullName: "Owner A",
  role: "COMPANY_OWNER",
  sessionId: "sess-a1",
};

const companyARep: AuthContext = {
  ...companyAOwner,
  userId: "u-a2",
  role: "SALES_REP",
};

describe("Service-layer multi-tenant isolation & RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("denies a Company A owner from reading Company B audit logs", async () => {
    await expect(
      listAuditLogs(companyAOwner, { targetCompanyId: "comp-b" })
    ).rejects.toThrow(AuthorizationError);
    expect(mockFindMany).not.toHaveBeenCalled();
  });

  it("denies a SALES_REP from reading audit logs or team members", async () => {
    await expect(listAuditLogs(companyARep)).rejects.toThrow(AuthorizationError);
    await expect(listTeamMembers(companyARep)).rejects.toThrow(AuthorizationError);
  });

  it("scopes team queries to authenticated companyId and sets RLS transaction config", async () => {
    mockFindMany.mockResolvedValueOnce([]);
    await listTeamMembers(companyAOwner);
    expect(mockExecuteRaw).toHaveBeenCalledTimes(4);
    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: "comp-a" },
      })
    );
  });

  it("revokes active sessions and writes audit log when suspending a team member", async () => {
    mockFindFirst.mockResolvedValueOnce({
      id: "u-a2",
      role: "SALES_REP",
      status: "ACTIVE",
      email: "rep@alpha.com",
    });
    mockUserUpdate.mockResolvedValueOnce({
      id: "u-a2",
      email: "rep@alpha.com",
      fullName: "Rep A",
      role: "SALES_REP",
      status: "SUSPENDED",
      lastLoginAt: null,
      createdAt: new Date(),
    });

    const updated = await updateTeamMember(
      companyAOwner,
      "u-a2",
      { status: "SUSPENDED" },
      "127.0.0.1"
    );

    expect(updated.status).toBe("SUSPENDED");
    expect(mockSessionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "u-a2", companyId: "comp-a", revokedAt: null },
      })
    );
    expect(mockAuditCreate).toHaveBeenCalledTimes(1);
  });

  it("updates a team role inside the authenticated tenant and audits the change", async () => {
    mockFindFirst.mockResolvedValueOnce({
      id: "u-a2",
      role: "SALES_REP",
      status: "ACTIVE",
      email: "rep@alpha.com",
    });
    mockUserUpdate.mockResolvedValueOnce({
      id: "u-a2",
      email: "rep@alpha.com",
      fullName: "Rep A",
      role: "SALES_MANAGER",
      status: "ACTIVE",
      lastLoginAt: null,
      createdAt: new Date(),
    });

    const updated = await updateTeamMember(companyAOwner, "u-a2", { role: "SALES_MANAGER" });

    expect(updated.role).toBe("SALES_MANAGER");
    expect(mockFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "u-a2", companyId: "comp-a" } })
    );
    expect(mockUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "u-a2" }, data: { role: "SALES_MANAGER" } })
    );
    expect(mockSessionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "u-a2", companyId: "comp-a", revokedAt: null },
      })
    );
    expect(mockAuditCreate).toHaveBeenCalledTimes(1);
  });

  it("rejects empty team member updates", () => {
    expect(updateTeamMemberSchema.safeParse({}).success).toBe(false);
  });
});
