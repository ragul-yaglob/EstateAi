import { Prisma, PropertyStatus, PropertyType } from "@prisma/client";
import { z } from "zod";
import { runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { sanitizeCsvCell } from "@/server/services/campaign-analytics-csv";

export const MAX_PROPERTY_EXPORT_ROWS = 2000;

export const propertyExportQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  search: z.string().trim().max(120).optional(),
  status: z.nativeEnum(PropertyStatus).optional(),
  propertyType: z.nativeEnum(PropertyType).optional(),
});

export type PropertyExportQuery = z.infer<typeof propertyExportQuerySchema>;

export async function exportPropertiesCsv(
  ctx: AuthContext,
  rawQuery: Partial<PropertyExportQuery> = {}
) {
  requirePermission(ctx, "properties:read");
  const query = propertyExportQuerySchema.parse(rawQuery);
  const companyId = assertSameTenant(ctx, query.companyId ?? ctx.companyId);
  const search = query.search?.trim();

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const where: Prisma.PropertyWhereInput = {
      companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.propertyType ? { propertyType: query.propertyType } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: "insensitive" } },
              { location: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [totalMatching, items] = await Promise.all([
      tx.property.count({ where }),
      tx.property.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        take: MAX_PROPERTY_EXPORT_ROWS,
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
        },
      }),
    ]);

    const headers = [
      "Property ID",
      "Title",
      "Location",
      "Property Type",
      "Listing Type",
      "BHK",
      "Price",
      "Status",
      "Enquiries",
      "Created At",
    ];
    const rows = items.map((item) => [
      item.id,
      item.title,
      item.location,
      item.propertyType,
      item.listingType,
      item.bhk ?? "",
      item.price ? item.price.toString() : "",
      item.status,
      item.enquiryCount,
      item.createdAt.toISOString(),
    ]);

    const csv = [headers, ...rows]
      .map((row) => row.map(sanitizeCsvCell).join(","))
      .join("\r\n");

    return {
      csv,
      exportedCount: items.length,
      totalMatching,
      truncated: totalMatching > MAX_PROPERTY_EXPORT_ROWS,
    };
  });
}
