import { describe, expect, it, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError, type AuthContext } from "@/server/security/rbac";
import { createLeadSchema } from "@/server/validation/crm";

const {
  mockLeadFindFirst,
  mockLeadUpdate,
  mockCustomerFindFirst,
  mockCustomerCreate,
  mockLeadActivityCreate,
  mockAutomationEventCreate,
  mockAuditCreate,
} = vi.hoisted(() => ({
  mockLeadFindFirst: vi.fn(),
  mockLeadUpdate: vi.fn(),
  mockCustomerFindFirst: vi.fn(),
  mockCustomerCreate: vi.fn(),
  mockLeadActivityCreate: vi.fn(),
  mockAutomationEventCreate: vi.fn(),
  mockAuditCreate: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const mockTx = {
    $executeRaw: vi.fn(),
    lead: {
      findFirst: mockLeadFindFirst,
      update: mockLeadUpdate,
    },
    customer: {
      findFirst: mockCustomerFindFirst,
      create: mockCustomerCreate,
    },
    leadActivity: {
      create: mockLeadActivityCreate,
    },
    automationEvent: {
      create: mockAutomationEventCreate,
    },
    auditLog: {
      create: mockAuditCreate,
    },
  };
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

import { resolveCrmScope } from "@/server/services/crm-helpers";
import { convertLeadToCustomer, updateLead } from "@/server/services/lead.service";

const ownerCtx: AuthContext = {
  userId: "00000000-0000-0000-0000-000000000001",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "owner@alpha.test",
  fullName: "Alpha Owner",
  role: "COMPANY_OWNER",
  sessionId: "sess-1",
};

const salesRepCtx: AuthContext = {
  ...ownerCtx,
  userId: "00000000-0000-0000-0000-000000000002",
  role: "SALES_REP",
};

describe("CRM Validation & RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects inverted budget range on lead creation", () => {
    const parsed = createLeadSchema.safeParse({
      fullName: "Test Lead",
      budgetMin: 10000000,
      budgetMax: 5000000,
    });
    expect(parsed.success).toBe(false);
  });

  it("scopes SALES_REP to assigned records and blocks cross-tenant access", () => {
    const repScope = resolveCrmScope(salesRepCtx);
    expect(repScope.isSalesRep).toBe(true);
    expect(repScope.scopedUserId).toBe(salesRepCtx.userId);

    expect(() =>
      resolveCrmScope(ownerCtx, "00000000-0000-0000-0000-0000000000bb")
    ).toThrow(AuthorizationError);
  });

  it("prevents SALES_REP from reassigning leads to another salesperson", async () => {
    await expect(
      updateLead(salesRepCtx, "00000000-0000-0000-0000-000000000099", {
        assignedToUserId: ownerCtx.userId,
      })
    ).rejects.toThrow(AuthorizationError);
  });

  it("prevents duplicate customer creation during lead conversion when email/phone matches", async () => {
    mockLeadFindFirst.mockResolvedValueOnce({
      id: "lead-1",
      companyId: ownerCtx.companyId,
      customerId: null,
      fullName: "Ananya Roy",
      email: "ananya@example.test",
      phone: "+919876543210",
      preferredLocation: "Indiranagar",
      budgetMin: null,
      budgetMax: null,
      notes: null,
      qualifiedAt: null,
      convertedAt: null,
      lostAt: null,
    });
    mockCustomerFindFirst.mockResolvedValueOnce({
      id: "cust-existing",
      companyId: ownerCtx.companyId,
      fullName: "Ananya Roy",
      email: "ananya@example.test",
    });
    mockLeadUpdate.mockResolvedValueOnce({ id: "lead-1" });

    const res = await convertLeadToCustomer(ownerCtx, "lead-1", {});
    expect(res.createdNew).toBe(false);
    expect(res.customer.id).toBe("cust-existing");
    expect(mockCustomerCreate).not.toHaveBeenCalled();
  });
});
