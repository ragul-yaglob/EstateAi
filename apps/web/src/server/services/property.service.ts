import { Prisma, PropertyStatus, PropertyType } from "@prisma/client";
import { Buffer } from "node:buffer";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import {
  AuthContext,
  assertSameTenant,
  hasPermission,
  requirePermission,
} from "@/server/security/rbac";
import { resolveCrmScope } from "@/server/services/crm-helpers";
import { isValidPropertyStatusTransition } from "@/lib/property-lifecycle";
import type { PropertyListQuery, PropertyUpsertInput } from "@/server/validation/property";

export async function listProperties(ctx: AuthContext, input: PropertyListQuery) {
  requirePermission(ctx, "properties:read");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);
  const skip = (input.page - 1) * input.limit;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const where: Prisma.PropertyWhereInput = {
      companyId,
      ...(input.search
        ? {
            OR: [
              { title: { contains: input.search, mode: "insensitive" } },
              { location: { contains: input.search, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(input.propertyType ? { propertyType: input.propertyType } : {}),
      ...(input.listingType ? { listingType: input.listingType } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.location
        ? { location: { contains: input.location, mode: "insensitive" } }
        : {}),
      ...(input.bhk !== undefined ? { bhk: input.bhk } : {}),
      ...(input.minPrice !== undefined || input.maxPrice !== undefined
        ? {
            price: {
              ...(input.minPrice !== undefined ? { gte: new Prisma.Decimal(input.minPrice) } : {}),
              ...(input.maxPrice !== undefined ? { lte: new Prisma.Decimal(input.maxPrice) } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      tx.property.findMany({
        where,
        skip,
        take: input.limit,
        orderBy:
          input.sortBy === "enquiryCount"
            ? { enquiryCount: input.sortDir }
            : { [input.sortBy]: input.sortDir },
        select: {
          id: true,
          title: true,
          location: true,
          propertyType: true,
          listingType: true,
          bhk: true,
          price: true,
          status: true,
          enquiryCount: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      tx.property.count({ where }),
    ]);

    return {
      items,
      total,
      page: input.page,
      limit: input.limit,
      totalPages: Math.max(1, Math.ceil(total / input.limit)),
    };
  });
}

export async function getProperty(ctx: AuthContext, propertyId: string, requestedCompanyId?: string) {
  requirePermission(ctx, "properties:read");
  const scope = resolveCrmScope(ctx, requestedCompanyId);
  const companyId = scope.companyId;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const property = await tx.property.findFirst({
      where: { id: propertyId, companyId },
      include: {
        interestedLeads: {
          ...(scope.scopedUserId
            ? { where: { assignedToUserId: scope.scopedUserId } }
            : {}),
          orderBy: { updatedAt: "desc" },
          take: 50,
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            status: true,
            intent: true,
            assignedToUserId: true,
            customerId: true,
            updatedAt: true,
          },
        },
        leadInterests: {
          ...(scope.scopedUserId
            ? { where: { lead: { assignedToUserId: scope.scopedUserId } } }
            : {}),
          orderBy: { createdAt: "desc" },
          take: 100,
          include: {
            lead: {
              select: {
                id: true,
                fullName: true,
                email: true,
                phone: true,
                status: true,
                assignedToUserId: true,
                customerId: true,
              },
            },
          },
        },
        assignments: {
          ...(scope.scopedUserId
            ? { where: { assignedToUserId: scope.scopedUserId } }
            : {}),
          orderBy: { createdAt: "asc" },
          include: {
            assignedTo: { select: { id: true, fullName: true, email: true, role: true } },
          },
        },
        media: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: { id: true, contentType: true, sizeBytes: true, sortOrder: true, createdAt: true },
        },
        appointments: {
          ...(scope.scopedUserId
            ? {
                where: {
                  OR: [
                    { assignedToUserId: scope.scopedUserId },
                    { lead: { assignedToUserId: scope.scopedUserId } },
                    { customer: { leads: { some: { assignedToUserId: scope.scopedUserId } } } },
                  ],
                },
              }
            : {}),
          orderBy: { createdAt: "desc" },
          take: 50,
          select: {
            id: true,
            title: true,
            status: true,
            startsAt: true,
            completedAt: true,
            leadId: true,
            customerId: true,
            assignedToUserId: true,
            lead: {
              select: {
                id: true,
                fullName: true,
                email: true,
                phone: true,
                assignedToUserId: true,
              },
            },
            customer: {
              select: {
                id: true,
                fullName: true,
                email: true,
                phone: true,
                leads:
                  scope.scopedUserId
                    ? {
                        where: { assignedToUserId: scope.scopedUserId },
                        select: { id: true },
                      }
                    : { select: { id: true } },
              },
            },
          },
        },
      },
    });
    if (!property) {
      throw new ServiceError("PROPERTY_NOT_FOUND", "Property not found.", 404);
    }
    if (scope.scopedUserId) {
      property.assignments = property.assignments.filter(
        (assignment) => assignment.assignedToUserId === scope.scopedUserId
      );
      property.interestedLeads = property.interestedLeads.filter(
        (lead) => lead.assignedToUserId === scope.scopedUserId
      );
      property.leadInterests = property.leadInterests.filter(
        (interest) => interest.lead?.assignedToUserId === scope.scopedUserId
      );
      property.appointments = property.appointments.flatMap((appointment) => {
        const hasScopedLead = appointment.lead?.assignedToUserId === scope.scopedUserId;
        const hasScopedCustomerLead = (appointment.customer?.leads.length ?? 0) > 0;
        const canViewAppointment =
          appointment.assignedToUserId === scope.scopedUserId ||
          hasScopedLead ||
          hasScopedCustomerLead;
        if (!canViewAppointment) return [];

        const lead = hasScopedLead ? appointment.lead : null;
        const customer = hasScopedCustomerLead ? appointment.customer : null;
        return [
          {
            ...appointment,
            leadId: lead ? appointment.leadId : null,
            customerId: customer ? appointment.customerId : null,
            lead,
            customer,
          },
        ];
      });
    }
    const [activityHistory, assignedLeadUsers, assignmentOptions] = await Promise.all([
      hasPermission(ctx.role, "audit_logs:read")
        ? tx.auditLog.findMany({
        where: { companyId, resourceType: "property", resourceId: propertyId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          action: true,
          metadataJson: true,
          ipAddress: true,
          createdAt: true,
          actorUserId: true,
        },
      })
        : Promise.resolve([]),
      tx.user.findMany({
        where: {
          companyId,
          id: {
            in: [
              ...(scope.scopedUserId
                ? [scope.scopedUserId]
                : [...new Set([
                ...property.interestedLeads
                  .map((lead) => lead.assignedToUserId)
                  .filter((id): id is string => Boolean(id)),
                ...property.appointments
                  .map((appointment) => appointment.assignedToUserId)
                  .filter((id): id is string => Boolean(id)),
                  ])]),
            ],
          },
        },
        select: { id: true, fullName: true, email: true, role: true },
      }),
      hasPermission(ctx.role, "properties:write")
        ? tx.user.findMany({
            where: {
              companyId,
              status: "ACTIVE",
              role: { in: ["SALES_REP", "SALES_MANAGER"] },
            },
            orderBy: { fullName: "asc" },
            take: 200,
            select: { id: true, fullName: true, email: true, role: true },
          })
        : Promise.resolve([]),
    ]);

    const rentInterestCount = property.interestedLeads.filter((lead) => lead.intent === "RENT").length;
    const saleInterestCount = property.interestedLeads.filter((lead) => lead.intent !== "RENT").length;
    const transactionClassification =
      rentInterestCount > 0 && saleInterestCount > 0
        ? "MIXED"
        : rentInterestCount > 0
          ? "RENTAL"
          : saleInterestCount > 0
            ? "SALE"
            : "UNCLASSIFIED";

    return {
      ...property,
      transactionClassification,
      assignedUsers: assignedLeadUsers,
      assignmentOptions,
      activityHistory,
    };
  });
}

export async function createProperty(
  ctx: AuthContext,
  input: PropertyUpsertInput,
  ipAddress?: string | null
) {
  requirePermission(ctx, "properties:write");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const property = await tx.property.create({
      data: {
        companyId,
        title: input.title,
        location: input.location,
        propertyType: input.propertyType as PropertyType,
        listingType: input.listingType,
        bhk: input.bhk ?? null,
        price: input.price === undefined || input.price === null ? null : new Prisma.Decimal(input.price),
        status: (input.status ?? "AVAILABLE") as PropertyStatus,
      },
    });
    await tx.auditLog.create({
      data: {
        companyId,
        actorUserId: ctx.userId,
        action: "property.created",
        resourceType: "property",
        resourceId: property.id,
        metadataJson: { propertyType: property.propertyType, status: property.status },
        ipAddress: ipAddress ?? null,
      },
    });
    return property;
  });
}

export async function updateProperty(
  ctx: AuthContext,
  propertyId: string,
  input: Partial<PropertyUpsertInput>,
  ipAddress?: string | null
) {
  requirePermission(ctx, "properties:write");
  const companyId = assertSameTenant(ctx, input.companyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.property.findFirst({ where: { id: propertyId, companyId } });
    if (!existing) {
      throw new ServiceError("PROPERTY_NOT_FOUND", "Property not found.", 404);
    }
    if (
      input.status !== undefined &&
      !isValidPropertyStatusTransition(existing.status, input.status as PropertyStatus)
    ) {
      throw new ServiceError(
        "INVALID_PROPERTY_STATUS_TRANSITION",
        `Cannot change property status from ${existing.status} to ${input.status}.`,
        409
      );
    }
    const property = await tx.property.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.propertyType !== undefined ? { propertyType: input.propertyType as PropertyType } : {}),
        ...(input.listingType !== undefined ? { listingType: input.listingType } : {}),
        ...(input.bhk !== undefined ? { bhk: input.bhk } : {}),
        ...(input.price !== undefined
          ? { price: input.price === null ? null : new Prisma.Decimal(input.price) }
          : {}),
        ...(input.status !== undefined ? { status: input.status as PropertyStatus } : {}),
      },
    });
    await tx.auditLog.create({
      data: {
        companyId,
        actorUserId: ctx.userId,
        action: "property.updated",
        resourceType: "property",
        resourceId: property.id,
        metadataJson: {
          propertyType: property.propertyType,
          previousStatus: existing.status,
          nextStatus: property.status,
          updatedFields: Object.keys(input).filter((key) => key !== "companyId"),
        },
        ipAddress: ipAddress ?? null,
      },
    });
    return property;
  });
}

