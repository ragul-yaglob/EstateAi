import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AuthContext } from "@/server/security/rbac";

const {
  mockPropertyFindFirst,
  mockMediaCount,
  mockMediaFindFirst,
  mockMediaCreate,
  mockAuditCreate,
} = vi.hoisted(() => ({
  mockPropertyFindFirst: vi.fn(),
  mockMediaCount: vi.fn(),
  mockMediaFindFirst: vi.fn(),
  mockMediaCreate: vi.fn(),
  mockAuditCreate: vi.fn(),
}));

vi.mock("@/server/db/prisma", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/prisma")>();
  const tx = {
    $executeRaw: vi.fn(),
    property: { findFirst: mockPropertyFindFirst },
    propertyMedia: {
      count: mockMediaCount,
      findFirst: mockMediaFindFirst,
      create: mockMediaCreate,
    },
    auditLog: { create: mockAuditCreate },
  };
  const fakeClient = {
    ...tx,
    $transaction: vi.fn(async (fn: (transaction: typeof tx) => Promise<unknown>) => fn(tx)),
  } as unknown as PrismaClient;
  return {
    ...actual,
    prisma: fakeClient,
    runInTenantTransaction: (
      companyId: string | null,
      isSuperAdmin: boolean,
      fn: (transaction: unknown) => Promise<unknown>
    ) => actual.runInTenantTransaction(companyId, isSuperAdmin, fn as never, fakeClient),
  };
});

import { getPropertyImage, uploadPropertyImage } from "@/server/services/property.service";

const companyA = "00000000-0000-0000-0000-0000000000aa";
const companyB = "00000000-0000-0000-0000-0000000000bb";
const propertyId = "00000000-0000-0000-0000-000000000100";
const userId = "00000000-0000-0000-0000-000000000001";

const managerContext: AuthContext = {
  userId,
  companyId: companyA,
  companyName: "Alpha Realty",
  companySlug: "alpha",
  email: "manager@alpha.test",
  fullName: "Tenant Manager",
  role: "SALES_MANAGER",
  sessionId: "property-media-test",
};

function pngHeader(width: number, height: number) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPropertyFindFirst.mockResolvedValue({ id: propertyId });
  mockMediaCount.mockResolvedValue(0);
  mockMediaFindFirst.mockResolvedValue(null);
  mockMediaCreate.mockResolvedValue({
    id: "00000000-0000-0000-0000-000000000101",
    contentType: "image/png",
    sizeBytes: 24,
    sortOrder: 0,
    createdAt: new Date("2025-01-01T00:00:00Z"),
  });
  mockAuditCreate.mockResolvedValue({});
});

describe("property image storage", () => {
  it("rejects unsupported image signatures and oversized dimensions before database writes", async () => {
    await expect(
      uploadPropertyImage(managerContext, propertyId, new Uint8Array([1, 2, 3]))
    ).rejects.toMatchObject({ code: "PROPERTY_IMAGE_INVALID", statusCode: 400 });

    await expect(
      uploadPropertyImage(managerContext, propertyId, pngHeader(5000, 5000))
    ).rejects.toMatchObject({ code: "PROPERTY_IMAGE_INVALID", statusCode: 400 });

    expect(mockPropertyFindFirst).not.toHaveBeenCalled();
    expect(mockMediaCreate).not.toHaveBeenCalled();
  });

  it("stores image bytes with verified content type and tenant metadata", async () => {
    const bytes = pngHeader(100, 100);
    const result = await uploadPropertyImage(managerContext, propertyId, bytes);

    expect(result).toMatchObject({ contentType: "image/png", sizeBytes: bytes.length });
    expect(mockMediaCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: companyA,
          propertyId,
          uploadedByUserId: userId,
          contentType: "image/png",
          sizeBytes: bytes.length,
          imageBytes: Buffer.from(bytes),
        }),
      })
    );
    expect(mockAuditCreate).toHaveBeenCalled();
  });

  it("rejects cross-tenant image retrieval", async () => {
    await expect(
      getPropertyImage(managerContext, propertyId, "00000000-0000-0000-0000-000000000102", companyB)
    ).rejects.toMatchObject({ code: "FORBIDDEN_TENANT_MISMATCH", statusCode: 403 });

    expect(mockMediaFindFirst).not.toHaveBeenCalled();
  });
});
