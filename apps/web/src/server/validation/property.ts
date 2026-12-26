import { z } from "zod";

export const propertyTypeValues = ["APARTMENT", "VILLA", "PLOT", "COMMERCIAL", "PENTHOUSE", "STUDIO"] as const;
export const propertyStatusValues = ["AVAILABLE", "RESERVED", "SOLD", "INACTIVE"] as const;
export const propertyListingTypeValues = ["SALE", "RENT", "BOTH"] as const;

export const propertyListQuerySchema = z.object({
  companyId: z.string().uuid().optional(),
  search: z.string().trim().max(160).optional(),
  propertyType: z.enum(propertyTypeValues).optional(),
  listingType: z.enum(propertyListingTypeValues).optional(),
  status: z.enum(propertyStatusValues).optional(),
  location: z.string().trim().max(160).optional(),
  minPrice: z.coerce.number().finite().nonnegative().optional(),
  maxPrice: z.coerce.number().finite().nonnegative().optional(),
  bhk: z.coerce.number().int().min(0).max(20).optional(),
  sortBy: z.enum(["title", "location", "price", "status", "enquiryCount", "createdAt"]).default("createdAt"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const propertyUpsertSchema = z.object({
  companyId: z.string().uuid().optional(),
  title: z.string().trim().min(2).max(200),
  location: z.string().trim().min(2).max(160),
  propertyType: z.enum(propertyTypeValues),
  listingType: z.enum(propertyListingTypeValues).default("SALE"),
  bhk: z.coerce.number().int().min(0).max(20).optional().nullable(),
  price: z.coerce.number().finite().nonnegative().optional().nullable(),
  status: z.enum(propertyStatusValues).default("AVAILABLE"),
});

export const propertyUpdateSchema = propertyUpsertSchema.partial().refine(
  (data) => Object.keys(data).some((key) => key !== "companyId"),
  "At least one property field must be updated."
);

export const propertyAssignmentsSchema = z.object({
  companyId: z.string().uuid().optional(),
  userIds: z.array(z.string().uuid()).max(20).refine(
    (userIds) => new Set(userIds).size === userIds.length,
    "Assigned user IDs must be unique."
  ),
});

export type PropertyListQuery = z.infer<typeof propertyListQuerySchema>;
export type PropertyUpsertInput = z.infer<typeof propertyUpsertSchema>;