const MAX_PROPERTY_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PROPERTY_IMAGES = 20;
const MAX_PROPERTY_IMAGE_PIXELS = 20_000_000;

function getImageDimensions(bytes: Uint8Array): {
  contentType: "image/png" | "image/jpeg";
  width: number;
  height: number;
} | null {
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (
    bytes.length >= 24 &&
    pngSignature.every((value, index) => bytes[index] === value) &&
    String.fromCharCode(...bytes.slice(12, 16)) === "IHDR"
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      contentType: "image/png",
      width: view.getUint32(16),
      height: view.getUint32(20),
    };
  }

  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 8 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset];
    offset += 1;
    if (marker === undefined || marker === 0xd9 || marker === 0xda) break;
    if ([0xd8, 0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7].includes(marker)) {
      continue;
    }
    if (offset + 2 > bytes.length) break;
    const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
    if (segmentLength < 2 || offset + segmentLength > bytes.length) break;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      return { contentType: "image/jpeg", width, height };
    }
    offset += segmentLength;
  }
  return null;
}

function validatePropertyImage(bytes: Uint8Array) {
  if (bytes.length === 0 || bytes.length > MAX_PROPERTY_IMAGE_BYTES) {
    throw new ServiceError(
      "PROPERTY_IMAGE_SIZE_INVALID",
      "Property images must be between 1 byte and 5 MB.",
      413
    );
  }
  const image = getImageDimensions(bytes);
  if (
    !image ||
    image.width < 1 ||
    image.height < 1 ||
    image.width > 10_000 ||
    image.height > 10_000 ||
    image.width * image.height > MAX_PROPERTY_IMAGE_PIXELS
  ) {
    throw new ServiceError(
      "PROPERTY_IMAGE_INVALID",
      "Upload a valid JPEG or PNG image with dimensions up to 20 megapixels.",
      400
    );
  }
  return image.contentType;
}

