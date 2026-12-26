CREATE TYPE "PropertyListingType" AS ENUM ('SALE', 'RENT', 'BOTH');

ALTER TABLE "properties"
    ADD COLUMN "listing_type" "PropertyListingType" NOT NULL DEFAULT 'SALE';

CREATE TABLE "property_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "assigned_to_user_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "property_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "property_assignments_property_fkey"
        FOREIGN KEY ("company_id", "property_id")
        REFERENCES "properties"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "property_assignments_assigned_to_user_id_fkey"
        FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "property_assignments_created_by_user_id_fkey"
        FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "uq_property_assignments_company_property_user"
    ON "property_assignments"("company_id", "property_id", "assigned_to_user_id");
CREATE INDEX "idx_property_assignments_company_user"
    ON "property_assignments"("company_id", "assigned_to_user_id");

ALTER TABLE "property_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "property_assignments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "property_assignments_tenant_isolation" ON "property_assignments"
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    )
    WITH CHECK (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    );

CREATE TABLE "property_media" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "content_type" VARCHAR(32) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "image_bytes" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "property_media_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "property_media_size_valid"
        CHECK ("size_bytes" > 0 AND "size_bytes" <= 5242880 AND octet_length("image_bytes") = "size_bytes"),
    CONSTRAINT "property_media_type_allowed" CHECK ("content_type" IN ('image/jpeg', 'image/png')),
    CONSTRAINT "property_media_property_fkey"
        FOREIGN KEY ("company_id", "property_id")
        REFERENCES "properties"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "property_media_uploaded_by_user_id_fkey"
        FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "idx_property_media_company_property"
    ON "property_media"("company_id", "property_id", "sort_order", "created_at");

ALTER TABLE "property_media" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "property_media" FORCE ROW LEVEL SECURITY;
CREATE POLICY "property_media_tenant_isolation" ON "property_media"
    USING (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    )
    WITH CHECK (
        current_setting('app.is_super_admin', true) = 'true'
        OR (
            NULLIF(current_setting('app.current_company_id', true), '') IS NOT NULL
            AND "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
        )
    );
