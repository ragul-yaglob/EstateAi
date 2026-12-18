import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import { prisma } from "@/server/db/prisma";
import { generateSessionToken, hashSessionToken } from "@/server/security/crypto";
import { AuthContext, AuthorizationError } from "@/server/security/rbac";

export const SESSION_COOKIE_NAME = "estateai_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface SessionClientMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export async function createUserSession(
  params: { userId: string; companyId: string | null },
  meta: SessionClientMeta = {}
): Promise<{ rawToken: string; expiresAt: Date; sessionId: string }> {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const session = await prisma.session.create({
    data: {
      userId: params.userId,
      companyId: params.companyId,
      tokenHash,
      expiresAt,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    },
    select: { id: true, expiresAt: true },
  });

  return { rawToken, expiresAt: session.expiresAt, sessionId: session.id };
}

function isSecureCookieContext(): boolean {
  return getServerEnv().NEXT_PUBLIC_APP_URL.startsWith("https://");
}

export function attachSessionCookie(
  response: NextResponse,
  rawToken: string,
  expiresAt: Date
): void {
  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureCookieContext(),
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureCookieContext(),
    path: "/",
    maxAge: 0,
  });
}

export async function resolveAuthContextFromToken(rawToken: string | undefined): Promise<AuthContext | null> {
  if (!rawToken) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          company: {
            select: { id: true, name: true, slug: true, status: true },
          },
        },
      },
    },
  });

  if (!session || session.revokedAt !== null || session.expiresAt <= new Date()) {
    return null;
  }

  const { user } = session;
  if (user.status !== "ACTIVE") {
    return null;
  }

  if (user.role !== "SUPER_ADMIN") {
    if (!user.company || user.company.status === "SUSPENDED") {
      return null;
    }
  }

  return {
    userId: user.id,
    companyId: user.companyId,
    companyName: user.company?.name ?? null,
    companySlug: user.company?.slug ?? null,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    sessionId: session.id,
  };
}

export async function getAuthContextFromCookies(): Promise<AuthContext | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return resolveAuthContextFromToken(token);
}

export async function requireAuth(request?: NextRequest): Promise<AuthContext> {
  const rawToken = request
    ? request.cookies.get(SESSION_COOKIE_NAME)?.value
    : (await cookies()).get(SESSION_COOKIE_NAME)?.value;

  const ctx = await resolveAuthContextFromToken(rawToken);
  if (!ctx) {
    throw new AuthorizationError("Authentication required.", "UNAUTHORIZED", 401);
  }
  return ctx;
}

export async function revokeSessionByToken(rawToken: string | undefined): Promise<boolean> {
  if (!rawToken) return false;
  const tokenHash = hashSessionToken(rawToken);
  const result = await prisma.session.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count > 0;
}
