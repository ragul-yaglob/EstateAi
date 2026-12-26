import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    appointment: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    appointmentReminder: { findMany: vi.fn(), updateMany: vi.fn() },
    notification: { deleteMany: vi.fn(), updateMany: vi.fn() },
    appointmentStatusHistory: { create: vi.fn() },
    appointmentActivityLog: { create: vi.fn() },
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
vi.mock("@/server/services/audit.service", () => ({ writeAuditLog: vi.fn() }));

import {
  getTenantDayBoundsUtc,
  updateAppointment,
  transitionAppointmentStatus,
} from "@/server/services/appointment.service";
import type { AuthContext } from "@/server/security/rbac";

const manager: AuthContext = {
  userId: "manager-1",
  companyId: "company-1",
  companyName: "Example Realty",
  companySlug: "example-realty",
  email: "manager@example.test",
  fullName: "Sales Manager",
  role: "COMPANY_ADMIN",
  sessionId: "session-1",
};

describe("appointment terminal-state cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.appointment.findFirst.mockResolvedValue({
      id: "appointment-1",
      companyId: "company-1",
      status: "SCHEDULED",
      cancelledAt: null,
      cancelReason: null,
      completedAt: null,
    });
    mocks.tx.appointment.update.mockResolvedValue({
      id: "appointment-1",
      status: "CANCELLED",
    });
  });

  it("cancels pending reminder records and removes unread scheduled notifications", async () => {
    await transitionAppointmentStatus(
      manager,
      "appointment-1",
      "CANCELLED",
      { reason: "Buyer requested cancellation" }
    );

    expect(mocks.tx.appointmentReminder.updateMany).toHaveBeenCalledWith({
      where: {
        companyId: "company-1",
        appointmentId: "appointment-1",
        status: { in: ["PENDING", "SCHEDULED"] },
      },
      data: { status: "CANCELLED" },
    });
    expect(mocks.tx.notification.deleteMany).toHaveBeenCalledWith({
      where: {
        companyId: "company-1",
        dedupeKey: { startsWith: "appointment:appointment-1:reminder:" },
        readAt: null,
      },
    });
  });

  it("uses the tenant's actual local-day bounds across daylight-saving changes", () => {
    const bounds = getTenantDayBoundsUtc(
      "America/New_York",
      new Date("2026-03-08T12:00:00.000Z")
    );

    expect(bounds.startOfDay.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(bounds.endOfDay.toISOString()).toBe("2026-03-09T03:59:59.999Z");
  });

  it("falls back to UTC bounds for an invalid tenant timezone", () => {
    const bounds = getTenantDayBoundsUtc(
      "Invalid/Timezone",
      new Date("2026-12-23T12:00:00.000Z")
    );

    expect(bounds.startOfDay.toISOString()).toBe("2026-12-23T00:00:00.000Z");
    expect(bounds.endOfDay.toISOString()).toBe("2026-12-23T23:59:59.999Z");
  });

  it("shifts pending reminder records and notifications with an appointment reschedule", async () => {
    const oldStart = new Date("2026-12-25T10:00:00.000Z");
    const oldReminder = new Date("2026-12-25T09:30:00.000Z");
    const nextStart = new Date("2026-12-25T11:00:00.000Z");
    mocks.tx.appointment.findFirst.mockResolvedValueOnce({
      id: "appointment-1",
      companyId: "company-1",
      startsAt: oldStart,
      endsAt: new Date("2026-12-25T11:00:00.000Z"),
      timezone: "Asia/Kolkata",
      assignedToUserId: "rep-1",
      rescheduleCount: 0,
    });
    mocks.tx.appointment.update.mockResolvedValueOnce({
      id: "appointment-1",
      title: "Property visit",
      startsAt: nextStart,
      rescheduleCount: 1,
    });
    mocks.tx.appointmentReminder.findMany.mockResolvedValueOnce([
      { id: "reminder-1", remindAt: oldReminder },
    ]);

    await updateAppointment(manager, "appointment-1", {
      startsAt: nextStart.toISOString(),
      endsAt: "2026-12-25T12:00:00.000Z",
      reason: "Buyer requested a later time",
    });

    const nextReminder = new Date("2026-12-25T10:30:00.000Z");
    expect(mocks.tx.appointmentReminder.updateMany).toHaveBeenCalledWith({
      where: {
        id: "reminder-1",
        companyId: "company-1",
        appointmentId: "appointment-1",
        status: { in: ["PENDING", "SCHEDULED"] },
      },
      data: { remindAt: nextReminder, timezone: "Asia/Kolkata" },
    });
    expect(mocks.tx.notification.updateMany).toHaveBeenCalledWith({
      where: {
        companyId: "company-1",
        userId: "rep-1",
        dedupeKey: "appointment:appointment-1:reminder:reminder-1",
      },
      data: {
        body: "Property visit starts at 2026-12-25T11:00:00.000Z.",
        availableAt: nextReminder,
        readAt: null,
      },
    });
  });
});
