import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/server/security/rbac";

const { createLeadMock } = vi.hoisted(() => ({ createLeadMock: vi.fn() }));
vi.mock("@/server/services/lead.service", () => ({ createLead: createLeadMock }));

import { importLeadsFromCsv, parseLeadCsv } from "@/server/services/lead-import.service";

const owner: AuthContext = {
  userId: "00000000-0000-0000-0000-000000000001",
  companyId: "00000000-0000-0000-0000-0000000000aa",
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "owner@example.test",
  fullName: "Company Owner",
  role: "COMPANY_OWNER",
  sessionId: "session-1",
};

describe("CRM CSV lead import", () => {
  beforeEach(() => vi.clearAllMocks());

  it("parses quoted commas, escaped quotes, CRLF and a UTF-8 BOM", () => {
    expect(parseLeadCsv('\uFEFFfullName,email,notes\r\n"Maya, Rao",maya@example.test,"said ""hello"""\r\n')).toEqual({
      headers: ["fullName", "email", "notes"],
      rows: [["Maya, Rao", "maya@example.test", 'said "hello"']],
    });
  });

  it("rejects malformed and oversized CSV before importing rows", () => {
    expect(() => parseLeadCsv('fullName,email\n"Unclosed,lead@example.test')).toThrow(
      expect.objectContaining({ code: "CSV_INVALID" })
    );
    expect(() => parseLeadCsv(`fullName\n${"x".repeat(512 * 1024)}`)).toThrow(
      expect.objectContaining({ code: "CSV_TOO_LARGE" })
    );
  });

  it("creates valid leads through the shared lifecycle and returns row-level validation errors", async () => {
    createLeadMock.mockResolvedValueOnce({ id: "lead-created" });
    const result = await importLeadsFromCsv(
      owner,
      "fullName,email\n,missing-name@example.test\n\"Maya Rao\",maya@example.test"
    );

    expect(result).toMatchObject({ createdCount: 1, failedCount: 1 });
    expect(result.errors[0]).toMatchObject({ row: 2 });
    expect(createLeadMock).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        companyId: owner.companyId,
        fullName: "Maya Rao",
        email: "maya@example.test",
        source: "CSV_IMPORT",
        status: "NEW",
      }),
      undefined
    );
  });

  it("rejects tenant and assignee columns instead of trusting CSV scope", async () => {
    const rep: AuthContext = { ...owner, role: "SALES_REP", userId: "rep-1" };
    await expect(
      importLeadsFromCsv(rep, "fullName,assignedToUserId\nAvery Chen,another-user")
    ).rejects.toMatchObject({ code: "CSV_UNSUPPORTED_COLUMN" });
    expect(createLeadMock).not.toHaveBeenCalled();
  });
});
