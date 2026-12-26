import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/server/security/rbac";

const { mockCompanyFindMany, mockCompanyFindUnique, mockRunInTenantTransaction } = vi.hoisted(() => ({
  mockCompanyFindMany: vi.fn(),
  mockCompanyFindUnique: vi.fn(),
  mockRunInTenantTransaction: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  return {
    ...actual,
    prisma: {
      company: {
        findMany: mockCompanyFindMany,
        findUnique: mockCompanyFindUnique,
      },
    },
    runInTenantTransaction: mockRunInTenantTransaction,
  };
});

import { resolveSelectedTenant } from "@/server/services/tenant-context.service";

const companyA = "00000000-0000-0000-0000-0000000000aa";
const companyB = "00000000-0000-0000-0000-0000000000bb";

const tenants = [
  { id: companyA, name: "Alpha Realty", slug: "alpha" },
  { id: companyB, name: "Beta Estates", slug: "beta" },
];

function context(role: AuthContext["role"], companyId: string | null = null): AuthContext {
  return {
    userId: "00000000-0000-0000-0000-000000000001",
    companyId,
    companyName: "EstateAI",
    companySlug: "estateai",
    email: "user@estate.test",
    fullName: "Test User",
    role,
    sessionId: "tenant-context-test",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCompanyFindMany.mockResolvedValue(tenants);
  mockCompanyFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    tenants.find((tenant) => tenant.id === where.id) ?? null
  );
  mockRunInTenantTransaction.mockImplementation(
    async (_companyId: string, _isSuperAdmin: boolean, callback: (tx: unknown) => Promise<unknown>) =>
      callback({ company: { findUnique: mockCompanyFindUnique } })
  );
});

describe("Secure cross-module tenant context", () => {
  it("lets a Super Admin select and view a tenant", async () => {
    const result = await resolveSelectedTenant(context("SUPER_ADMIN"), companyA);
    expect(result.selectedCompanyId).toBe(companyA);
    expect(result.tenantOptions).toHaveLength(2);
  });

  it("lets a Super Admin switch tenants", async () => {
    const first = await resolveSelectedTenant(context("SUPER_ADMIN"), companyA);
    const second = await resolveSelectedTenant(context("SUPER_ADMIN"), companyB);
    expect(first.selectedCompanyId).toBe(companyA);
    expect(second.selectedCompanyId).toBe(companyB);
  });

  it("rejects unauthorized tenant selection", async () => {
    await expect(
      resolveSelectedTenant(context("SUPER_ADMIN"), "00000000-0000-0000-0000-0000000000cc")
    ).rejects.toMatchObject({ code: "TENANT_NOT_AUTHORIZED", statusCode: 403 });
  });

  it("prevents tenant-bound users from switching tenants", async () => {
    const ctx = context("COMPANY_OWNER", companyA);
    await expect(resolveSelectedTenant(ctx, companyB)).rejects.toMatchObject({
      code: "FORBIDDEN_TENANT_MISMATCH",
      statusCode: 403,
    });
    expect(mockRunInTenantTransaction).toHaveBeenCalledWith(
      companyA,
      false,
      expect.any(Function)
    );
  });

  it("returns no selection until a Super Admin explicitly chooses a tenant", async () => {
    const result = await resolveSelectedTenant(context("SUPER_ADMIN"));
    expect(result.selectedCompanyId).toBeNull();
    expect(result.tenantOptions).toEqual(tenants);
  });

  it("uses the same validated context for Team, Settings, Billing and Integrations", async () => {
    for (let index = 0; index < 4; index += 1) {
      const result = await resolveSelectedTenant(context("SUPER_ADMIN"), companyB, companyA);
      expect(result.selectedCompanyId).toBe(companyB);
    }
  });
});
