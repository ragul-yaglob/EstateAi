import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/server/security/rbac";

const mocks = vi.hoisted(() => {
  const tx = {
    property: { findFirst: vi.fn(), update: vi.fn() },
    auditLog: { create: vi.fn() },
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

import { getPropertyStatusChoices, isValidPropertyStatusTransition } from "@/lib/property-lifecycle";
import { updateProperty } from "@/server/services/property.service";

const manager: AuthContext = {
  userId: "manager-1",
  companyId: "company-1",
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "manager@example.test",
  fullName: "Sales Manager",
  role: "SALES_MANAGER",
  sessionId: "session-1",
};

describe("property availability lifecycle", () => {
  beforeEach(() => vi.clearAllMocks());

  it("exposes only allowed status choices for the current lifecycle state", () => {
    expect(getPropertyStatusChoices("RESERVED")).toEqual([
      "RESERVED",
      "AVAILABLE",
      "SOLD",
      "INACTIVE",
    ]);
    expect(getPropertyStatusChoices("INACTIVE")).toEqual(["INACTIVE", "AVAILABLE"]);
    expect(isValidPropertyStatusTransition("SOLD", "AVAILABLE")).toBe(true);
    expect(isValidPropertyStatusTransition("INACTIVE", "SOLD")).toBe(false);
  });

  it("updates availability and records previous and next states in the tenant audit log", async () => {
    mocks.tx.property.findFirst.mockResolvedValueOnce({
      id: "property-1",
      companyId: manager.companyId,
      propertyType: "APARTMENT",
      status: "AVAILABLE",
    });
    mocks.tx.property.update.mockResolvedValueOnce({
      id: "property-1",
      propertyType: "APARTMENT",
      status: "RESERVED",
    });

    await updateProperty(manager, "property-1", { status: "RESERVED" });

    expect(mocks.tx.property.findFirst).toHaveBeenCalledWith({
      where: { id: "property-1", companyId: manager.companyId },
    });
    expect(mocks.tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: manager.companyId,
          action: "property.updated",
          resourceId: "property-1",
          metadataJson: expect.objectContaining({
            previousStatus: "AVAILABLE",
            nextStatus: "RESERVED",
            updatedFields: ["status"],
          }),
        }),
      })
    );
  });

  it("rejects invalid lifecycle changes before updating the property", async () => {
    mocks.tx.property.findFirst.mockResolvedValueOnce({
      id: "property-1",
      companyId: manager.companyId,
      status: "INACTIVE",
    });

    await expect(
      updateProperty(manager, "property-1", { status: "SOLD" })
    ).rejects.toMatchObject({ code: "INVALID_PROPERTY_STATUS_TRANSITION", statusCode: 409 });
    expect(mocks.tx.property.update).not.toHaveBeenCalled();
    expect(mocks.tx.auditLog.create).not.toHaveBeenCalled();
  });
});
