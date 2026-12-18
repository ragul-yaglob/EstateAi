import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  signInternalServiceRequest,
  verifyInternalServiceSignature,
  verifyPassword,
} from "@/server/security/crypto";
import {
  assertSameTenant,
  AuthContext,
  AuthorizationError,
  hasPermission,
  requirePermission,
} from "@/server/security/rbac";
import { registerSchema } from "@/server/validation/auth";

const ownerCtx: AuthContext = {
  userId: "user-1",
  companyId: "company-a",
  companyName: "Alpha Realty",
  companySlug: "alpha-realty",
  email: "owner@alpha.test",
  fullName: "Alpha Owner",
  role: "COMPANY_OWNER",
  sessionId: "sess-1",
};

const salesRepCtx: AuthContext = {
  ...ownerCtx,
  userId: "user-2",
  role: "SALES_REP",
};

describe("Cryptographic primitives", () => {
  it("hashes and verifies passwords with scrypt in constant time", async () => {
    const hash = await hashPassword("StrongPass#2026");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("StrongPass#2026", hash)).toBe(true);
    expect(await verifyPassword("WrongPassword1", hash)).toBe(false);
  });

  it("rejects short passwords under 10 characters", async () => {
    await expect(hashPassword("short")).rejects.toThrow();
  });

  it("generates unique session tokens and deterministic HMAC hashes", () => {
    const t1 = generateSessionToken();
    const t2 = generateSessionToken();
    expect(t1).not.toBe(t2);
    expect(hashSessionToken(t1)).toBe(hashSessionToken(t1));
    expect(hashSessionToken(t1)).not.toBe(hashSessionToken(t2));
  });

  it("encrypts and decrypts integration secrets with AES-256-GCM", () => {
    const secret = "wa_live_token_987654321";
    const encrypted = encryptSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted)).toBe(secret);
  });

  it("signs and verifies internal Next.js <-> FastAPI HMAC payloads", () => {
    const body = JSON.stringify({ companyId: "company-a" });
    const now = 1_700_000_000;
    const { timestamp, signature } = signInternalServiceRequest("company-a", body, now);

    expect(
      verifyInternalServiceSignature({
        companyId: "company-a",
        body,
        timestamp,
        signature,
        nowSeconds: now + 10,
      })
    ).toBe(true);

    expect(
      verifyInternalServiceSignature({
        companyId: "company-b",
        body,
        timestamp,
        signature,
        nowSeconds: now + 10,
      })
    ).toBe(false);

    expect(
      verifyInternalServiceSignature({
        companyId: "company-a",
        body,
        timestamp,
        signature,
        nowSeconds: now + 120,
      })
    ).toBe(false);
  });
});

describe("RBAC & Multi-Tenant Isolation", () => {
  it("enforces role permissions strictly", () => {
    expect(hasPermission("COMPANY_OWNER", "team:users:manage")).toBe(true);
    expect(hasPermission("COMPANY_ADMIN", "company:billing:manage")).toBe(false);
    expect(hasPermission("SALES_REP", "audit_logs:read")).toBe(false);
    expect(() => requirePermission(salesRepCtx, "team:users:manage")).toThrow(
      AuthorizationError
    );
  });

  it("blocks cross-tenant access attempts", () => {
    expect(assertSameTenant(ownerCtx, "company-a")).toBe("company-a");
    expect(assertSameTenant(ownerCtx, undefined)).toBe("company-a");
    expect(() => assertSameTenant(ownerCtx, "company-b")).toThrow(AuthorizationError);
  });

  it("validates company registration payloads", () => {
    const ok = registerSchema.safeParse({
      companyName: "Apex Realty",
      fullName: "Aarav Mehta",
      email: "AARAV@APEX.IN",
      password: "SecurePassword123",
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.email).toBe("aarav@apex.in");
    }

    const bad = registerSchema.safeParse({
      companyName: "A",
      fullName: "A",
      email: "not-an-email",
      password: "123",
    });
    expect(bad.success).toBe(false);
  });
});
