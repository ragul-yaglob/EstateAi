import { AppointmentStatus, Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { createUserNotification } from "@/server/services/notification.service";
import { getTenantDayBoundsUtc } from "@/server/utils/tenant-time";
import {
  ALLOWED_APPOINTMENT_TRANSITIONS,
  AppointmentListQuery,
  CreateAppointmentInput,
  UpdateAppointmentInput,
} from "@/server/validation/stage10";

export function isValidAppointmentTransition(
  from: AppointmentStatus,
  to: AppointmentStatus
): boolean {
  if (from === to) return true;
  return ALLOWED_APPOINTMENT_TRANSITIONS[from].includes(to);
}
export { getTenantDayBoundsUtc } from "@/server/utils/tenant-time";

const APPOINTMENT_LIST_INCLUDE = {
  participants: true,
  reminders: true,
  lead: {
    select: {
      id: true,
      fullName: true,
      status: true,
      source: true,
    },
  },
  customer: {
    select: {
      id: true,
      fullName: true,
    },
  },
  property: {
    select: {
      id: true,
      title: true,
      location: true,
      propertyType: true,
      bhk: true,
      status: true,
    },
  },
  assignedToUser: {
    select: {
      id: true,
      fullName: true,
      role: true,
    },
  },
} satisfies Prisma.AppointmentInclude;

export async function getAppointmentSummary(
  ctx: AuthContext,
  targetCompanyId?: string
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const company = await tx.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    });
    const tz = company?.timezone ?? "Asia/Kolkata";
    const now = new Date();
    const { startOfDay, endOfDay } = getTenantDayBoundsUtc(tz, now);

    const baseWhere: Prisma.AppointmentWhereInput = {
      companyId,
      ...(ctx.role === "SALES_REP" ? { assignedToUserId: ctx.userId } : {}),
    };

    const [
      total,
      today,
      upcoming,
      confirmed,
      inProgress,
      completed,
      cancelled,
      noShow,
    ] = await Promise.all([
      tx.appointment.count({ where: baseWhere }),
      tx.appointment.count({
        where: {
          ...baseWhere,
          startsAt: { gte: startOfDay, lte: endOfDay },
          status: { notIn: ["CANCELLED"] },
        },
      }),
      tx.appointment.count({
        where: {
          ...baseWhere,
          startsAt: { gte: now },
          status: { in: ["SCHEDULED", "CONFIRMED"] },
        },
      }),
      tx.appointment.count({ where: { ...baseWhere, status: "CONFIRMED" } }),
      tx.appointment.count({ where: { ...baseWhere, status: "IN_PROGRESS" } }),
      tx.appointment.count({ where: { ...baseWhere, status: "COMPLETED" } }),
      tx.appointment.count({ where: { ...baseWhere, status: "CANCELLED" } }),
      tx.appointment.count({ where: { ...baseWhere, status: "NO_SHOW" } }),
    ]);

    return {
      companyId,
      timezone: tz,
      total,
      today,
      upcoming,
      confirmed,
      inProgress,
      completed,
      cancelled,
      noShow,
    };
  });
}

export async function listAppointments(ctx: AuthContext, query: AppointmentListQuery) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, query.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const searchText = query.search?.trim();
    const where: Prisma.AppointmentWhereInput = {
      companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.appointmentType ? { appointmentType: query.appointmentType } : {}),
      ...(query.leadId ? { leadId: query.leadId } : {}),
      ...(query.fromDate || query.toDate
        ? {
            startsAt: {
              ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
              ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
            },
          }
        : {}),
      ...(searchText
        ? {
            OR: [
              { title: { contains: searchText, mode: "insensitive" } },
              { location: { contains: searchText, mode: "insensitive" } },
              { lead: { fullName: { contains: searchText, mode: "insensitive" } } },
              { customer: { fullName: { contains: searchText, mode: "insensitive" } } },
              { property: { title: { contains: searchText, mode: "insensitive" } } },
            ],
          }
        : {}),
      ...(ctx.role === "SALES_REP"
        ? { assignedToUserId: ctx.userId }
        : query.assignedToUserId
          ? { assignedToUserId: query.assignedToUserId }
          : {}),
    };

    const orderBy: Prisma.AppointmentOrderByWithRelationInput =
      query.sortBy === "createdAt"
        ? { createdAt: query.sortDir }
        : query.sortBy === "status"
          ? { status: query.sortDir }
          : { startsAt: query.sortDir };

    const skip = (query.page - 1) * query.limit;
    const [total, items] = await Promise.all([
      tx.appointment.count({ where }),
      tx.appointment.findMany({
        where,
        orderBy: [orderBy],
        skip,
        take: query.limit,
        include: APPOINTMENT_LIST_INCLUDE,
      }),
    ]);

    return { companyId, page: query.page, limit: query.limit, total, items };
  });
}

