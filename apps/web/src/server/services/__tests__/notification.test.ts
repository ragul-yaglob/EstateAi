import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { AuthContext } from "@/server/security/rbac";

const {
  mockNotificationFindMany,
  mockNotificationCount,
  mockNotificationUpdateMany,
  mockNotificationFindFirst,
  mockNotificationFindFirstOrThrow,
  mockNotificationCreate,
  mockNotificationUpsert,
  mockNotificationCreateMany,
  mockUserFindFirst,
  mockUserFindMany,
} = vi.hoisted(() => ({
  mockNotificationFindMany: vi.fn(),
  mockNotificationCount: vi.fn(),
  mockNotificationUpdateMany: vi.fn(),
  mockNotificationFindFirst: vi.fn(),
  mockNotificationFindFirstOrThrow: vi.fn(),
  mockNotificationCreate: vi.fn(),
  mockNotificationUpsert: vi.fn(),
  mockNotificationCreateMany: vi.fn(),
  mockUserFindFirst: vi.fn(),
  mockUserFindMany: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const mockTx = {
    $executeRaw: vi.fn(),
    notification: {
      findMany: mockNotificationFindMany,
      count: mockNotificationCount,
      updateMany: mockNotificationUpdateMany,
      findFirst: mockNotificationFindFirst,
      findFirstOrThrow: mockNotificationFindFirstOrThrow,
      create: mockNotificationCreate,
      upsert: mockNotificationUpsert,
      createMany: mockNotificationCreateMany,
    },
    user: {
      findFirst: mockUserFindFirst,
      findMany: mockUserFindMany,
    },
  };
  const fakeClient = {
    ...mockTx,
    $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
  } as unknown as PrismaClient;

  return {
    ...actual,
    runInTenantTransaction: (
      companyId: string | null,
      isSuperAdmin: boolean,
      fn: (tx: unknown) => Promise<unknown>
    ) => actual.runInTenantTransaction(companyId, isSuperAdmin, fn as never, fakeClient),
  };
});

import {
  createRoleNotifications,
  createUserNotification,
  listNotifications,
  markNotificationRead,
} from "@/server/services/notification.service";

const companyA = "00000000-0000-0000-0000-0000000000aa";
const companyB = "00000000-0000-0000-0000-0000000000bb";
const userId = "00000000-0000-0000-0000-000000000001";

function context(role: AuthContext["role"], companyId: string | null = companyA): AuthContext {
  return {
    userId,
    companyId,
    companyName: "Test Tenant",
    companySlug: "test",
    email: "notifications@test.example",
    fullName: "Notification User",
    role,
    sessionId: "notification-test",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockNotificationFindMany.mockResolvedValue([]);
  mockNotificationCount.mockResolvedValue(0);
  mockNotificationUpdateMany.mockResolvedValue({ count: 1 });
  mockNotificationFindFirst.mockResolvedValue({ id: "notification-1" });
  mockNotificationFindFirstOrThrow.mockResolvedValue({
    id: "notification-1",
    readAt: new Date("2026-12-23T12:00:00.000Z"),
  });
  mockNotificationCreate.mockResolvedValue({ id: "notification-1" });
  mockNotificationUpsert.mockResolvedValue({ id: "notification-1" });
  mockNotificationCreateMany.mockResolvedValue({ count: 1 });
  mockUserFindFirst.mockResolvedValue({ id: userId });
  mockUserFindMany.mockResolvedValue([{ id: userId }]);
});

describe("tenant-scoped in-app notifications", () => {
  it("lists only the authenticated user's due notifications and reports unread count", async () => {
    mockNotificationCount.mockResolvedValueOnce(3).mockResolvedValueOnce(2);

    const result = await listNotifications(context("SALES_REP"), companyA, {
      page: 1,
      pageSize: 10,
      unreadOnly: true,
    });

    expect(result).toMatchObject({ total: 3, unreadCount: 2 });
    expect(mockNotificationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          userId,
          readAt: null,
          availableAt: { lte: expect.any(Date) },
        }),
      })
    );
  });

  it("rejects cross-tenant access for tenant-bound users before querying notifications", async () => {
    await expect(listNotifications(context("SALES_REP"), companyB)).rejects.toMatchObject({
      code: "FORBIDDEN_TENANT_MISMATCH",
    });
    expect(mockNotificationFindMany).not.toHaveBeenCalled();
  });

  it("marks only a due notification belonging to the current user as read", async () => {
    await markNotificationRead(context("COMPANY_OWNER"), companyA, "notification-1");

    expect(mockNotificationUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "notification-1",
          companyId: companyA,
          userId,
          readAt: null,
          availableAt: { lte: expect.any(Date) },
        }),
        data: { readAt: expect.any(Date) },
      })
    );
  });

  it("deduplicates scheduled notification creation and rejects external links", async () => {
    const tx = {
      user: { findFirst: mockUserFindFirst },
      notification: { upsert: mockNotificationUpsert, create: mockNotificationCreate },
    } as unknown as Prisma.TransactionClient;

    await createUserNotification(tx, {
      companyId: companyA,
      userId,
      type: "FOLLOW_UP",
      title: "Follow-up reminder",
      body: "A follow-up is due.",
      href: "/console/crm/follow-ups",
      dedupeKey: "follow-up:123:due",
      availableAt: new Date("2026-12-24T09:00:00.000Z"),
    });

    expect(mockNotificationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          companyId_userId_dedupeKey: {
            companyId: companyA,
            userId,
            dedupeKey: "follow-up:123:due",
          },
        },
        create: expect.objectContaining({
          availableAt: new Date("2026-12-24T09:00:00.000Z"),
        }),
        update: {},
      })
    );

    await expect(
      createUserNotification(tx, {
        companyId: companyA,
        userId,
        type: "SYSTEM",
        title: "Unsafe link",
        body: "Must not navigate externally.",
        href: "https://example.com",
      })
    ).rejects.toMatchObject({ code: "INVALID_NOTIFICATION_HREF" });
  });

  it("creates approval notifications only for active tenant roles and deduplicates per recipient", async () => {
    mockUserFindMany.mockResolvedValue([{ id: userId }, { id: "00000000-0000-0000-0000-000000000002" }]);
    const tx = {
      user: { findMany: mockUserFindMany },
      notification: { createMany: mockNotificationCreateMany },
    } as unknown as Prisma.TransactionClient;

    const count = await createRoleNotifications(tx, {
      companyId: companyA,
      roles: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER"],
      type: "WORKFLOW",
      title: "Workflow approval required",
      body: "A workflow action requires approval.",
      href: "/console/workflows",
      dedupeKey: "workflow-approval:approval-1",
    });

    expect(count).toBe(1);
    expect(mockUserFindMany).toHaveBeenCalledWith({
      where: {
        companyId: companyA,
        status: "ACTIVE",
        role: { in: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER"] },
      },
      select: { id: true },
    });
    expect(mockNotificationCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: expect.arrayContaining([
          expect.objectContaining({
            companyId: companyA,
            userId,
            dedupeKey: `workflow-approval:approval-1:${userId}`,
          }),
        ]),
      })
    );
  });

  it("filters notifications by type when provided", async () => {
    await listNotifications(context("SALES_REP"), companyA, {
      page: 1,
      pageSize: 20,
      type: "WORKFLOW",
    });

    expect(mockNotificationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: companyA,
          userId,
          type: "WORKFLOW",
        }),
      })
    );
  });
});
