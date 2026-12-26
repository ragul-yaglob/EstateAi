import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AuthContext } from "@/server/security/rbac";

const {
  mockCompanyFindUnique,
  mockCompanyFindMany,
  mockUserCount,
  mockLeadCount,
  mockPropertyCount,
  mockCampaignCount,
  mockAiRunCount,
  mockVoiceConfigFindUnique,
  mockAiConfigFindMany,
} = vi.hoisted(() => ({
  mockCompanyFindUnique: vi.fn(),
  mockCompanyFindMany: vi.fn(),
  mockUserCount: vi.fn(),
  mockLeadCount: vi.fn(),
  mockPropertyCount: vi.fn(),
  mockCampaignCount: vi.fn(),
  mockAiRunCount: vi.fn(),
  mockVoiceConfigFindUnique: vi.fn(),
  mockAiConfigFindMany: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const mockTx = {
    $executeRaw: vi.fn(),
    company: {
      findUnique: mockCompanyFindUnique,
      findMany: mockCompanyFindMany,
    },
    user: { count: mockUserCount },
    lead: { count: mockLeadCount },
    property: { count: mockPropertyCount },
    campaign: { count: mockCampaignCount },
    aiAgentRun: { count: mockAiRunCount },
    voiceAgentConfig: { findUnique: mockVoiceConfigFindUnique },
    aiAgentConfig: { findMany: mockAiConfigFindMany },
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

import { extractConfiguredLimit, getBillingOverview } from "@/server/services/billing.service";

const companyA = "00000000-0000-0000-0000-0000000000aa";
const companyB = "00000000-0000-0000-0000-0000000000bb";

function context(role: AuthContext["role"], companyId: string | null = companyA): AuthContext {
  return {
    userId: "00000000-0000-0000-0000-000000000001",
    companyId,
    companyName: "Test Tenant",
    companySlug: "test",
    email: "billing@test.example",
    fullName: "Billing User",
    role,
    sessionId: "billing-test",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockCompanyFindMany.mockResolvedValue([
    { id: companyA, name: "Alpha", slug: "alpha" },
    { id: companyB, name: "Beta", slug: "beta" },
  ]);
  mockCompanyFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === companyA
      ? {
          id: companyA,
          name: "Alpha",
          planTier: "ENTERPRISE",
          status: "ACTIVE",
          currency: "INR",
          settingsJson: {
            billingLimits: { users: 25, activeLeads: 500 },
          },
        }
      : where.id === companyB
        ? {
            id: companyB,
            name: "Beta",
            planTier: "STARTER",
            status: "ACTIVE",
            currency: "AED",
            settingsJson: {},
          }
        : null
  );
  mockUserCount.mockResolvedValue(4);
  mockLeadCount.mockResolvedValue(12);
  mockPropertyCount.mockResolvedValue(3);
  mockCampaignCount.mockResolvedValue(2);
  mockAiRunCount.mockResolvedValue(40);
  mockVoiceConfigFindUnique.mockResolvedValue({
    dailyCallLimit: 50,
    recordingRetentionDays: 30,
  });
  mockAiConfigFindMany.mockResolvedValue([
    { agentType: "MANAGER_ASSISTANT", enabled: true, dailyRunLimit: 500 },
  ]);
});

describe("Billing overview limits", () => {
  it("uses configured limits from tenant settings", async () => {
    expect(
      extractConfiguredLimit(
        { billingLimits: { users: 25, activeLeads: 500 } },
        ["users", "teamMembers"]
      )
    ).toBe(25);

    const overview = await getBillingOverview(context("SUPER_ADMIN"), companyA);
    expect(overview.tenant.id).toBe(companyA);
    expect(overview.configuredLimits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "users", limit: 25 }),
        expect.objectContaining({ key: "activeLeads", limit: 500 }),
        expect.objectContaining({ key: "properties", limit: null }),
      ])
    );
  });

  it("shows missing application limits as null rather than inventing values", async () => {
    const overview = await getBillingOverview(context("SUPER_ADMIN"), companyB);
    expect(overview.configuredLimits.every((item) => item.limit === null)).toBe(true);
  });

  it("isolates tenant usage and blocks cross-tenant Super Admin requests", async () => {
    const owner = context("COMPANY_OWNER", companyA);
    await expect(getBillingOverview(owner, companyB)).rejects.toMatchObject({
      code: "FORBIDDEN_TENANT_MISMATCH",
      statusCode: 403,
    });

    const alpha = await getBillingOverview(context("SUPER_ADMIN"), companyA);
    expect(alpha.tenant.id).toBe(companyA);
  });

  it("keeps external subscription details explicitly unavailable", async () => {
    const overview = await getBillingOverview(context("SUPER_ADMIN"), companyA);
    expect(overview.externalSubscription).toEqual({
      status: "NOT_CONFIGURED",
      invoiceHistory: "NOT_CONFIGURED",
      renewalDate: "NOT_CONFIGURED",
      billingAmount: "NOT_CONFIGURED",
    });
  });
});
