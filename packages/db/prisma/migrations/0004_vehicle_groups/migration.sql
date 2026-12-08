-- Real vehicle groups (مجموعة واحدة لكل سيارة) and per-user screen settings.
-- Replaces the free-text "vehicles.group_name": its values are carried over into
-- "vehicle_groups" and then the column is dropped. The drop is guarded: if the
-- backfill did not carry every name over, the migration fails instead of losing it.

CREATE TABLE "vehicle_groups" (
    "id"         uuid NOT NULL DEFAULT gen_random_uuid(),
    "name"       text NOT NULL,
    "created_at" timestamptz(3) NOT NULL DEFAULT now(),
    "updated_at" timestamptz(3) NOT NULL,
    CONSTRAINT "vehicle_groups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "vehicle_groups_name_key" ON "vehicle_groups" ("name");

CREATE TABLE "user_preferences" (
    "user_id"        uuid NOT NULL,
    "vehicles_table" jsonb NOT NULL DEFAULT '{}',
    "updated_at"     timestamptz(3) NOT NULL,
    CONSTRAINT "user_preferences_pkey" PRIMARY KEY ("user_id")
);
ALTER TABLE "user_preferences"
    ADD CONSTRAINT "user_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "vehicles" ADD COLUMN "group_id" uuid;
ALTER TABLE "vehicles"
    ADD CONSTRAINT "vehicles_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "vehicle_groups" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "vehicles_group_id_idx" ON "vehicles" ("group_id");
CREATE INDEX "vehicles_last_position_at_idx" ON "vehicles" ("last_position_at");

-- One group per distinct name typed in the dialog: trimmed, inner spaces collapsed,
-- compared without case. A name repeated with different spacing or case makes one group.
INSERT INTO "vehicle_groups" ("name", "updated_at")
SELECT DISTINCT ON (lower(regexp_replace(btrim("group_name"), '\s+', ' ', 'g')))
       regexp_replace(btrim("group_name"), '\s+', ' ', 'g'),
       now()
FROM "vehicles"
WHERE "group_name" IS NOT NULL AND btrim("group_name") <> ''
ORDER BY lower(regexp_replace(btrim("group_name"), '\s+', ' ', 'g')), "id"
ON CONFLICT ("name") DO NOTHING;

UPDATE "vehicles" v
SET "group_id" = g."id"
FROM "vehicle_groups" g
WHERE v."group_name" IS NOT NULL
  AND btrim(v."group_name") <> ''
  AND lower(regexp_replace(btrim(v."group_name"), '\s+', ' ', 'g')) = lower(g."name");

DO $$
DECLARE named int;
DECLARE linked int;
BEGIN
    SELECT count(*) INTO named FROM "vehicles" WHERE "group_name" IS NOT NULL AND btrim("group_name") <> '';
    SELECT count(*) INTO linked FROM "vehicles" WHERE "group_id" IS NOT NULL;
    IF named <> linked THEN
        RAISE EXCEPTION 'vehicle_groups backfill lost names: % vehicles had a group_name, % are linked', named, linked;
    END IF;
END $$;

ALTER TABLE "vehicles" DROP COLUMN "group_name";
