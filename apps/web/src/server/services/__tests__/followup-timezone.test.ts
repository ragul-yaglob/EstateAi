import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AuthContext } from "@/server/security/rbac";
import { followUpListQuerySchema } from "@/server/validation/crm";

const { mockCompanyFindUnique, mockFollowUpFindMany, mockFollowUpCount } = vi.hoisted(() => ({
  mockCompanyFindUnique: vi.fn(),
  mockFollowUpFindMany: vi.fn(),
  mockFollowUpCount: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const tx = {
    company: { findUnique: mockCompanyFindUnique },
    followUp: {
      findMany: mockFollowUpFindMany,
      count: mockFollowUpCount,
    },
  };
  const fakeClient = {
    ...tx,
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => Promise<unknown>) =>
      callback(tx)
    ),
  } as unknown as PrismaClient;
  return {
    ...actual,
    prisma: fakeClient,
    runInTenantTransaction: (
      _companyId: string | null,
      _isSuperAdmin: boolean,
      callback: (transaction: unknown) => Promise<unknown>
    ) => callback(tx),
  };
});

import { listFollowUps } from "@/server/services/followup.service";

const companyId = "00000000-0000-0000-0000-0000000000aa";
const managerContext: AuthContext = {
  userId: "00000000-0000-0000-0000-000000000001",
  companyId,
  companyName: "Example Realty",
  companySlug: "example-realty",
  email: "manager@example.test",
  fullName: "Sales Manager",
  role: "COMPANY_ADMIN",
  sessionId: "followup-timezone-test",
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-03-08T16:00:00.000Z"));
  vi.clearAllMocks();
  mockCompanyFindUnique.mockResolvedValue({ timezone: "America/New_York" });
  mockFollowUpFindMany.mockResolvedValue([]);
  mockFollowUpCount.mockResolvedValue(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("follow-up tenant-local day filtering", () => {
  it("uses tenant timezone day bounds across a DST transition", async () => {
    await listFollowUps(managerContext, followUpListQuerySchema.parse({ tab: "today" }));

    expect(mockCompanyFindUnique).toHaveBeenCalledWith({
      where: { id: companyId },
      select: { timezone: true },
    });
    expect(mockFollowUpFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { companyId },
            {
              status: "PENDING",
              dueAt: {
                gte: new Date("2026-03-08T05:00:00.000Z"),
                lte: new Date("2026-03-09T03:59:59.999Z"),
              },
            },
          ],
        },
      })
    );
  });
});