export async function uploadPropertyImage(
  ctx: AuthContext,
  propertyId: string,
  bytes: Uint8Array,
  ipAddress?: string | null,
  requestedCompanyId?: string
) {
  requirePermission(ctx, "properties:write");
  const companyId = assertSameTenant(ctx, requestedCompanyId ?? ctx.companyId);
  const contentType = validatePropertyImage(bytes);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const property = await tx.property.findFirst({
      where: { id: propertyId, companyId },
      select: { id: true },
    });
    if (!property) {
      throw new ServiceError("PROPERTY_NOT_FOUND", "Property not found.", 404);
    }

    const imageCount = await tx.propertyMedia.count({ where: { companyId, propertyId } });
    if (imageCount >= MAX_PROPERTY_IMAGES) {
      throw new ServiceError(
        "PROPERTY_IMAGE_LIMIT_REACHED",
        `A property can have at most ${MAX_PROPERTY_IMAGES} gallery images.`,
        409
      );
    }
    const lastImage = await tx.propertyMedia.findFirst({
      where: { companyId, propertyId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });

    const media = await tx.propertyMedia.create({
      data: {
        companyId,
        propertyId,
        uploadedByUserId: ctx.userId,
        contentType,
        sizeBytes: bytes.length,
        sortOrder: (lastImage?.sortOrder ?? -1) + 1,
        imageBytes: Buffer.from(bytes),
      },
      select: { id: true, contentType: true, sizeBytes: true, sortOrder: true, createdAt: true },
    });
    await tx.auditLog.create({
      data: {
        companyId,
        actorUserId: ctx.userId,
        action: "property.image_uploaded",
        resourceType: "property",
        resourceId: propertyId,
        metadataJson: { mediaId: media.id, contentType, sizeBytes: bytes.length },
        ipAddress: ipAddress ?? null,
      },
    });
    return media;
  });
}

