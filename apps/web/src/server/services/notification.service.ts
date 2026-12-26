import { NotificationType, Prisma, UserRole } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { assertSameTenant, AuthContext, requirePermission } from "@/server/security/rbac";
import { ServiceError } from "@/server/http/api-response";

export interface CreateNotificationInput {
  companyId: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  href?: string | null;
  dedupeKey?: string | null;
  availableAt?: Date;
}

export interface CreateRoleNotificationsInput extends Omit<CreateNotificationInput, "userId"> {
  roles: UserRole[];
}

function assertLocalHref(href?: string | null): void {
  if (href && (!href.startsWith("/") || href.startsWith("//") || href.includes("\\"))) {
    throw new ServiceError("INVALID_NOTIFICATION_HREF", "Notification links must be local paths.");
  }
}

export async function createUserNotification(
  tx: Prisma.TransactionClient,
  input: CreateNotificationInput
) {
  assertLocalHref(input.href);

  const recipient = await tx.user.findFirst({
    where: { id: input.userId, companyId: input.companyId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!recipient) {
    throw new ServiceError("NOTIFICATION_RECIPIENT_NOT_FOUND", "Notification recipient is unavailable.", 404);
  }

  const data = {
    companyId: input.companyId,
    userId: input.userId,
    type: input.type,
    title: input.title,
    body: input.body,
    href: input.href ?? null,
    dedupeKey: input.dedupeKey ?? null,
    ...(input.availableAt ? { availableAt: input.availableAt } : {}),
  };

  if (input.dedupeKey) {
    return tx.notification.upsert({
      where: {
        companyId_userId_dedupeKey: {
          companyId: input.companyId,
          userId: input.userId,
          dedupeKey: input.dedupeKey,
        },
      },
      create: data,
      update: {},
    });
  }

  return tx.notification.create({ data });
}

export async function createRoleNotifications(
  tx: Prisma.TransactionClient,
  input: CreateRoleNotificationsInput
): Promise<number> {
  assertLocalHref(input.href);
  const recipients = await tx.user.findMany({
    where: {
      companyId: input.companyId,
      status: "ACTIVE",
      role: { in: input.roles },
    },
    select: { id: true },
  });
  if (recipients.length === 0) return 0;

  const baseKey = input.dedupeKey ?? null;
  const result = await tx.notification.createMany({
    data: recipients.map((recipient) => ({
      companyId: input.companyId,
      userId: recipient.id,
      type: input.type,
      title: input.title,
      body: input.body,
      href: input.href ?? null,
      dedupeKey: baseKey ? `${baseKey}:${recipient.id}` : null,
      ...(input.availableAt ? { availableAt: input.availableAt } : {}),
    })),
    skipDuplicates: true,
  });
  return result.count;
}

export async function listNotifications(
  ctx: AuthContext,
  targetCompanyId: string,
  options: { page?: number; pageSize?: number; unreadOnly?: boolean; type?: NotificationType } = {}
) {
  requirePermission(ctx, "notifications:read");
  const companyId = assertSameTenant(ctx, targetCompanyId);
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, options.pageSize ?? 10));
  const now = new Date();
  const where: Prisma.NotificationWhereInput = {
    companyId,
    userId: ctx.userId,
    availableAt: { lte: now },
    ...(options.unreadOnly ? { readAt: null } : {}),
    ...(options.type ? { type: options.type } : {}),
  };

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [items, total, unreadCount] = await Promise.all([
      tx.notification.findMany({
        where,
        orderBy: [{ availableAt: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          type: true,
          title: true,
          body: true,
          href: true,
          availableAt: true,
          readAt: true,
          createdAt: true,
        },
      }),
      tx.notification.count({ where }),
      tx.notification.count({
        where: {
          companyId,
          userId: ctx.userId,
          availableAt: { lte: now },
          readAt: null,
        },
      }),
    ]);

    return { items, total, unreadCount, page, pageSize };
  });
}

export async function markNotificationRead(
  ctx: AuthContext,
  targetCompanyId: string,
  notificationId: string
) {
  requirePermission(ctx, "notifications:read");
  const companyId = assertSameTenant(ctx, targetCompanyId);
  const now = new Date();

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const where = {
      id: notificationId,
      companyId,
      userId: ctx.userId,
      availableAt: { lte: now },
    };
    const existing = await tx.notification.findFirst({ where, select: { id: true } });
    if (!existing) {
      throw new ServiceError("NOTIFICATION_NOT_FOUND", "Notification not found.", 404);
    }

    const updated = await tx.notification.updateMany({
      where: { ...where, readAt: null },
      data: { readAt: now },
    });

    const notification = await tx.notification.findFirstOrThrow({
      where,
      select: { id: true, readAt: true },
    });
    return { ...notification, changed: updated.count > 0 };
  });
}

export async function markAllNotificationsRead(ctx: AuthContext, targetCompanyId: string) {
  requirePermission(ctx, "notifications:read");
  const companyId = assertSameTenant(ctx, targetCompanyId);
  const now = new Date();

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) =>
    tx.notification.updateMany({
      where: {
        companyId,
        userId: ctx.userId,
        availableAt: { lte: now },
        readAt: null,
      },
      data: { readAt: now },
    })
  );
}