export async function getAppointmentById(
  ctx: AuthContext,
  appointmentId: string,
  targetCompanyId?: string
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, targetCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const appt = await tx.appointment.findFirst({
      where: {
        id: appointmentId,
        companyId,
        ...(ctx.role === "SALES_REP" ? { assignedToUserId: ctx.userId } : {}),
      },
      include: {
        ...APPOINTMENT_LIST_INCLUDE,
        statusHistory: { orderBy: { createdAt: "desc" }, take: 25 },
        activityLogs: { orderBy: { createdAt: "desc" }, take: 25 },
      },
    });
    if (!appt) {
      throw new ServiceError("APPOINTMENT_NOT_FOUND", "Appointment not found.", 404);
    }
    return appt;
  });
}

export async function createAppointment(
  ctx: AuthContext,
  input: CreateAppointmentInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const assigneeId =
    ctx.role === "SALES_REP" ? ctx.userId : (input.assignedToUserId ?? ctx.userId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    if (input.idempotencyKey) {
      const existing = await tx.appointment.findFirst({
        where: { companyId, idempotencyKey: input.idempotencyKey },
        include: { participants: true, reminders: true },
      });
      if (existing) {
        if (ctx.role === "SALES_REP" && existing.assignedToUserId !== ctx.userId) {
          throw new ServiceError("APPOINTMENT_NOT_FOUND", "Appointment not found.", 404);
        }
        return { appointment: existing, replayed: true };
      }
    }

    if (input.leadId) {
      const lead = await tx.lead.findFirst({
        where: {
          id: input.leadId,
          companyId,
          ...(ctx.role === "SALES_REP" ? { assignedToUserId: ctx.userId } : {}),
        },
        select: { id: true },
      });
      if (!lead) {
        throw new ServiceError("LEAD_NOT_FOUND", "Referenced lead not found in tenant.", 404);
      }
    }

    if (input.customerId) {
      const customer = await tx.customer.findFirst({
        where: {
          id: input.customerId,
          companyId,
          ...(ctx.role === "SALES_REP"
            ? { leads: { some: { assignedToUserId: ctx.userId } } }
            : {}),
        },
        select: { id: true },
      });
      if (!customer) {
        throw new ServiceError("CUSTOMER_NOT_FOUND", "Referenced customer not found or access denied.", 404);
      }
    }

    if (input.propertyId) {
      const prop = await tx.property.findFirst({
        where: { id: input.propertyId, companyId },
        select: { id: true },
      });
      if (!prop) {
        throw new ServiceError("PROPERTY_NOT_FOUND", "Referenced property not found in tenant.", 404);
      }
    }

    for (const participant of input.participants ?? []) {
      if (participant.userId) {
        const user = await tx.user.findFirst({
          where: { id: participant.userId, companyId, status: "ACTIVE" },
          select: { id: true },
        });
        if (!user) {
          throw new ServiceError(
            "APPOINTMENT_PARTICIPANT_NOT_FOUND",
            "Referenced appointment participant is unavailable.",
            404
          );
        }
      }

      if (participant.leadId) {
        const lead = await tx.lead.findFirst({
          where: {
            id: participant.leadId,
            companyId,
            ...(ctx.role === "SALES_REP" ? { assignedToUserId: ctx.userId } : {}),
          },
          select: { id: true },
        });
        if (!lead) {
          throw new ServiceError(
            "APPOINTMENT_PARTICIPANT_NOT_FOUND",
            "Referenced appointment participant is unavailable.",
            404
          );
        }
      }

      if (participant.customerId) {
        const customer = await tx.customer.findFirst({
          where: {
            id: participant.customerId,
            companyId,
            ...(ctx.role === "SALES_REP"
              ? { leads: { some: { assignedToUserId: ctx.userId } } }
              : {}),
          },
          select: { id: true },
        });
        if (!customer) {
          throw new ServiceError(
            "APPOINTMENT_PARTICIPANT_NOT_FOUND",
            "Referenced appointment participant is unavailable.",
            404
          );
        }
      }
    }

    const created = await tx.appointment.create({
      data: {
        companyId,
        idempotencyKey: input.idempotencyKey ?? null,
        title: input.title,
        description: input.description ?? null,
        appointmentType: input.appointmentType,
        status: "SCHEDULED",
        leadId: input.leadId ?? null,
        customerId: input.customerId ?? null,
        propertyId: input.propertyId ?? null,
        assignedToUserId: assigneeId,
        createdByUserId: ctx.userId,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        timezone: input.timezone,
        location: input.location ?? null,
        meetingUrl: input.meetingUrl ?? null,
        participants: input.participants?.length
          ? {
              create: input.participants.map((p) => ({
                companyId,
                participantRole: p.participantRole,
                userId: p.userId ?? null,
                leadId: p.leadId ?? null,
                customerId: p.customerId ?? null,
                displayName: p.displayName,
              })),
            }
          : undefined,
        reminders: input.reminders?.length
          ? {
              create: input.reminders.map((r) => ({
                companyId,
                channel: r.channel,
                remindAt: new Date(r.remindAt),
                timezone: input.timezone,
                status: "PENDING",
              })),
            }
          : undefined,
        statusHistory: {
          create: {
            companyId,
            fromStatus: null,
            toStatus: "SCHEDULED",
            changedByUserId: ctx.userId,
            reason: "Initial appointment created",
          },
        },
        activityLogs: {
          create: {
            companyId,
            actorUserId: ctx.userId,
            activityType: "CREATED",
            summary: `Appointment created (${input.appointmentType})`,
          },
        },
      },
      include: { participants: true, reminders: true },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "appointment.created",
        resourceType: "appointment",
        resourceId: created.id,
        ipAddress: ipAddress ?? null,
        metadata: {
          appointmentType: created.appointmentType,
          status: created.status,
          hasLead: Boolean(created.leadId),
          hasProperty: Boolean(created.propertyId),
        },
      },
      tx
    );

    if (ctx.role !== "SUPER_ADMIN" || assigneeId !== ctx.userId) {
      await createUserNotification(tx, {
        companyId,
        userId: assigneeId,
        type: "APPOINTMENT",
        title: "Appointment scheduled",
        body: `${created.title} is scheduled for ${created.startsAt.toISOString()}.`,
        href: "/console/appointments",
        dedupeKey: `appointment:${created.id}:scheduled`,
      });

      for (const reminder of created.reminders) {
        await createUserNotification(tx, {
          companyId,
          userId: assigneeId,
          type: "APPOINTMENT",
          title: "Upcoming appointment reminder",
          body: `${created.title} starts at ${created.startsAt.toISOString()}.`,
          href: "/console/appointments",
          dedupeKey: `appointment:${created.id}:reminder:${reminder.id}`,
          availableAt: reminder.remindAt,
        });
      }
    }

    return { appointment: created, replayed: false };
  });
}

