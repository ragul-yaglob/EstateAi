import { UserRole } from "@prisma/client";

export type AppRole = UserRole;

export type Permission =
  | "platform:tenants:manage"
  | "company:settings:write"
  | "company:billing:manage"
  | "team:users:manage"
  | "team:users:read"
  | "leads:read:all"
  | "leads:write"
  | "properties:read"
  | "properties:write"
  | "workflows:manage"
  | "ai_agents:manage"
  | "ai_agents:insights"
  | "ai_agents:assist"
  | "integrations:manage"
  | "campaigns:manage"
  | "audit_logs:read"
  | "reports:read"
  | "notifications:read";

export interface AuthContext {
  userId: string;
  companyId: string | null;
  companyName: string | null;
  companySlug: string | null;
  email: string;
  fullName: string;
  role: AppRole;
  sessionId: string;
}

const ROLE_PERMISSIONS: Record<AppRole, readonly Permission[]> = {
  SUPER_ADMIN: [
    "platform:tenants:manage",
    "company:settings:write",
    "company:billing:manage",
    "team:users:manage",
    "team:users:read",
    "leads:read:all",
    "leads:write",
    "properties:read",
    "properties:write",
    "workflows:manage",
    "ai_agents:manage",
    "ai_agents:insights",
    "ai_agents:assist",
    "integrations:manage",
    "campaigns:manage",
    "audit_logs:read",
    "reports:read",
    "notifications:read",
  ],
  COMPANY_OWNER: [
    "company:settings:write",
    "company:billing:manage",
    "team:users:manage",
    "team:users:read",
    "leads:read:all",
    "leads:write",
    "properties:read",
    "properties:write",
    "workflows:manage",
    "ai_agents:manage",
    "ai_agents:insights",
    "ai_agents:assist",
    "integrations:manage",
    "campaigns:manage",
    "audit_logs:read",
    "reports:read",
    "notifications:read",
  ],
  COMPANY_ADMIN: [
    "company:settings:write",
    "team:users:manage",
    "team:users:read",
    "leads:read:all",
    "leads:write",
    "properties:read",
    "properties:write",
    "workflows:manage",
    "ai_agents:manage",
    "ai_agents:insights",
    "ai_agents:assist",
    "integrations:manage",
    "campaigns:manage",
    "audit_logs:read",
    "reports:read",
    "notifications:read",
  ],
  SALES_MANAGER: [
    "team:users:read",
    "leads:read:all",
    "leads:write",
    "properties:read",
    "properties:write",
    "workflows:manage",
    "ai_agents:insights",
    "ai_agents:assist",
    "campaigns:manage",
    "reports:read",
    "notifications:read",
  ],
  SALES_REP: [
    "properties:read",
    "leads:write",
    "ai_agents:assist",
    "reports:read",
    "notifications:read",
  ],
};

export class AuthorizationError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, code = "FORBIDDEN", statusCode = 403) {
    super(message);
    this.name = "AuthorizationError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function hasPermission(role: AppRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function getPermissionsForRole(role: AppRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function requirePermission(ctx: AuthContext, permission: Permission): void {
  if (!hasPermission(ctx.role, permission)) {
    throw new AuthorizationError(
      `Role ${ctx.role} lacks required permission: ${permission}`,
      "FORBIDDEN_INSUFFICIENT_PERMISSION",
      403
    );
  }
}

export function requireRole(ctx: AuthContext, allowedRoles: readonly AppRole[]): void {
  if (!allowedRoles.includes(ctx.role)) {
    throw new AuthorizationError(
      `Role ${ctx.role} is not permitted for this operation.`,
      "FORBIDDEN_INSUFFICIENT_ROLE",
      403
    );
  }
}

/**
 * Enforces strict server-side multi-tenant isolation.
 * Non-super-admins may only access resources owned by their authenticated companyId.
 */
export function assertSameTenant(
  ctx: AuthContext,
  targetCompanyId: string | null | undefined
): string {
  if (ctx.role === "SUPER_ADMIN") {
    if (!targetCompanyId) {
      throw new AuthorizationError("Target company context is required.", "TENANT_CONTEXT_MISSING", 400);
    }
    return targetCompanyId;
  }

  if (!ctx.companyId) {
    throw new AuthorizationError("Authenticated user has no bound company.", "TENANT_CONTEXT_MISSING", 403);
  }

  if (targetCompanyId && targetCompanyId !== ctx.companyId) {
    throw new AuthorizationError(
      "Cross-tenant resource access is strictly prohibited.",
      "FORBIDDEN_TENANT_MISMATCH",
      403
    );
  }

  return ctx.companyId;
}
