import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/server/security/rbac";

const { listLeadsMock, listCustomersMock } = vi.hoisted(() => ({
  listLeadsMock: vi.fn(),
  listCustomersMock: vi.fn(),
}));
vi.mock("@/server/services/lead.service", () => ({ listLeads: listLeadsMock }));
vi.mock("@/server/services/customer.service", () => ({ listCustomers: listCustomersMock }));

import { exportLeadsCsv } from "@/server/services/lead-export.service";
import { exportCustomersCsv } from "@/server/services/customer-export.service";

const rep: AuthContext = {
  userId: "rep-1",
  companyId: "company-1",
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "rep@example.test",
  fullName: "Sales Rep",
  role: "SALES_REP",
  sessionId: "session-1",
};

describe("CRM lead export", () => {
  beforeEach(() => vi.clearAllMocks());

  it("exports only the already-scoped lead result and neutralizes spreadsheet formulas", async () => {
    listLeadsMock.mockResolvedValueOnce({
      total: 1,
      items: [
        {
          id: "lead-1",
          fullName: "=HYPERLINK(\"https://bad.test\")",
          email: "rep@example.test",
          phone: null,
          source: "MANUAL",
          status: "NEW",
          priority: "MEDIUM",
          intent: "BUY",
          budgetMin: null,
          budgetMax: null,
          preferredLocation: null,
          preferredPropertyType: null,
          preferredBhk: null,
          assignedToUser: { fullName: "Sales Rep" },
          createdAt: new Date("2026-12-24T10:00:00.000Z"),
        },
      ],
    });

    const result = await exportLeadsCsv(rep, {
      page: 1,
      pageSize: 20,
      includeArchived: false,
    });

    expect(result).toMatchObject({ exportedCount: 1, truncated: false });
    expect(result.csv).toContain('\'=HYPERLINK(""https://bad.test"")');
    expect(listLeadsMock).toHaveBeenCalledWith(
      rep,
      expect.objectContaining({ page: 1, pageSize: 50, includeArchived: false })
    );
  });

  it("exports customer filters through the scoped service and marks archived records", async () => {
    listCustomersMock.mockResolvedValueOnce({
      total: 1,
      items: [
        {
          id: "customer-1",
          fullName: "Avery Chen",
          email: "avery@example.test",
          phone: null,
          companyName: "Avery Homes",
          address: "Main Road",
          preferredLocation: "Indiranagar",
          budgetMin: "1000000",
          budgetMax: "2000000",
          archivedAt: new Date("2026-12-20T10:00:00.000Z"),
          createdAt: new Date("2026-12-01T10:00:00.000Z"),
        },
      ],
    });

    const result = await exportCustomersCsv(rep, {
      page: 1,
      pageSize: 20,
      includeArchived: true,
      search: "Avery",
    });

    expect(result).toMatchObject({ exportedCount: 1, truncated: false });
    expect(result.csv).toContain("2026-12-20T10:00:00.000Z");
    expect(listCustomersMock).toHaveBeenCalledWith(
      rep,
      expect.objectContaining({ search: "Avery", includeArchived: true, pageSize: 50 })
    );
  });
});
