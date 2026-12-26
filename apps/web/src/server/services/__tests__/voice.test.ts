import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError, type AuthContext } from "@/server/security/rbac";

const {
  mockPlatformControlFindUnique,
  mockPlatformControlUpsert,
  mockGlobalDndFindFirst,
  mockGlobalDndCreate,
  mockLeadFindFirst,
  mockCompanyFindUnique,
  mockAgentConfigFindUnique,
  mockIntegFindUnique,
  mockIntegUpsert,
  mockVoiceOptOutFindFirst,
  mockVoiceCallFindFirst,
  mockVoiceCallFindMany,
  mockVoiceCallCount,
  mockVoiceCallUpdate,
  mockFollowUpCreate,
  mockLeadActivityCreate,
  mockAuditCreate,
} = vi.hoisted(() => ({
  mockPlatformControlFindUnique: vi.fn(),
  mockPlatformControlUpsert: vi.fn(),
  mockGlobalDndFindFirst: vi.fn(),
  mockGlobalDndCreate: vi.fn(),
  mockLeadFindFirst: vi.fn(),
  mockCompanyFindUnique: vi.fn(),
  mockAgentConfigFindUnique: vi.fn(),
  mockIntegFindUnique: vi.fn(),
  mockIntegUpsert: vi.fn(),
  mockVoiceOptOutFindFirst: vi.fn(),
  mockVoiceCallFindFirst: vi.fn(),
  mockVoiceCallFindMany: vi.fn(),
  mockVoiceCallCount: vi.fn(),
  mockVoiceCallUpdate: vi.fn(),
  mockFollowUpCreate: vi.fn(),
  mockLeadActivityCreate: vi.fn(),
  mockAuditCreate: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const mockTx = {
    $executeRaw: vi.fn(),
    platformVoiceControl: {
      findUnique: mockPlatformControlFindUnique,
      upsert: mockPlatformControlUpsert,
    },
    globalVoiceDnd: {
      findFirst: mockGlobalDndFindFirst,
      create: mockGlobalDndCreate,
    },
    lead: {
      findFirst: mockLeadFindFirst,
    },
    company: {
      findUnique: mockCompanyFindUnique,
    },
    voiceAgentConfig: {
      findUnique: mockAgentConfigFindUnique,
    },
    integration: {
      findUnique: mockIntegFindUnique,
      upsert: mockIntegUpsert,
    },
    voiceOptOut: {
      findFirst: mockVoiceOptOutFindFirst,
    },
    voiceCallLog: {
      findFirst: mockVoiceCallFindFirst,
      findMany: mockVoiceCallFindMany,
      count: mockVoiceCallCount,
      update: mockVoiceCallUpdate,
    },
    followUp: {
      create: mockFollowUpCreate,
    },
    leadActivity: {
      create: mockLeadActivityCreate,
    },
    automationEvent: {
      create: vi.fn(),
    },
    auditLog: {
      create: mockAuditCreate,
    },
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

import {
  addGlobalVoiceDnd,
  getStartOfTenantDayUtc,
  getVoiceCallRecording,
  getVoiceProviderConfig,
  isWithinTenantSchedule,
  listVoiceCalls,
  requestVoiceHandover,
  saveVoiceProviderConfig,
  startOutboundVoiceCall,
  updatePlatformVoiceControl,
} from "@/server/services/voice.service";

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
  email: "rep@alpha.test",
  fullName: "Alpha Rep",
  role: "SALES_REP",
};

const superAdminCtx: AuthContext = {
  ...companyAOwner,
  userId: "00000000-0000-0000-0000-000000000099",
  email: "super@estateai.test",
  fullName: "Platform Super Admin",
  role: "SUPER_ADMIN",
};

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.VOICE_GLOBAL_EMERGENCY_DISABLE;
  mockPlatformControlFindUnique.mockResolvedValue({
    id: "default",
    outboundCallingDisabled: false,
    allVoiceCallingDisabled: false,
    reason: null,
    updatedAt: new Date(),
  });
  mockCompanyFindUnique.mockResolvedValue({
    id: companyAOwner.companyId,
    name: "Alpha Realty",
    timezone: "Asia/Kolkata",
  });
  mockIntegFindUnique.mockResolvedValue(null);
  mockAgentConfigFindUnique.mockResolvedValue({
    companyId: companyAOwner.companyId,
    language: "BILINGUAL",
    dailyCallLimit: 50,
    outboundCooldownMinutes: 180,
    workingHoursJson: { enabled: false, startHour: 0, endHour: 24, weekdays: [0, 1, 2, 3, 4, 5, 6] },
    callingScheduleJson: { enabled: false, startHour: 0, endHour: 24, weekdays: [0, 1, 2, 3, 4, 5, 6] },
    recordingEnabled: false,
    recordingRetentionDays: 30,
  });
  mockVoiceOptOutFindFirst.mockResolvedValue(null);
  mockGlobalDndFindFirst.mockResolvedValue(null);
  mockVoiceCallFindFirst.mockResolvedValue(null);
  mockVoiceCallCount.mockResolvedValue(0);
  mockAuditCreate.mockResolvedValue({});
});

describe("Stage 6 Voice Schema & Compliance Safety Controls", () => {
  it("enforces Lead.voiceOptIn default false in Prisma schema and rejects unconsented outbound calls", async () => {
    const schemaPath = path.resolve(process.cwd(), "prisma/schema.prisma");
    const schemaText = fs.readFileSync(schemaPath, "utf8");
    expect(schemaText).toMatch(/voiceOptIn\s+Boolean\s+@default\(false\)/);

    mockLeadFindFirst.mockResolvedValue({
      id: "00000000-0000-0000-0000-000000000101",
      companyId: companyAOwner.companyId,
      fullName: "Unconsented Lead",
      phone: "+919876543210",
      voiceOptIn: false,
      voiceConsentEvidence: null,
      customer: null,
    });

    await expect(
      startOutboundVoiceCall(companyAOwner, {
        leadId: "00000000-0000-0000-0000-000000000101",
        recordingConsentGranted: false,
      })
    ).rejects.toMatchObject({
      code: "VOICE_CONSENT_REQUIRED",
      statusCode: 403,
    });
  });

  it("validates tenant timezone working hours and start-of-day calculation across timezones", () => {
    // 2026-06-15T10:30:00Z is Monday 16:00 IST (within 9..19) and Monday 06:30 EDT (outside 9..19)
    const sampleUtc = new Date("2026-06-15T10:30:00.000Z");
    const schedule = { enabled: true, startHour: 9, endHour: 19, weekdays: [1, 2, 3, 4, 5, 6] };

    expect(isWithinTenantSchedule("Asia/Kolkata", schedule, sampleUtc)).toBe(true);
    expect(isWithinTenantSchedule("America/New_York", schedule, sampleUtc)).toBe(false);

    const kolkataDayStart = getStartOfTenantDayUtc("Asia/Kolkata", sampleUtc);
    expect(kolkataDayStart.toISOString()).toBe("2026-06-14T18:30:00.000Z");
  });

  it("enforces SUPER_ADMIN-only emergency disable switch and blocks outbound calls when active", async () => {
    await expect(
      updatePlatformVoiceControl(companyAOwner, {
        outboundCallingDisabled: true,
        allVoiceCallingDisabled: false,
        reason: "Unauthorized toggle",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      addGlobalVoiceDnd(companyAOwner, {
        phone: "+919876543210",
        reason: "Unauthorized DND add",
        source: "platform_admin",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);

    mockPlatformControlFindUnique.mockResolvedValueOnce({
      id: "default",
      outboundCallingDisabled: true,
      allVoiceCallingDisabled: false,
      reason: "Scheduled telecom maintenance",
      updatedAt: new Date(),
    });

    await expect(
      startOutboundVoiceCall(companyAOwner, {
        leadId: "00000000-0000-0000-0000-000000000101",
        recordingConsentGranted: false,
      })
    ).rejects.toMatchObject({
      code: "VOICE_EMERGENCY_DISABLED",
      statusCode: 503,
    });

    mockPlatformControlUpsert.mockResolvedValueOnce({
      id: "default",
      outboundCallingDisabled: true,
      allVoiceCallingDisabled: true,
      reason: "Platform freeze",
      updatedAt: new Date(),
    });
    const updated = await updatePlatformVoiceControl(superAdminCtx, {
      outboundCallingDisabled: true,
      allVoiceCallingDisabled: true,
      reason: "Platform freeze",
    });
    expect(updated.outboundCallingDisabled).toBe(true);
    expect(updated.allVoiceCallingDisabled).toBe(true);
  });

  it("blocks outbound calls matching Tenant DND, Global DND, duplicate cooldown, or daily limit", async () => {
    mockLeadFindFirst.mockResolvedValue({
      id: "00000000-0000-0000-0000-000000000102",
      companyId: companyAOwner.companyId,
      fullName: "Consented Lead",
      phone: "+919876543211",
      voiceOptIn: true,
      voiceConsentEvidence: "Web enquiry checkbox consent #881",
      customer: null,
    });

    // Tenant DND
    mockVoiceOptOutFindFirst.mockResolvedValueOnce({ id: "dnd-1", reason: "Requested stop" });
    await expect(
      startOutboundVoiceCall(companyAOwner, {
        leadId: "00000000-0000-0000-0000-000000000102",
        recordingConsentGranted: false,
      })
    ).rejects.toMatchObject({ code: "VOICE_DND_BLOCKED", statusCode: 403 });

    // Global DND
    mockGlobalDndFindFirst.mockResolvedValueOnce({ id: "gdnd-1", reason: "TRAI NCPR Registry" });
    await expect(
      startOutboundVoiceCall(companyAOwner, {
        leadId: "00000000-0000-0000-0000-000000000102",
        recordingConsentGranted: false,
      })
    ).rejects.toMatchObject({ code: "VOICE_DND_BLOCKED", statusCode: 403 });

    // Duplicate cooldown
    mockVoiceCallFindFirst.mockResolvedValueOnce({ id: "call-recent", status: "ANSWERED" });
    await expect(
      startOutboundVoiceCall(companyAOwner, {
        leadId: "00000000-0000-0000-0000-000000000102",
        recordingConsentGranted: false,
      })
    ).rejects.toMatchObject({ code: "DUPLICATE_CALL_BLOCKED", statusCode: 409 });

    // Daily calling limit reached
    mockVoiceCallCount.mockResolvedValueOnce(50);
    await expect(
      startOutboundVoiceCall(companyAOwner, {
        leadId: "00000000-0000-0000-0000-000000000102",
        recordingConsentGranted: false,
      })
    ).rejects.toMatchObject({ code: "VOICE_DAILY_LIMIT_REACHED", statusCode: 429 });
  });

  it("keeps Thunaivi and Asterisk providers disabled in Stage 6", async () => {
    await expect(
      saveVoiceProviderConfig(companyAOwner, {
        provider: "Thunaivi SIP",
        mode: "THUNAIVI",
        markConnected: true,
      })
    ).rejects.toMatchObject({
      code: "PROVIDER_DISABLED_UNVERIFIED",
      statusCode: 400,
    });

    await expect(
      saveVoiceProviderConfig(companyAOwner, {
        provider: "Asterisk ARI",
        mode: "ASTERISK_ARI",
        markConnected: true,
      })
    ).rejects.toMatchObject({
      code: "PROVIDER_DISABLED_UNVERIFIED",
      statusCode: 400,
    });
  });

  it("enforces recording consent, retention expiry, and private non-public media descriptors", async () => {
    mockVoiceCallFindFirst.mockResolvedValueOnce({
      id: "00000000-0000-0000-0000-000000000201",
      companyId: companyAOwner.companyId,
      consentRecorded: false,
      recordingStorageKey: null,
      recordingRetentionUntil: null,
    });
    await expect(
      getVoiceCallRecording(companyAOwner, "00000000-0000-0000-0000-000000000201")
    ).rejects.toMatchObject({ code: "RECORDING_NOT_AVAILABLE", statusCode: 404 });

    mockVoiceCallFindFirst.mockResolvedValueOnce({
      id: "00000000-0000-0000-0000-000000000202",
      companyId: companyAOwner.companyId,
      consentRecorded: true,
      recordingStorageKey: "vault/secret-key.wav",
      recordingRetentionUntil: new Date(Date.now() - 60_000),
    });
    await expect(
      getVoiceCallRecording(companyAOwner, "00000000-0000-0000-0000-000000000202")
    ).rejects.toMatchObject({ code: "RECORDING_EXPIRED", statusCode: 410 });
    expect(mockVoiceCallUpdate).toHaveBeenCalledWith({
      where: { id: "00000000-0000-0000-0000-000000000202" },
      data: { recordingStorageKey: null },
    });

    mockVoiceCallFindFirst.mockResolvedValueOnce({
      id: "00000000-0000-0000-0000-000000000203",
      companyId: companyAOwner.companyId,
      consentRecorded: true,
      recordingConsentEvidence: "Verbal + CRM flag",
      recordingStorageKey: "internal-only-key",
      recordingRetentionUntil: new Date(Date.now() + 86_400_000),
      providerMode: "SIMULATED",
    });
    const rec = await getVoiceCallRecording(companyAOwner, "00000000-0000-0000-0000-000000000203");
    expect(rec.privateMediaDescriptor).toBe("internal-vault:00000000-0000-0000-0000-000000000203");
    expect(JSON.stringify(rec)).not.toContain("internal-only-key");
  });

  it("scopes SALES_REP voice call queries and creates callback FollowUp on simulated handover", async () => {
    mockVoiceCallFindMany.mockResolvedValueOnce([]);
    mockVoiceCallCount.mockResolvedValueOnce(0);

    await listVoiceCalls(companyARep, { page: 1, pageSize: 20 });
    const whereArg = mockVoiceCallFindMany.mock.calls[0][0].where;
    expect(whereArg).toMatchObject({
      AND: expect.arrayContaining([
        { companyId: companyARep.companyId },
        {
          OR: [
            { assignedToUserId: companyARep.userId },
            { lead: { assignedToUserId: companyARep.userId } },
          ],
        },
      ]),
    });

    mockVoiceCallFindFirst.mockResolvedValueOnce({
      id: "00000000-0000-0000-0000-000000000301",
      companyId: companyARep.companyId,
      leadId: "00000000-0000-0000-0000-000000000109",
      assignedToUserId: companyARep.userId,
      providerCallId: "sim_voice_123",
      status: "IN_PROGRESS",
      endedAt: null,
    });
    mockVoiceCallUpdate.mockResolvedValueOnce({
      id: "00000000-0000-0000-0000-000000000301",
      handoverStatus: "CALLBACK_SCHEDULED",
    });

    const handover = await requestVoiceHandover(
      companyARep,
      "00000000-0000-0000-0000-000000000301",
      { reason: "Customer requested pricing negotiation", preferLiveTransfer: true }
    );
    expect(handover.transfer.transferred).toBe(false);
    expect(mockFollowUpCreate).toHaveBeenCalledTimes(1);
    expect(mockLeadActivityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ activityType: "CALLBACK_REQUESTED" }),
      })
    );
  });

  it("denies SALES_REP access to voice integration configuration reads", async () => {
    await expect(getVoiceProviderConfig(companyARep)).rejects.toBeInstanceOf(
      AuthorizationError
    );
  });
});
