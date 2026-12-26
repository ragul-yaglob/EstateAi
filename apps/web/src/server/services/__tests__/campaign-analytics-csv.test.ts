import { describe, expect, it, vi } from "vitest";
import { sanitizeCsvCell } from "@/server/services/campaign-analytics-csv";
import { getCampaignAnalytics } from "@/server/services/campaign-analytics.service";
import { AuthorizationError } from "@/server/security/rbac";

const mockCampaignCount = vi.fn().mockResolvedValue(2);
const mockCampaignFindMany = vi.fn().mockResolvedValue([]);

vi.mock("@/server/db/prisma", () => ({
  runInTenantTransaction: vi.fn(
    async (_companyId: string, _isSuperAdmin: boolean, fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        campaign: {
          count: mockCampaignCount,
          findMany: mockCampaignFindMany,
        },
        lead: { findMany: vi.fn().mockResolvedValue([]) },
        appointment: { findMany: vi.fn().mockResolvedValue([]) },
      })
  ),
}));

describe("Phase 6 campaign analytics CSV sanitization and RBAC", () => {
  it("neutralizes formula prefixes and dangerous leading whitespace", () => {
    expect(sanitizeCsvCell("=SUM(A1:A2)")).toBe("\"'=SUM(A1:A2)\"");
    expect(sanitizeCsvCell("+1+1")).toBe("\"'+1+1\"");
    expect(sanitizeCsvCell("  @SUM(A1)")).toBe("\"'  @SUM(A1)\"");
    expect(sanitizeCsvCell("\t-HYPERLINK(\"x\")")).toBe("\"'-HYPERLINK(\"\"x\"\")\"");
  });

  it("preserves legitimate names and escapes quotes and commas", () => {
    expect(sanitizeCsvCell("Whitefield Launch")).toBe("\"Whitefield Launch\"");
    expect(sanitizeCsvCell('Villa "Premium", Phase 2')).toBe("\"Villa \"\"Premium\"\", Phase 2\"");
  });

  it("denies SALES_REP access to tenant-wide campaign analytics", async () => {
    await expect(
      getCampaignAnalytics(
        {
          userId: "rep-1",
          companyId: "comp-1",
          companyName: "Co",
          companySlug: "co",
          email: "rep@co.test",
          fullName: "Rep",
          role: "SALES_REP",
          sessionId: "sess-1",
        },
        {}
      )
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("returns bounded pagination metadata for authorized managers", async () => {
    mockCampaignCount.mockResolvedValueOnce(250);
    const report = await getCampaignAnalytics(
      {
        userId: "mgr-1",
        companyId: "comp-1",
        companyName: "Co",
        companySlug: "co",
        email: "mgr@co.test",
        fullName: "Manager",
        role: "SALES_MANAGER",
        sessionId: "sess-2",
      },
      { page: 1, limit: 25 }
    );

    expect(mockCampaignFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 200 })
    );
    expect(report.pagination).toEqual({
      page: 1,
      limit: 25,
      total: 0,
      totalMatching: 250,
      totalPages: 1,
      truncated: true,
    });
  });
});
