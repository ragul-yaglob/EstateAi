import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AuthContext } from "@/server/security/rbac";

const { mockPropertyFindFirst, mockAuditFindMany, mockUserFindMany } = vi.hoisted(() => ({
  mockPropertyFindFirst: vi.fn(),
  mockAuditFindMany: vi.fn(),
  mockUserFindMany: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const mockTx = {
    $executeRaw: vi.fn(),
    property: { findFirst: mockPropertyFindFirst },
    auditLog: { findMany: mockAuditFindMany },
    user: { findMany: mockUserFindMany },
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

import { getProperty } from "@/server/services/property.service";

const companyA = "00000000-0000-0000-0000-0000000000aa";
const companyB = "00000000-0000-0000-0000-0000000000bb";
const repId = "00000000-0000-0000-0000-000000000002";
const otherRepId = "00000000-0000-0000-0000-000000000003";

function context(role: "SALES_REP" | "SALES_MANAGER" | "SUPER_ADMIN", companyId = companyA): AuthContext {
  return {
    userId: role === "SALES_REP" ? repId : "00000000-0000-0000-0000-000000000001",
    companyId: role === "SUPER_ADMIN" ? companyId : companyId,
    companyName: "Alpha Realty",
    companySlug: "alpha",
    email: "user@alpha.test",
    fullName: "EstateAI User",
    role,
    sessionId: "session-property-test",
  };
}

function mixedProperty() {
  return {
    id: "00000000-0000-0000-0000-000000000100",
    companyId: companyA,
    title: "Adyar Villa",
    location: "Adyar",
    propertyType: "VILLA",
    bhk: 4,
    price: "12500000",
    status: "AVAILABLE",
    enquiryCount: 2,
    createdAt: new Date(),
    updatedAt: new Date(),
    interestedLeads: [
      {
        id: "lead-own",
        fullName: "Own Lead",
        email: "own@example.com",
        phone: "+910000000001",
        status: "QUALIFIED",
        intent: "BUY",
        assignedToUserId: repId,
        customerId: null,
        updatedAt: new Date(),
      },
      {
        id: "lead-other",
        fullName: "Other Lead",
        email: "other@example.com",
        phone: "+910000000002",
        status: "QUALIFIED",
        intent: "RENT",
        assignedToUserId: otherRepId,
        customerId: null,
        updatedAt: new Date(),
      },
    ],
    leadInterests: [
      {
        id: "interest-own",
        notes: "Own interest",
        createdAt: new Date(),
        lead: {
          id: "lead-own",
          fullName: "Own Lead",
          email: "own@example.com",
          phone: "+910000000001",
          status: "QUALIFIED",
          assignedToUserId: repId,
          customerId: null,
        },
      },
      {
        id: "interest-other",
        notes: "Other interest",
        createdAt: new Date(),
        lead: {
          id: "lead-other",
          fullName: "Other Lead",
          email: "other@example.com",
          phone: "+910000000002",
          status: "QUALIFIED",
          assignedToUserId: otherRepId,
          customerId: null,
        },
      },
    ],
    appointments: [
      {
        id: "appt-own",
        title: "Own visit",
        status: "SCHEDULED",
        startsAt: new Date(),
        completedAt: null,
        leadId: "lead-own",
        customerId: null,
        assignedToUserId: repId,
        lead: {
          id: "lead-own",
          fullName: "Own Lead",
          email: "own@example.com",
          phone: "+910000000001",
          assignedToUserId: repId,
        },
        customer: null,
      },
      {
        id: "appt-own-assigned-other-lead",
        title: "Assigned visit with another rep's lead",
        status: "SCHEDULED",
        startsAt: new Date(),
        completedAt: null,
        leadId: "lead-other",
        customerId: "customer-other",
        assignedToUserId: repId,
        lead: {
          id: "lead-other",
          fullName: "Other Lead",
          email: "other@example.com",
          phone: "+910000000002",
          assignedToUserId: otherRepId,
        },
        customer: {
          id: "customer-other",
          fullName: "Other Customer",
          email: "other.customer@example.com",
          phone: "+910000000003",
          leads: [],
        },
      },
      {
        id: "appt-other",
        title: "Other visit",
        status: "SCHEDULED",
        startsAt: new Date(),
        completedAt: null,
        leadId: "lead-other",
        customerId: null,
        assignedToUserId: otherRepId,
        lead: {
          id: "lead-other",
          fullName: "Other Lead",
          email: "other@example.com",
          phone: "+910000000002",
          assignedToUserId: otherRepId,
        },
        customer: null,
      },
    ],
    assignments: [
      {
        id: "assignment-own",
        assignedToUserId: repId,
        assignedTo: { id: repId, fullName: "Own Rep", email: "own.rep@example.com", role: "SALES_REP" },
      },
      {
        id: "assignment-other",
        assignedToUserId: otherRepId,
        assignedTo: {
          id: otherRepId,
          fullName: "Other Rep",
          email: "other.rep@example.com",
          role: "SALES_REP",
        },
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuditFindMany.mockResolvedValue([]);
  mockUserFindMany.mockResolvedValue([]);
});

describe("Property detail CRM record-level authorization", () => {
  it("allows a Sales Rep to receive only their own assigned lead relationships", async () => {
    mockPropertyFindFirst.mockResolvedValue(mixedProperty());

    const result = await getProperty(context("SALES_REP"), mixedProperty().id);

    expect(result.interestedLeads.map((lead) => lead.id)).toEqual(["lead-own"]);
    expect(result.leadInterests.map((interest) => interest.lead?.id)).toEqual(["lead-own"]);
    expect(result.appointments.map((appointment) => appointment.id)).toEqual([
      "appt-own",
      "appt-own-assigned-other-lead",
    ]);
    expect(result.assignments.map((assignment) => assignment.id)).toEqual(["assignment-own"]);
    expect(mockPropertyFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          interestedLeads: expect.objectContaining({
            where: { assignedToUserId: repId },
          }),
          assignments: expect.objectContaining({
            where: { assignedToUserId: repId },
          }),
        }),
      })
    );
  });

  it("does not return another representative's lead or appointment contact data", async () => {
    mockPropertyFindFirst.mockResolvedValue(mixedProperty());

    const result = await getProperty(context("SALES_REP"), mixedProperty().id);
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain("Other Lead");
    expect(serialized).not.toContain("other@example.com");
    expect(serialized).not.toContain("+910000000002");
    expect(serialized).not.toContain("Other Customer");
    expect(serialized).not.toContain("other.customer@example.com");
    expect(serialized).not.toContain("+910000000003");
    expect(serialized).not.toContain("Other Rep");
    expect(serialized).not.toContain("other.rep@example.com");
  });

  it("redacts unauthorized linked contacts from an appointment assigned to the Sales Rep", async () => {
    mockPropertyFindFirst.mockResolvedValue(mixedProperty());

    const result = await getProperty(context("SALES_REP"), mixedProperty().id);
    const appointment = result.appointments.find(
      (item) => item.id === "appt-own-assigned-other-lead"
    );

    expect(appointment).toMatchObject({
      leadId: null,
      customerId: null,
      lead: null,
      customer: null,
    });
  });

  it("allows managers and tenant administrators to receive mixed authorized relationships", async () => {
    mockPropertyFindFirst.mockResolvedValue(mixedProperty());

    const manager = await getProperty(context("SALES_MANAGER"), mixedProperty().id);
    expect(manager.interestedLeads).toHaveLength(2);
    expect(manager.leadInterests).toHaveLength(2);
    expect(manager.appointments).toHaveLength(3);

    mockPropertyFindFirst.mockResolvedValue(mixedProperty());
    const superAdmin = await getProperty(context("SUPER_ADMIN"), mixedProperty().id);
    expect(superAdmin.interestedLeads).toHaveLength(2);
  });

  it("blocks cross-tenant property detail access", async () => {
    await expect(
      getProperty(context("SALES_MANAGER", companyA), mixedProperty().id, companyB)
    ).rejects.toMatchObject({
      code: "FORBIDDEN_TENANT_MISMATCH",
      statusCode: 403,
    });
  });
});
