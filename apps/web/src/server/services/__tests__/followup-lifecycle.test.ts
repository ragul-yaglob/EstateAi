import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    followUp: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    lead: { update: vi.fn() },
    notification: {
      deleteMany: vi.fn(),
      upsert: vi.fn(),
    },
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

import { updateFollowUp } from "@/server/services/followup.service";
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

const dueAt = new Date("2026-12-24T09:00:00.000Z");
const existingFollowUp = {
  id: "follow-up-1",
  companyId: "company-1",
  leadId: "lead-1",
  customerId: null,
  assignedToUserId: "rep-1",
  title: "Call buyer",
  followUpType: "CALL",
  priority: "MEDIUM",
  dueAt: new Date("2026-12-23T09:00:00.000Z"),
  completedAt: null,
  status: "PENDING",
  notes: null,
  outcome: null,
};

describe("follow-up lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("replaces a scheduled reminder and synchronizes the lead summary when rescheduled", async () => {
    const updated = {
      ...existingFollowUp,
      dueAt,
      lead: { id: "lead-1", fullName: "Test Buyer" },
      assignedToUser: { id: "rep-1", fullName: "Sales Rep" },
    };
    mocks.tx.followUp.findFirst
      .mockResolvedValueOnce(existingFollowUp)
      .mockResolvedValueOnce({ dueAt, title: updated.title });
    mocks.tx.followUp.update.mockResolvedValue(updated);
    mocks.tx.user.findFirst.mockResolvedValue({ id: "rep-1" });
    mocks.tx.notification.upsert.mockResolvedValue({ id: "notification-1" });

    await updateFollowUp(manager, existingFollowUp.id, { dueAt: dueAt.toISOString() });

    expect(mocks.tx.notification.deleteMany).toHaveBeenCalledWith({
      where: { companyId: "company-1", dedupeKey: "follow-up:follow-up-1:due" },
    });
    expect(mocks.tx.notification.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: "rep-1",
          availableAt: dueAt,
          dedupeKey: "follow-up:follow-up-1:due",
        }),
      })
    );
    expect(mocks.tx.lead.update).toHaveBeenCalledWith({
      where: { id: "lead-1" },
      data: { nextFollowUpAt: dueAt, nextAction: "Call buyer" },
    });
  });

  it("removes a scheduled reminder and clears the lead summary when cancelled", async () => {
    const cancelled = {
      ...existingFollowUp,
      status: "CANCELLED",
      lead: { id: "lead-1", fullName: "Test Buyer" },
      assignedToUser: { id: "rep-1", fullName: "Sales Rep" },
    };
    mocks.tx.followUp.findFirst
      .mockResolvedValueOnce(existingFollowUp)
      .mockResolvedValueOnce(null);
    mocks.tx.followUp.update.mockResolvedValue(cancelled);

    await updateFollowUp(manager, existingFollowUp.id, { status: "CANCELLED" });

    expect(mocks.tx.notification.deleteMany).toHaveBeenCalledOnce();
    expect(mocks.tx.notification.upsert).not.toHaveBeenCalled();
    expect(mocks.tx.lead.update).toHaveBeenCalledWith({
      where: { id: "lead-1" },
      data: { nextFollowUpAt: null, nextAction: null },
    });
  });
});
