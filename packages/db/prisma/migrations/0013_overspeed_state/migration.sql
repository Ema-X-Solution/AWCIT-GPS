-- The overspeed episode in progress per vehicle, moved out of the ingest process's memory: a
-- restart (or a second ingest instance) used to forget the "already alerted" flag and raise the
-- same alert again.
CREATE TABLE "overspeed_state" (
    "vehicle_id" UUID NOT NULL,
    "over_since" TIMESTAMPTZ(3),
    "alerted" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "overspeed_state_pkey" PRIMARY KEY ("vehicle_id")
);

ALTER TABLE "overspeed_state" ADD CONSTRAINT "overspeed_state_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
