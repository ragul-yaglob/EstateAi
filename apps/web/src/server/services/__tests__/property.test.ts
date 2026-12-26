import { describe, expect, it } from "vitest";
import {
  propertyListQuerySchema,
  propertyUpdateSchema,
  propertyUpsertSchema,
} from "@/server/validation/property";

describe("Phase 6 property module validation", () => {
  it("validates property creation and normalizes list pagination", () => {
    expect(
      propertyUpsertSchema.parse({
        title: "Adyar Villa",
        location: "Adyar",
        propertyType: "VILLA",
        bhk: "4",
        price: "12500000",
        status: "AVAILABLE",
      })
    ).toMatchObject({
      bhk: 4,
      price: 12500000,
      status: "AVAILABLE",
    });

    expect(
      propertyListQuerySchema.parse({
        search: "Adyar",
        propertyType: "VILLA",
        page: "2",
        limit: "10",
      })
    ).toMatchObject({
      search: "Adyar",
      propertyType: "VILLA",
      page: 2,
      limit: 10,
    });
  });

  it("supports partial property edits and rejects invalid enums", () => {
    expect(propertyUpdateSchema.parse({ status: "RESERVED" })).toEqual({ status: "RESERVED" });
    expect(propertyUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      propertyUpdateSchema.safeParse({ companyId: "00000000-0000-0000-0000-000000000001" }).success
    ).toBe(false);
    expect(() => propertyUpsertSchema.parse({ title: "", location: "", propertyType: "HOUSE" })).toThrow();
  });
});
