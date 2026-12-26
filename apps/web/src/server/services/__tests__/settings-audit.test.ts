import { describe, expect, it, vi } from "vitest";
import { AuthorizationError } from "@/server/security/rbac";
import {
  exportAuditLogsCsv,
  listAuditLogs,
  listAuditLogsQuerySchema,
} from "@/server/services/audit.service";

const { mockFindMany, mockCount } = vi.hoisted(() => ({
  mockFindMany: vi.fn().mockResolvedValue([]),
  mockCount: vi.fn().mockResolvedValue(0),
}));

vi.mock("@/server/db/prisma", () => ({
  applyTenantContext: vi.fn(),
  runInTenantTransaction: vi.fn(
    async (_companyId: string | null, _isSuperAdmin: boolean, fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        auditLog: {
          findMany: mockFindMany,
          count: mockCount,
        },
      })
  ),
}));

const ownerCtx = {
  userId: "user-1",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha",
  companySlug: "alpha",
  email: "owner@alpha.test",
  fullName: "Owner",
  role: "COMPANY_OWNER" as const,
  sessionId: "sess-1",
};

const repCtx = {
  ...ownerCtx,
  userId: "user-2",
  role: "SALES_REP" as const,
};

describe("Settings & Administration — Audit Logs Service & Export", () => {
  it("validates query pagination and date/resource filters cleanly", () => {
    const parsed = listAuditLogsQuerySchema.parse({
      page: "2",
      pageSize: "50",
      resourceType: "lead",
      search: "converted",
    });
    expect(parsed).toMatchObject({
      page: 2,
      pageSize: 50,
      resourceType: "lead",
      search: "converted",
    });
    expect(() => listAuditLogsQuerySchema.parse({ page: "abc" })).toThrow();
    expect(() => listAuditLogsQuerySchema.parse({ pageSize: "500" })).toThrow();
  });

  it("denies SALES_REP access to audit log listing and CSV export", async () => {
    await expect(listAuditLogs(repCtx, {})).rejects.toBeInstanceOf(AuthorizationError);
    await expect(exportAuditLogsCsv(repCtx, {})).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("neutralizes CSV formulas in exported audit log cells and flags truncation", async () => {
    mockCount.mockResolvedValueOnce(2500);
    mockFindMany.mockResolvedValueOnce([
      {
        createdAt: new Date("2026-12-26T03:00:00.000Z"),
        action: "=CMD()",
        resourceType: "lead",
        resourceId: "lead-1",
        ipAddress: "127.0.0.1",
        actorUser: {
          fullName: "@Admin",
          email: "admin@alpha.test",
          role: "COMPANY_ADMIN",
        },
      },
    ]);

    const res = await exportAuditLogsCsv(ownerCtx, { resourceType: "lead" });
    expect(res.truncated).toBe(true);
    expect(res.exportedCount).toBe(1);
    expect(res.csv).toContain("\"'=CMD()\"");
    expect(res.csv).toContain("\"'@Admin\"");
  });
});
