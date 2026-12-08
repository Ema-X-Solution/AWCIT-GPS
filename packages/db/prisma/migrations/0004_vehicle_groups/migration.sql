-- Vehicle groups (مجموعات): named sets of vehicles, many-to-many with "vehicles".
-- Additive only: no existing column is dropped or retyped. "vehicles.group_name"
-- stays as legacy free text so the current dialog keeps working.

CREATE TABLE "vehicle_groups" (
    "id"         uuid NOT NULL DEFAULT gen_random_uuid(),
    "name"       text NOT NULL,
    "created_at" timestamptz(3) NOT NULL DEFAULT now(),
    CONSTRAINT "vehicle_groups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "vehicle_groups_name_key" ON "vehicle_groups" ("name");

CREATE TABLE "group_vehicles" (
    "group_id"   uuid NOT NULL,
    "vehicle_id" uuid NOT NULL,
    CONSTRAINT "group_vehicles_pkey" PRIMARY KEY ("group_id", "vehicle_id")
);
CREATE INDEX "group_vehicles_vehicle_id_idx" ON "group_vehicles" ("vehicle_id");

ALTER TABLE "group_vehicles"
    ADD CONSTRAINT "group_vehicles_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "vehicle_groups" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "group_vehicles"
    ADD CONSTRAINT "group_vehicles_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: every distinct non-empty "vehicles.group_name" becomes a real group that holds
-- its vehicles, so names typed in the dialog before groups existed are not lost. Idempotent.
INSERT INTO "vehicle_groups" ("name")
SELECT DISTINCT btrim("group_name") FROM "vehicles"
WHERE "group_name" IS NOT NULL AND btrim("group_name") <> ''
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "group_vehicles" ("group_id", "vehicle_id")
SELECT g."id", v."id"
FROM "vehicles" v
JOIN "vehicle_groups" g ON g."name" = btrim(v."group_name")
ON CONFLICT DO NOTHING;
