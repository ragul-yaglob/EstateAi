import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    customer: { findFirst: vi.fn() },
  };
  return {
    tx,
    runInTenantTransaction: vi.fn(
      async (
        _companyId: string,
        _isSuperAdmin: boolean,
        callback: (client: typeof tx) => Promise<unknown>
      ) => callback(tx)
    ),
  };
});

vi.mock("@/server/db/prisma", () => ({
  runInTenantTransaction: mocks.runInTenantTransaction,
}));

import { getCustomerById } from "@/server/services/customer.service";
import type { AuthContext } from "@/server/security/rbac";

const salesRep: AuthContext = {
  userId: "sales-rep-1",
  companyId: "company-1",
  companyName: "Example Realty",
  companySlug: "example-realty",
  email: "rep@example.test",
  fullName: "Sales Rep",
  role: "SALES_REP",
  sessionId: "session-1",
};

describe("customer detail record-level scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.customer.findFirst.mockResolvedValue({ id: "customer-1" });
  });

  it("limits a sales rep's customer detail relations to their assigned leads", async () => {
    await getCustomerById(salesRep, "customer-1");

    expect(mocks.tx.customer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "customer-1",
          companyId: "company-1",
          leads: { some: { assignedToUserId: "sales-rep-1" } },
        },
        include: expect.objectContaining({
          followUps: expect.objectContaining({
            where: {
              OR: [
                { assignedToUserId: "sales-rep-1" },
                { lead: { assignedToUserId: "sales-rep-1" } },
              ],
            },
          }),
          leadActivities: expect.objectContaining({
            where: { lead: { assignedToUserId: "sales-rep-1" } },
          }),
        }),
      })
    );
  });

  it("keeps complete customer relations available to company-wide CRM roles", async () => {
    await getCustomerById(
      { ...salesRep, role: "COMPANY_ADMIN" },
      "customer-1"
    );

    expect(mocks.tx.customer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          followUps: expect.objectContaining({ where: undefined }),
          leadActivities: expect.objectContaining({ where: undefined }),
        }),
      })
    );
  });
});