export async function updateAppointment(
  ctx: AuthContext,
  appointmentId: string,
  input: UpdateAppointmentInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.appointment.findFirst({
      where: {
        id: appointmentId,
        companyId,
        ...(ctx.role === "SALES_REP" ? { assignedToUserId: ctx.userId } : {}),
      },
    });
    if (!existing) {
      throw new ServiceError("APPOINTMENT_NOT_FOUND", "Appointment not found.", 404);
    }

    const nextStarts = input.startsAt ? new Date(input.startsAt) : existing.startsAt;
    const nextEnds = input.endsAt ? new Date(input.endsAt) : existing.endsAt;
    if (nextEnds.getTime() <= nextStarts.getTime()) {
      throw new ServiceError("INVALID_TIME_RANGE", "endsAt must be after startsAt.", 400);
    }

    const rescheduled =
      nextStarts.getTime() !== existing.startsAt.getTime() ||
      nextEnds.getTime() !== existing.endsAt.getTime();

    if (ctx.role !== "SALES_REP" && input.assignedToUserId) {
      const targetUser = await tx.user.findFirst({
        where: { id: input.assignedToUserId, companyId, status: "ACTIVE" },
        select: { id: true },
      });
      if (!targetUser) {
        throw new ServiceError("ASSIGNEE_NOT_FOUND", "Active assigned user not found in tenant.", 404);
      }
    }

    const updated = await tx.appointment.update({
      where: { id: existing.id },
      data: {
        title: input.title ?? undefined,
        description: input.description === undefined ? undefined : input.description,
        location: input.location === undefined ? undefined : input.location,
        meetingUrl: input.meetingUrl === undefined ? undefined : input.meetingUrl,
        assignedToUserId:
          ctx.role === "SALES_REP"
            ? undefined
            : input.assignedToUserId === undefined
              ? undefined
              : input.assignedToUserId,
        startsAt: nextStarts,
        endsAt: nextEnds,
        timezone: input.timezone ?? undefined,
        rescheduleCount: rescheduled ? existing.rescheduleCount + 1 : existing.rescheduleCount,
      },
    });

    const nextAssigneeId =
      ctx.role === "SALES_REP"
        ? existing.assignedToUserId
        : input.assignedToUserId === undefined
          ? existing.assignedToUserId
          : input.assignedToUserId;
    const assigneeChanged = nextAssigneeId !== existing.assignedToUserId;
    if (rescheduled || assigneeChanged) {
      const reminderRows = await tx.appointmentReminder.findMany({
        where: {
          companyId,
          appointmentId: existing.id,
          status: { in: ["PENDING", "SCHEDULED"] },
        },
        select: { id: true, remindAt: true },
      });
      const startDeltaMs = nextStarts.getTime() - existing.startsAt.getTime();
      for (const reminder of reminderRows) {
        const remindAt = new Date(reminder.remindAt.getTime() + (rescheduled ? startDeltaMs : 0));
        if (rescheduled) {
          await tx.appointmentReminder.updateMany({
            where: {
              id: reminder.id,
              companyId,
              appointmentId: existing.id,
              status: { in: ["PENDING", "SCHEDULED"] },
            },
            data: { remindAt, timezone: input.timezone ?? existing.timezone },
          });
        }

        const dedupeKey = `appointment:${existing.id}:reminder:${reminder.id}`;
        const body = `${updated.title} starts at ${updated.startsAt.toISOString()}.`;
        if (assigneeChanged) {
          if (existing.assignedToUserId) {
            await tx.notification.deleteMany({
              where: { companyId, userId: existing.assignedToUserId, dedupeKey },
            });
          }
          if (nextAssigneeId) {
            await createUserNotification(tx, {
              companyId,
              userId: nextAssigneeId,
              type: "APPOINTMENT",
              title: "Upcoming appointment reminder",
              body,
              href: "/console/appointments",
              dedupeKey,
              availableAt: remindAt,
            });
          }
        } else if (existing.assignedToUserId) {
          await tx.notification.updateMany({
            where: { companyId, userId: existing.assignedToUserId, dedupeKey },
            data: { body, availableAt: remindAt, readAt: null },
          });
        }
      }
    }

    await tx.appointmentActivityLog.create({
      data: {
        companyId,
        appointmentId: existing.id,
        actorUserId: ctx.userId,
        activityType: rescheduled ? "RESCHEDULED" : "UPDATED",
        summary: rescheduled
          ? `Appointment rescheduled${input.reason ? `: ${input.reason}` : ""}`
          : "Appointment details updated",
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: rescheduled ? "appointment.rescheduled" : "appointment.updated",
        resourceType: "appointment",
        resourceId: existing.id,
        ipAddress: ipAddress ?? null,
        metadata: { rescheduled, rescheduleCount: updated.rescheduleCount },
      },
      tx
    );

    return updated;
  });
}

