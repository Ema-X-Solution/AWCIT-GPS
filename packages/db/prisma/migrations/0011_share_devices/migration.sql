-- A share link now covers a set of vehicles and a set of geofences, the way the platform's share
-- form does. The single vehicle_id column moves into a join table, so existing links keep working.
CREATE TABLE "vehicle_share_devices" (
    "share_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    CONSTRAINT "vehicle_share_devices_pkey" PRIMARY KEY ("share_id","vehicle_id")
);

CREATE TABLE "vehicle_share_geofences" (
    "share_id" UUID NOT NULL,
    "geofence_id" UUID NOT NULL,
    CONSTRAINT "vehicle_share_geofences_pkey" PRIMARY KEY ("share_id","geofence_id")
);

INSERT INTO "vehicle_share_devices" ("share_id", "vehicle_id")
SELECT "id", "vehicle_id" FROM "vehicle_shares";

CREATE INDEX "vehicle_share_devices_vehicle_id_idx" ON "vehicle_share_devices"("vehicle_id");
CREATE INDEX "vehicle_share_geofences_geofence_id_idx" ON "vehicle_share_geofences"("geofence_id");
CREATE INDEX "vehicle_shares_created_at_idx" ON "vehicle_shares"("created_at" DESC);

ALTER TABLE "vehicle_share_devices" ADD CONSTRAINT "vehicle_share_devices_share_id_fkey" FOREIGN KEY ("share_id") REFERENCES "vehicle_shares"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_share_devices" ADD CONSTRAINT "vehicle_share_devices_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_share_geofences" ADD CONSTRAINT "vehicle_share_geofences_share_id_fkey" FOREIGN KEY ("share_id") REFERENCES "vehicle_shares"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_share_geofences" ADD CONSTRAINT "vehicle_share_geofences_geofence_id_fkey" FOREIGN KEY ("geofence_id") REFERENCES "geofences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP INDEX "vehicle_shares_vehicle_id_created_at_idx";
ALTER TABLE "vehicle_shares" DROP COLUMN "vehicle_id";
