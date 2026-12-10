-- The overspeed episode lives in the database so a restart does not alert the same episode twice.
CREATE TABLE "overspeed_state" (
    "vehicle_id" UUID NOT NULL,
    "over_since" TIMESTAMPTZ(3),
    "alerted" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "overspeed_state_pkey" PRIMARY KEY ("vehicle_id")
);

ALTER TABLE "overspeed_state" ADD CONSTRAINT "overspeed_state_vehicle_id_fkey"
    FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