export async function getPropertyImage(
  ctx: AuthContext,
  propertyId: string,
  mediaId: string,
  requestedCompanyId?: string
) {
  requirePermission(ctx, "properties:read");
  const companyId = assertSameTenant(ctx, requestedCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const media = await tx.propertyMedia.findFirst({
      where: { id: mediaId, propertyId, companyId },
      select: { id: true, contentType: true, imageBytes: true },
    });
    if (!media) {
      throw new ServiceError("PROPERTY_IMAGE_NOT_FOUND", "Property image not found.", 404);
    }
    return media;
  });
}

export async function deletePropertyImage(
  ctx: AuthContext,
  propertyId: string,
  mediaId: string,
  ipAddress?: string | null,
  requestedCompanyId?: string
) {
  requirePermission(ctx, "properties:write");
  const companyId = assertSameTenant(ctx, requestedCompanyId ?? ctx.companyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const media = await tx.propertyMedia.findFirst({
      where: { id: mediaId, propertyId, companyId },
      select: { id: true },
    });
    if (!media) {
      throw new ServiceError("PROPERTY_IMAGE_NOT_FOUND", "Property image not found.", 404);
    }
    await tx.propertyMedia.delete({ where: { id: media.id } });
    await tx.auditLog.create({
      data: {
        companyId,
        actorUserId: ctx.userId,
        action: "property.image_deleted",
        resourceType: "property",
        resourceId: propertyId,
        metadataJson: { mediaId },
        ipAddress: ipAddress ?? null,
      },
    });
    return { id: media.id };
  });
}

export async function replacePropertyAssignments(
  ctx: AuthContext,
  propertyId: string,
  userIds: string[],
  ipAddress?: string | null,
  requestedCompanyId?: string
) {
  requirePermission(ctx, "properties:write");
  const companyId = assertSameTenant(ctx, requestedCompanyId ?? ctx.companyId);
  const uniqueUserIds = [...new Set(userIds)];
  if (uniqueUserIds.length > 20) {
    throw new ServiceError("TOO_MANY_PROPERTY_ASSIGNEES", "A property can have at most 20 assigned users.", 400);
  }

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const property = await tx.property.findFirst({
      where: { id: propertyId, companyId },
      select: { id: true },
    });
    if (!property) {
      throw new ServiceError("PROPERTY_NOT_FOUND", "Property not found.", 404);
    }

    if (uniqueUserIds.length) {
      const users = await tx.user.findMany({
        where: {
          id: { in: uniqueUserIds },
          companyId,
          status: "ACTIVE",
          role: { in: ["SALES_REP", "SALES_MANAGER"] },
        },
        select: { id: true },
      });
      if (users.length !== uniqueUserIds.length) {
        throw new ServiceError(
          "PROPERTY_ASSIGNEE_INVALID",
          "All assigned users must be active sales representatives or managers in this tenant.",
          400
        );
      }
    }

    await tx.propertyAssignment.deleteMany({ where: { companyId, propertyId } });
    if (uniqueUserIds.length) {
      await tx.propertyAssignment.createMany({
        data: uniqueUserIds.map((userId) => ({
          companyId,
          propertyId,
          assignedToUserId: userId,
          createdByUserId: ctx.userId,
        })),
      });
    }

    await tx.auditLog.create({
      data: {
        companyId,
        actorUserId: ctx.userId,
        action: "property.assignments_updated",
        resourceType: "property",
        resourceId: propertyId,
        metadataJson: { assignedUserIds: uniqueUserIds },
        ipAddress: ipAddress ?? null,
      },
    });

    return tx.propertyAssignment.findMany({
      where: { companyId, propertyId },
      orderBy: { createdAt: "asc" },
      include: {
        assignedTo: { select: { id: true, fullName: true, email: true, role: true } },
      },
    });
  });
}
