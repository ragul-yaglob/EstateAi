import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/server/security/rbac";

const mocks = vi.hoisted(() => {
  const tx = {
    customer: { findFirst: vi.fn(), update: vi.fn() },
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
vi.mock("@/server/services/audit.service", () => ({ writeAuditLog: vi.fn() }));

import { updateCustomer } from "@/server/services/customer.service";

const ctx: AuthContext = {
  userId: "00000000-0000-0000-0000-000000000001",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "admin@example.test",
  fullName: "Company Admin",
  role: "COMPANY_ADMIN",
  sessionId: "session-1",
};

describe("customer archive lifecycle", () => {
  beforeEach(() => vi.clearAllMocks());

  it("archives a customer only inside the authenticated tenant", async () => {
    const customerId = "00000000-0000-0000-0000-000000000099";
    mocks.tx.customer.findFirst.mockResolvedValueOnce({ id: customerId, archivedAt: null });
    mocks.tx.customer.update.mockResolvedValueOnce({ id: customerId, archivedAt: new Date() });

    await updateCustomer(ctx, customerId, { archived: true });

    expect(mocks.tx.customer.findFirst).toHaveBeenCalledWith({
      where: { id: customerId, companyId: ctx.companyId },
    });
    expect(mocks.tx.customer.update).toHaveBeenCalledWith({
      where: { id: customerId },
      data: { archivedAt: expect.any(Date) },
    });
  });
});
