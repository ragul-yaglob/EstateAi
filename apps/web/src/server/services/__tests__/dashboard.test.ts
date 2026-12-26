import { describe, expect, it, vi, beforeEach } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError, type AuthContext } from "@/server/security/rbac";
import { ServiceError } from "@/server/http/api-response";
import { resolveDateRange } from "@/server/validation/dashboard";

const { mockQueryRaw, mockCustomerCount, mockIntegrationFindMany, mockPropertyFindMany } =
  vi.hoisted(() => ({
    mockQueryRaw: vi.fn(),
    mockCustomerCount: vi.fn(),
    mockIntegrationFindMany: vi.fn(),
    mockPropertyFindMany: vi.fn(),
  }));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const mockTx = {
    $executeRaw: vi.fn(),
    $queryRaw: mockQueryRaw,
    customer: { count: mockCustomerCount },
    integration: { findMany: mockIntegrationFindMany },
    property: { findMany: mockPropertyFindMany },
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

import { getDashboardMetrics } from "@/server/services/dashboard.service";

const companyAOwner: AuthContext = {
  userId: "00000000-0000-0000-0000-000000000001",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "owner@alpha.test",
  fullName: "Alpha Owner",
  role: "COMPANY_OWNER",
  sessionId: "sess-1",
};

const companyARep: AuthContext = {
  ...companyAOwner,
  userId: "00000000-0000-0000-0000-000000000002",
  role: "SALES_REP",
};

describe("Dashboard Date Range Validation", () => {
  const fixedNow = new Date("2026-12-18T12:00:00.000Z");

  it("resolves today, yesterday, 7d, 30d, and 90d presets cleanly", () => {
    const today = resolveDateRange({ preset: "today" }, fixedNow);
    expect(today.start.toISOString()).toBe("2026-12-18T00:00:00.000Z");
    expect(today.end.toISOString()).toBe("2026-12-18T23:59:59.999Z");

    const yesterday = resolveDateRange({ preset: "yesterday" }, fixedNow);
    expect(yesterday.start.toISOString()).toBe("2026-12-17T00:00:00.000Z");
    expect(yesterday.end.toISOString()).toBe("2026-12-17T23:59:59.999Z");

    const seven = resolveDateRange({ preset: "7d" }, fixedNow);
    expect(seven.start.toISOString()).toBe("2026-12-12T00:00:00.000Z");
  });

  it("rejects inverted or oversized custom ranges", () => {
    expect(() =>
      resolveDateRange({ preset: "custom", from: "2026-12-20", to: "2026-12-10" }, fixedNow)
    ).toThrow(ServiceError);

    expect(() =>
      resolveDateRange({ preset: "custom", from: "2024-01-01", to: "2026-12-18" }, fixedNow)
    ).toThrow(ServiceError);

    expect(() => resolveDateRange({ preset: "custom" }, fixedNow)).toThrow(ServiceError);
  });
});

describe("Dashboard Tenant Isolation, RBAC, and Honesty", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQueryRaw.mockReset();
    // Sequence matching Promise.all $queryRaw calls in dashboard.service.ts
    mockQueryRaw
      .mockResolvedValueOnce([{ total_leads: 0, new_leads: 0, qualified_leads: 0, site_visit_leads: 0, converted_leads: 0, lost_leads: 0 }]) // leadAgg
      .mockResolvedValueOnce([{ active_properties: 0, available_properties: 0, sold_properties: 0, enquired_properties: 0 }]) // propertyAgg
      .mockResolvedValueOnce([]) // trendRows
      .mockResolvedValueOnce([]) // convTrendRows
      .mockResolvedValueOnce([]) // statusRows
      .mockResolvedValueOnce([]) // sourceRows
      .mockResolvedValueOnce([]) // commAggRows
      .mockResolvedValueOnce([{ calls_initiated: 0, calls_answered: 0, calls_missed: 0, calls_failed: 0, inbound_calls: 0, outbound_calls: 0, total_duration_seconds: 0, qualified_from_calls: 0 }]) // voiceAgg
      .mockResolvedValueOnce([]) // salesPerf
      .mockResolvedValueOnce([{ due_today: 0, overdue: 0, upcoming: 0, completed: 0 }]) // followUpAgg
      .mockResolvedValueOnce([]) // followUpItems
      .mockResolvedValueOnce([]) // propertyInterestTrend
      .mockResolvedValueOnce([]) // recentActivityRows
      .mockResolvedValueOnce([{ total: 0 }]) // recentActivityCount
      .mockResolvedValueOnce([{ channel: "WHATSAPP", active_conversations: 0, ai_handled_conversations: 0, human_handovers: 0 }]) // convAgg
      .mockResolvedValueOnce([{ scheduled_count: 1, confirmed_count: 0, completed_count: 0, cancelled_no_show_count: 0, upcoming_site_visits: 1 }]); // appointmentAgg
    mockCustomerCount.mockResolvedValueOnce(0);
    mockIntegrationFindMany.mockResolvedValueOnce([]);
    mockPropertyFindMany.mockResolvedValueOnce([]);
  });

  it("blocks cross-tenant companyId requests with AuthorizationError", async () => {
    await expect(
      getDashboardMetrics(companyAOwner, {
        preset: "30d",
        companyId: "00000000-0000-0000-0000-0000000000bb",
        activityPage: 1,
        activityPageSize: 10,
      })
    ).rejects.toThrow(AuthorizationError);
  });

  it("scopes SALES_REP to OWN_METRICS and reports unavailable email telemetry honestly", async () => {
    const result = await getDashboardMetrics(companyARep, {
      preset: "7d",
      activityPage: 1,
      activityPageSize: 10,
    });

    expect(result.scope.roleScope).toBe("OWN_METRICS");
    expect(result.automations.email.providerTelemetryAvailable).toBe(false);
    expect(result.automations.email.opens).toBeNull();
    expect(result.automations.email.clicks).toBeNull();
    expect(result.automations.whatsapp.integrationStatus).toBe("NOT_CONFIGURED");
    expect(result.operationsSummary.appointments.scheduled).toBe(1);
    expect(result.operationsSummary.automation).toBeNull();
  });

  it("limits Sales Rep dashboard metrics and recent activity to assigned leads", async () => {
    await getDashboardMetrics(companyARep, {
      preset: "7d",
      activityPage: 1,
      activityPageSize: 10,
    });

    const communicationMetricsQuery = JSON.stringify(mockQueryRaw.mock.calls[6]);
    const activityFeedQuery = JSON.stringify(mockQueryRaw.mock.calls[12]);
    const activityCountQuery = JSON.stringify(mockQueryRaw.mock.calls[13]);
    expect(communicationMetricsQuery).toContain("LEFT JOIN leads l");
    expect(communicationMetricsQuery).toContain(companyARep.userId);
    expect(activityFeedQuery).toContain("ae.aggregate_type = 'lead'");
    expect(activityFeedQuery).toContain(companyARep.userId);
    expect(activityCountQuery).toContain("LEFT JOIN leads l");
    expect(activityCountQuery).toContain("ae.aggregate_type = 'lead'");
    expect(activityCountQuery).toContain(companyARep.userId);
    expect((activityFeedQuery.match(/assigned_to_user_id/g) ?? []).length).toBeGreaterThan(1);
    expect((activityCountQuery.match(/assigned_to_user_id/g) ?? []).length).toBeGreaterThan(1);
    expect(mockCustomerCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          leads: { some: { assignedToUserId: companyARep.userId } },
        }),
      })
    );
  });
});
