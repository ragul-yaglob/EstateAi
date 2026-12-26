import { describe, expect, it, vi } from "vitest";
import { AuthorizationError } from "@/server/security/rbac";
import { exportPropertiesCsv } from "@/server/services/property-export.service";

const { mockCount, mockFindMany } = vi.hoisted(() => ({
  mockCount: vi.fn().mockResolvedValue(2),
  mockFindMany: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/server/db/prisma", () => ({
  runInTenantTransaction: vi.fn(
    async (_companyId: string, _isSuperAdmin: boolean, fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        property: {
          count: mockCount,
          findMany: mockFindMany,
        },
      })
  ),
}));

const repCtx = {
  userId: "rep-1",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha",
  companySlug: "alpha",
  email: "rep@alpha.test",
  fullName: "Rep",
  role: "SALES_REP" as const,
  sessionId: "sess-1",
};

describe("Properties CSV Export (Schema-Safe)", () => {
  it("blocks cross-tenant property export requests", async () => {
    await expect(
      exportPropertiesCsv(repCtx, {
        companyId: "00000000-0000-0000-0000-0000000000bb",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("neutralizes formula prefixes and flags truncation above 2,000 rows", async () => {
    mockCount.mockResolvedValueOnce(2100);
    mockFindMany.mockResolvedValueOnce([
      {
        id: "prop-1",
        title: "=HYPERLINK(\"http://evil\")",
        location: "@Whitefield",
        propertyType: "VILLA",
        listingType: "SALE",
        bhk: 4,
        price: { toString: () => "25000000" },
        status: "AVAILABLE",
        enquiryCount: 3,
        createdAt: new Date("2026-12-26T00:00:00.000Z"),
      },
    ]);

    const res = await exportPropertiesCsv(repCtx, { status: "AVAILABLE" });
    expect(res.truncated).toBe(true);
    expect(res.exportedCount).toBe(1);
    expect(res.csv).toContain("\"'=HYPERLINK");
    expect(res.csv).toContain("\"'@Whitefield\"");
  });
});