export async function transitionAppointmentStatus(
  ctx: AuthContext,
  appointmentId: string,
  nextStatus: AppointmentStatus,
  options?: { companyId?: string; reason?: string; ipAddress?: string | null }
) {
  requirePermission(ctx, "leads:write");
  const companyId = assertSameTenant(ctx, options?.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.appointment.findFirst({
      where: {
        id: appointmentId,
        companyId,
        ...(ctx.role === "SALES_REP" ? { assignedToUserId: ctx.userId } : {}),
      },
    });
    if (!existing) {
      throw new ServiceError("APPOINTMENT_NOT_FOUND", "Appointment not found.", 404);
    }

    if (!isValidAppointmentTransition(existing.status, nextStatus)) {
      throw new ServiceError(
        "INVALID_APPOINTMENT_TRANSITION",
        `Cannot transition appointment from ${existing.status} to ${nextStatus}.`,
        409
      );
    }

    if (existing.status === nextStatus) {
      return existing;
    }

    const now = new Date();
    const updated = await tx.appointment.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        cancelledAt: nextStatus === "CANCELLED" ? now : existing.cancelledAt,
        cancelReason: nextStatus === "CANCELLED" ? (options?.reason ?? null) : existing.cancelReason,
        completedAt: nextStatus === "COMPLETED" ? now : existing.completedAt,
      },
    });

    if (["CANCELLED", "COMPLETED", "NO_SHOW"].includes(nextStatus)) {
      await tx.appointmentReminder.updateMany({
        where: {
          companyId,
          appointmentId: existing.id,
          status: { in: ["PENDING", "SCHEDULED"] },
        },
        data: { status: "CANCELLED" },
      });
      await tx.notification.deleteMany({
        where: {
          companyId,
          dedupeKey: { startsWith: `appointment:${existing.id}:reminder:` },
          readAt: null,
        },
      });
    }

    await tx.appointmentStatusHistory.create({
      data: {
        companyId,
        appointmentId: existing.id,
        fromStatus: existing.status,
        toStatus: nextStatus,
        changedByUserId: ctx.userId,
        reason: options?.reason ?? null,
      },
    });

    await tx.appointmentActivityLog.create({
      data: {
        companyId,
        appointmentId: existing.id,
        actorUserId: ctx.userId,
        activityType: "STATUS_CHANGED",
        summary: `Status changed ${existing.status} -> ${nextStatus}`,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "appointment.status_changed",
        resourceType: "appointment",
        resourceId: existing.id,
        ipAddress: options?.ipAddress ?? null,
        metadata: { fromStatus: existing.status, toStatus: nextStatus },
      },
      tx
    );

    return updated;
  });
}
