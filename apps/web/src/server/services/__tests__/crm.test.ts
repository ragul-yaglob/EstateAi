import { describe, expect, it, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError, type AuthContext } from "@/server/security/rbac";
import { createLeadSchema } from "@/server/validation/crm";

const {
  mockLeadFindFirst,
  mockLeadFindMany,
  mockLeadUpdate,
  mockUserFindFirst,
  mockCustomerFindFirst,
  mockCustomerCreate,
  mockLeadActivityCreate,
  mockAutomationEventCreate,
  mockAuditCreate,
} = vi.hoisted(() => ({
  mockLeadFindFirst: vi.fn(),
  mockLeadFindMany: vi.fn(),
  mockLeadUpdate: vi.fn(),
  mockUserFindFirst: vi.fn(),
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
      findMany: mockLeadFindMany,
      update: mockLeadUpdate,
    },
    customer: {
      findFirst: mockCustomerFindFirst,
      create: mockCustomerCreate,
    },
    user: { findFirst: mockUserFindFirst },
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

import {
  buildCrmTeamMetadataWhere,
  buildLeadStatusTimestampPatch,
  isValidLeadStatusTransition,
  resolveCrmScope,
} from "@/server/services/crm-helpers";
import {
  bulkUpdateLeads,
  convertLeadToCustomer,
  createLead,
  updateLead,
} from "@/server/services/lead.service";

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

  it("limits CRM team metadata to the signed-in sales representative", () => {
    expect(buildCrmTeamMetadataWhere(resolveCrmScope(salesRepCtx))).toEqual({
      companyId: salesRepCtx.companyId,
      status: "ACTIVE",
      role: { in: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"] },
      id: salesRepCtx.userId,
    });
  });

  it("keeps the active tenant team available in CRM metadata for managers", () => {
    expect(buildCrmTeamMetadataWhere(resolveCrmScope(ownerCtx))).toEqual({
      companyId: ownerCtx.companyId,
      status: "ACTIVE",
      role: { in: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER", "SALES_REP"] },
    });
  });

  it("prevents SALES_REP from reassigning leads to another salesperson", async () => {
    await expect(
      updateLead(salesRepCtx, "00000000-0000-0000-0000-000000000099", {
        assignedToUserId: ownerCtx.userId,
      })
    ).rejects.toThrow(AuthorizationError);
  });

  it("does not let a Sales Rep convert an owned lead into another Rep's customer", async () => {
    mockLeadFindFirst.mockResolvedValueOnce({
      id: "lead-owned",
      companyId: ownerCtx.companyId,
      customerId: null,
      fullName: "Owned Lead",
      qualifiedAt: null,
      convertedAt: null,
      lostAt: null,
    });
    mockCustomerFindFirst.mockResolvedValueOnce(null);

    await expect(
      convertLeadToCustomer(salesRepCtx, "lead-owned", {
        existingCustomerId: "customer-other",
      })
    ).rejects.toMatchObject({ code: "CUSTOMER_NOT_FOUND", statusCode: 404 });

    expect(mockCustomerFindFirst).toHaveBeenCalledWith({
      where: {
        id: "customer-other",
        companyId: ownerCtx.companyId,
        archivedAt: null,
        leads: { some: { assignedToUserId: salesRepCtx.userId } },
      },
    });
    expect(mockLeadUpdate).not.toHaveBeenCalled();
  });

  it("requires the conversion workflow for every direct CONVERTED status path", async () => {
    const expectedError = {
      code: "LEAD_CONVERSION_REQUIRED",
      statusCode: 409,
    };
    await expect(
      createLead(ownerCtx, {
        fullName: "Converted Lead",
        source: "WEBSITE",
        priority: "MEDIUM",
        intent: "BUY",
        status: "CONVERTED",
      })
    ).rejects.toMatchObject(expectedError);
    await expect(
      updateLead(ownerCtx, "lead-1", { status: "CONVERTED" })
    ).rejects.toMatchObject(expectedError);
    await expect(
      bulkUpdateLeads(ownerCtx, {
        leadIds: ["lead-1"],
        action: "UPDATE_STATUS",
        status: "CONVERTED",
      })
    ).rejects.toMatchObject(expectedError);

    expect(mockLeadFindMany).not.toHaveBeenCalled();
  });

  it("enforces lead stage transitions and clears lost time when a lead is reopened", () => {
    expect(isValidLeadStatusTransition("NEW", "CONTACTED")).toBe(true);
    expect(isValidLeadStatusTransition("NEW", "NEGOTIATION")).toBe(false);
    expect(isValidLeadStatusTransition("LOST", "QUALIFIED")).toBe(true);
    expect(isValidLeadStatusTransition("CONVERTED", "QUALIFIED")).toBe(false);

    const patch = buildLeadStatusTimestampPatch("QUALIFIED", {
      qualifiedAt: null,
      convertedAt: null,
      lostAt: new Date("2026-12-01T10:00:00.000Z"),
    });
    expect(patch).toMatchObject({ qualifiedAt: expect.any(Date), lostAt: null });
  });

  it("rejects invalid single-record lead stage changes before writing", async () => {
    mockLeadFindFirst.mockResolvedValueOnce({
      id: "lead-1",
      companyId: ownerCtx.companyId,
      status: "NEGOTIATION",
      qualifiedAt: new Date(),
      convertedAt: null,
      lostAt: null,
    });

    await expect(
      updateLead(ownerCtx, "lead-1", { status: "NEW" })
    ).rejects.toMatchObject({ code: "INVALID_LEAD_STATUS_TRANSITION", statusCode: 409 });
    expect(mockLeadUpdate).not.toHaveBeenCalled();
  });

  it("rejects a bulk request when any selected lead is outside the caller's scope", async () => {
    mockLeadFindMany.mockResolvedValueOnce([
      {
        id: "lead-owned",
        status: "NEW",
        customerId: null,
        qualifiedAt: null,
        convertedAt: null,
        lostAt: null,
        assignedToUserId: salesRepCtx.userId,
        updatedAt: new Date(),
      },
    ]);

    await expect(
      bulkUpdateLeads(salesRepCtx, {
        leadIds: ["lead-owned", "lead-other"],
        action: "UPDATE_STATUS",
        status: "CONTACTED",
      })
    ).rejects.toMatchObject({ code: "LEADS_NOT_FOUND", statusCode: 404 });
    expect(mockLeadUpdate).not.toHaveBeenCalled();
  });

  it("emits a workflow event for each changed lead in a bulk status update", async () => {
    const updatedAt = new Date("2026-12-01T10:00:00.000Z");
    mockLeadFindMany.mockResolvedValueOnce([
      {
        id: "00000000-0000-0000-0000-000000000099",
        status: "NEW",
        customerId: null,
        qualifiedAt: null,
        convertedAt: null,
        lostAt: null,
        assignedToUserId: null,
        archivedAt: null,
        updatedAt,
      },
    ]);

    await bulkUpdateLeads(ownerCtx, {
      leadIds: ["00000000-0000-0000-0000-000000000099"],
      action: "UPDATE_STATUS",
      status: "QUALIFIED",
    });

    expect(mockAutomationEventCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: ownerCtx.companyId,
          eventType: "lead.status_changed",
          aggregateType: "lead",
          aggregateId: "00000000-0000-0000-0000-000000000099",
          payloadJson: expect.objectContaining({ from: "NEW", to: "QUALIFIED", bulk: true }),
        }),
      })
    );
  });

  it("emits a workflow event for each changed lead in a bulk assignment", async () => {
    const assignedToUserId = "00000000-0000-0000-0000-000000000022";
    mockUserFindFirst.mockResolvedValueOnce({ id: assignedToUserId, fullName: "Sales Rep" });
    mockLeadFindMany.mockResolvedValueOnce([
      {
        id: "00000000-0000-0000-0000-000000000099",
        status: "NEW",
        customerId: null,
        qualifiedAt: null,
        convertedAt: null,
        lostAt: null,
        assignedToUserId: null,
        updatedAt: new Date("2026-12-01T10:00:00.000Z"),
      },
    ]);

    await bulkUpdateLeads(ownerCtx, {
      leadIds: ["00000000-0000-0000-0000-000000000099"],
      action: "ASSIGN",
      assignedToUserId,
    });

    expect(mockAutomationEventCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: ownerCtx.companyId,
          eventType: "lead.assigned",
          aggregateType: "lead",
          aggregateId: "00000000-0000-0000-0000-000000000099",
          payloadJson: expect.objectContaining({
            previousAssigneeId: null,
            nextAssigneeId: assignedToUserId,
            bulk: true,
          }),
        }),
      })
    );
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
