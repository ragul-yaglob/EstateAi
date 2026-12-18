import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthorizationError } from "@/server/security/rbac";

export interface RequestMeta {
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export function getRequestMeta(request: NextRequest): RequestMeta {
  const requestId = request.headers.get("x-request-id") ?? `req_${crypto.randomUUID()}`;
  const forwarded = request.headers.get("x-forwarded-for");
  const ipAddress = forwarded ? forwarded.split(",")[0].trim() : null;
  const userAgent = request.headers.get("user-agent")?.slice(0, 500) ?? null;
  return { requestId, ipAddress, userAgent };
}

export function apiSuccess<T>(
  data: T,
  options: { status?: number; requestId?: string; meta?: Record<string, unknown> } = {}
): NextResponse {
  const { status = 200, requestId, meta = {} } = options;
  return NextResponse.json(
    {
      ok: true,
      data,
      meta: {
        ...(requestId ? { requestId } : {}),
        ...meta,
      },
    },
    { status }
  );
}

export function apiError(
  params: {
    code: string;
    message: string;
    status?: number;
    details?: unknown;
    requestId?: string;
  }
): NextResponse {
  const { code, message, status = 400, details, requestId } = params;
  return NextResponse.json(
    {
      ok: false,
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
      meta: requestId ? { requestId } : {},
    },
    { status }
  );
}

export interface ApiErrorAuditContext {
  companyId?: string | null;
  actorUserId?: string | null;
  ipAddress?: string | null;
  path?: string;
}

export async function handleApiError(
  error: unknown,
  requestId?: string,
  auditContext?: ApiErrorAuditContext
): Promise<NextResponse> {
  if (error instanceof AuthorizationError) {
    if (error.statusCode === 403 && auditContext?.actorUserId) {
      try {
        const { writeAuditLog } = await import("@/server/services/audit.service");
        await writeAuditLog({
          companyId: auditContext.companyId ?? null,
          actorUserId: auditContext.actorUserId,
          action: "security.access_denied",
          resourceType: "endpoint",
          resourceId: auditContext.path ?? null,
          metadata: { code: error.code, message: error.message },
          ipAddress: auditContext.ipAddress ?? null,
        });
      } catch {
        // Never mask the primary 403 response if audit persistence fails
      }
    }
    return apiError({
      code: error.code,
      message: error.message,
      status: error.statusCode,
      requestId,
    });
  }

  if (error instanceof ZodError) {
    return apiError({
      code: "VALIDATION_ERROR",
      message: "Request validation failed.",
      status: 400,
      details: error.flatten().fieldErrors,
      requestId,
    });
  }

  if (error instanceof ServiceError) {
    return apiError({
      code: error.code,
      message: error.message,
      status: error.statusCode,
      requestId,
    });
  }

  console.error("[API_ERROR]", { requestId, error });
  return apiError({
    code: "INTERNAL_SERVER_ERROR",
    message: "An unexpected server error occurred.",
    status: 500,
    requestId,
  });
}

export class ServiceError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.statusCode = statusCode;
  }
}
