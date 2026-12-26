import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/server/security/rbac";

const mocks = vi.hoisted(() => {
  const tx = {
    appointment: { findFirst: vi.fn(), create: vi.fn() },
    lead: { findFirst: vi.fn() },
    customer: { findFirst: vi.fn() },
    property: { findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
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
vi.mock("@/server/services/notification.service", () => ({ createUserNotification: vi.fn() }));

import { createAppointment } from "@/server/services/appointment.service";
import type { CreateAppointmentInput } from "@/server/validation/stage10";

const companyId = "00000000-0000-0000-0000-0000000000aa";
const repId = "00000000-0000-0000-0000-000000000002";
const otherRepId = "00000000-0000-0000-0000-000000000003";
const rep: AuthContext = {
  userId: repId,
  companyId,
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "rep@example.test",
  fullName: "Sales Rep",
  role: "SALES_REP",
  sessionId: "session-1",
};

function appointmentInput(overrides: Partial<CreateAppointmentInput> = {}): CreateAppointmentInput {
  return {
    title: "Property visit",
    appointmentType: "PROPERTY_SITE_VISIT",
    startsAt: "2026-12-25T10:00:00.000Z",
    endsAt: "2026-12-25T11:00:00.000Z",
    timezone: "Asia/Kolkata",
    ...overrides,
  };
}

describe("appointment linked-record authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires a Sales Rep customer to have a lead assigned to that Rep", async () => {
    mocks.tx.customer.findFirst.mockResolvedValueOnce(null);

    await expect(
      createAppointment(rep, appointmentInput({ customerId: "customer-other" }))
    ).rejects.toMatchObject({ code: "CUSTOMER_NOT_FOUND", statusCode: 404 });

    expect(mocks.tx.customer.findFirst).toHaveBeenCalledWith({
      where: {
        id: "customer-other",
        companyId,
        leads: { some: { assignedToUserId: repId } },
      },
      select: { id: true },
    });
    expect(mocks.tx.appointment.create).not.toHaveBeenCalled();
  });

  it("rejects a participant lead outside the Sales Rep's record scope", async () => {
    mocks.tx.lead.findFirst.mockResolvedValueOnce(null);

    await expect(
      createAppointment(
        rep,
        appointmentInput({
          participants: [
            { participantRole: "GUEST", leadId: "lead-other", displayName: "Other Lead" },
          ],
        })
      )
    ).rejects.toMatchObject({ code: "APPOINTMENT_PARTICIPANT_NOT_FOUND", statusCode: 404 });

    expect(mocks.tx.lead.findFirst).toHaveBeenCalledWith({
      where: { id: "lead-other", companyId, assignedToUserId: repId },
      select: { id: true },
    });
    expect(mocks.tx.appointment.create).not.toHaveBeenCalled();
  });

  it("rejects inactive or cross-tenant user participants before creation", async () => {
    mocks.tx.user.findFirst.mockResolvedValueOnce(null);

    await expect(
      createAppointment(
        rep,
        appointmentInput({
          participants: [
            { participantRole: "GUEST", userId: otherRepId, displayName: "Other Rep" },
          ],
        })
      )
    ).rejects.toMatchObject({ code: "APPOINTMENT_PARTICIPANT_NOT_FOUND", statusCode: 404 });

    expect(mocks.tx.user.findFirst).toHaveBeenCalledWith({
      where: { id: otherRepId, companyId, status: "ACTIVE" },
      select: { id: true },
    });
    expect(mocks.tx.appointment.create).not.toHaveBeenCalled();
  });
});
