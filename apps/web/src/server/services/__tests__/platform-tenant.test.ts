import { describe, expect, it, vi } from "vitest";
import { AuthorizationError } from "@/server/security/rbac";
import { ServiceError } from "@/server/http/api-response";
import {
  createPlatformTenant,
  createPlatformTenantSchema,
  listPlatformTenants,
  updatePlatformTenant,
  updatePlatformTenantSchema,
} from "@/server/services/platform-tenant.service";

const {
  mockCompanyFindMany,
  mockCompanyCount,
  mockCompanyGroupBy,
  mockCompanyFindUnique,
  mockCompanyCreate,
  mockCompanyUpdate,
  mockSessionDeleteMany,
  mockWriteAuditLog,
} = vi.hoisted(() => ({
  mockCompanyFindMany: vi.fn().mockResolvedValue([]),
  mockCompanyCount: vi.fn().mockResolvedValue(0),
  mockCompanyGroupBy: vi.fn().mockResolvedValue([]),
  mockCompanyFindUnique: vi.fn(),
  mockCompanyCreate: vi.fn(),
  mockCompanyUpdate: vi.fn(),
  mockSessionDeleteMany: vi.fn().mockResolvedValue({ count: 3 }),
  mockWriteAuditLog: vi.fn(),
}));

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    company: {
      findMany: mockCompanyFindMany,
      count: mockCompanyCount,
      groupBy: mockCompanyGroupBy,
      findUnique: mockCompanyFindUnique,
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        company: { create: mockCompanyCreate },
      })
    ),
  },
  runInTenantTransaction: vi.fn(
    async (_companyId: string | null, _isSuperAdmin: boolean, fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        company: {
          findUnique: mockCompanyFindUnique,
          update: mockCompanyUpdate,
        },
        session: {
          deleteMany: mockSessionDeleteMany,
        },
      })
  ),
}));

vi.mock("@/server/services/audit.service", () => ({
  writeAuditLog: mockWriteAuditLog,
}));

const superAdminCtx = {
  userId: "sa-1",
  companyId: null,
  companyName: null,
  companySlug: null,
  email: "sa@estateai.test",
  fullName: "Super Admin",
  role: "SUPER_ADMIN" as const,
  sessionId: "sess-sa",
};

const ownerCtx = {
  userId: "owner-1",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha",
  companySlug: "alpha",
  email: "owner@alpha.test",
  fullName: "Alpha Owner",
  role: "COMPANY_OWNER" as const,
  sessionId: "sess-owner",
};

describe("Tenant & Platform Administration", () => {
  it("denies non-SUPER_ADMIN roles from listing, creating, or updating platform tenants", async () => {
    await expect(listPlatformTenants(ownerCtx)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      createPlatformTenant(ownerCtx, {
        name: "Unauthorized Co",
        status: "ACTIVE",
        planTier: "STARTER",
        timezone: "Asia/Kolkata",
        currency: "INR",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      updatePlatformTenant(ownerCtx, "00000000-0000-0000-0000-0000000000aa", {
        status: "SUSPENDED",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("validates IANA timezones, slug format, and non-empty PATCH payloads", () => {
    expect(() =>
      createPlatformTenantSchema.parse({
        name: "Bad TZ Co",
        timezone: "Not/A_Timezone",
      })
    ).toThrow();
    expect(() =>
      createPlatformTenantSchema.parse({
        name: "Bad Slug Co",
        slug: "Invalid Slug!",
      })
    ).toThrow();
    expect(() => updatePlatformTenantSchema.parse({})).toThrow();
  });

  it("rejects duplicate tenant slugs and writes audit log on creation", async () => {
    mockCompanyFindUnique.mockResolvedValueOnce({ id: "existing-id" });
    await expect(
      createPlatformTenant(superAdminCtx, {
        name: "Existing Co",
        slug: "existing-co",
        status: "ACTIVE",
        planTier: "STARTER",
        timezone: "Asia/Kolkata",
        currency: "INR",
      })
    ).rejects.toBeInstanceOf(ServiceError);

    mockCompanyFindUnique.mockResolvedValueOnce(null);
    mockCompanyCreate.mockResolvedValueOnce({
      id: "00000000-0000-0000-0000-0000000000bb",
      name: "Horizon Realty",
      slug: "horizon-realty",
      status: "ACTIVE",
      planTier: "GROWTH",
      timezone: "Asia/Kolkata",
      currency: "INR",
      createdAt: new Date(),
      updatedAt: new Date(),
      _count: { users: 0, leads: 0, properties: 0 },
    });

    const created = await createPlatformTenant(
      superAdminCtx,
      {
        name: "Horizon Realty",
        status: "ACTIVE",
        planTier: "GROWTH",
        timezone: "Asia/Kolkata",
        currency: "INR",
      },
      "127.0.0.1"
    );
    expect(created.slug).toBe("horizon-realty");
    expect(mockWriteAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "platform.tenant_created",
        resourceType: "company",
        resourceId: "00000000-0000-0000-0000-0000000000bb",
      }),
      expect.anything()
    );
  });

  it("revokes active tenant sessions and records audit log when suspending a tenant", async () => {
    const targetId = "00000000-0000-0000-0000-0000000000cc";
    mockCompanyFindUnique.mockResolvedValueOnce({
      id: targetId,
      name: "Suspended Co",
      slug: "suspended-co",
      status: "ACTIVE",
      planTier: "STARTER",
      timezone: "Asia/Kolkata",
      currency: "INR",
    });
    mockCompanyUpdate.mockResolvedValueOnce({
      id: targetId,
      name: "Suspended Co",
      slug: "suspended-co",
      status: "SUSPENDED",
      planTier: "STARTER",
      timezone: "Asia/Kolkata",
      currency: "INR",
      createdAt: new Date(),
      updatedAt: new Date(),
      _count: { users: 2, leads: 5, properties: 1 },
    });

    const updated = await updatePlatformTenant(
      superAdminCtx,
      targetId,
      { status: "SUSPENDED", reason: "Compliance review" },
      "127.0.0.1"
    );

    expect(updated.status).toBe("SUSPENDED");
    expect(mockSessionDeleteMany).toHaveBeenCalledWith({
      where: { user: { companyId: targetId } },
    });
    expect(mockWriteAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "platform.tenant_suspended",
        resourceId: targetId,
        metadata: expect.objectContaining({
          previousStatus: "ACTIVE",
          nextStatus: "SUSPENDED",
          revokedSessions: 3,
          reason: "Compliance review",
        }),
      }),
      expect.anything()
    );
  });
});
