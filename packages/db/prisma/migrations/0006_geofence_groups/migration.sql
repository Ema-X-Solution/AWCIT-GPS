-- Zone groups (مجموعات الحدود الجغرافية): a named set of zones, the way vehicle groups work.
-- The link is a nullable column on the zone, so a zone belongs to at most one group and
-- deleting a group leaves its zones on the map with no group.

CREATE TABLE "geofence_groups" (
    "id"         uuid NOT NULL DEFAULT gen_random_uuid(),
    "name"       text NOT NULL,
    "created_at" timestamptz(3) NOT NULL DEFAULT now(),
    "updated_at" timestamptz(3) NOT NULL,
    CONSTRAINT "geofence_groups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "geofence_groups_name_key" ON "geofence_groups" ("name");

ALTER TABLE "geofences" ADD COLUMN "group_id" uuid;
ALTER TABLE "geofences"
    ADD CONSTRAINT "geofences_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "geofence_groups" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "geofences_group_id_idx" ON "geofences" ("group_id");
