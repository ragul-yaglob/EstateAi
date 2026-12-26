import { describe, expect, it, vi } from "vitest";
import { AuthorizationError } from "@/server/security/rbac";
import { ServiceError } from "@/server/http/api-response";
import {
  createTeamPasswordReset,
  listTeamInvitations,
  updateTeamMember,
} from "@/server/services/team.service";

const { mockUserFindFirst, mockSessionUpdateMany, mockWriteAuditLog } = vi.hoisted(() => ({
  mockUserFindFirst: vi.fn(),
  mockSessionUpdateMany: vi.fn().mockResolvedValue({ count: 1 }),
  mockWriteAuditLog: vi.fn(),
}));

vi.mock("@/server/db/prisma", () => ({
  runInTenantTransaction: vi.fn(
    async (_companyId: string, _isSuperAdmin: boolean, fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        user: {
          findFirst: mockUserFindFirst,
          update: vi.fn(),
        },
        userInvitation: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        session: {
          updateMany: mockSessionUpdateMany,
        },
      })
  ),
}));

vi.mock("@/server/services/tenant-context.service", () => ({
  resolveSelectedTenant: vi.fn(async (ctx: { companyId: string | null }) => ({
    tenantOptions: [],
    selectedCompanyId: ctx.companyId,
  })),
}));

vi.mock("@/server/services/audit.service", () => ({
  writeAuditLog: mockWriteAuditLog,
}));

const adminCtx = {
  userId: "admin-1",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha",
  companySlug: "alpha",
  email: "admin@alpha.test",
  fullName: "Company Admin",
  role: "COMPANY_ADMIN" as const,
  sessionId: "sess-admin",
};

const salesManagerCtx = {
  ...adminCtx,
  userId: "mgr-1",
  role: "SALES_MANAGER" as const,
};

describe("Team & Auth RBAC Boundaries", () => {
  it("denies SALES_MANAGER access to pending team invitations list", async () => {
    await expect(listTeamInvitations(salesManagerCtx)).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("blocks administrators from changing their own role", async () => {
    await expect(
      updateTeamMember(adminCtx, adminCtx.userId, { role: "SALES_REP" })
    ).rejects.toBeInstanceOf(ServiceError);
  });

  it("protects SUPER_ADMIN targets from tenant-level role/status updates and password resets", async () => {
    mockUserFindFirst.mockResolvedValue({
      id: "sa-user",
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      email: "sa@estateai.test",
    });

    await expect(
      updateTeamMember(adminCtx, "sa-user", { status: "SUSPENDED" })
    ).rejects.toBeInstanceOf(ServiceError);

    await expect(createTeamPasswordReset(adminCtx, "sa-user")).rejects.toBeInstanceOf(ServiceError);
  });
});
