-- Share links: one row per link a vehicle is shared with, with its own end date.
CREATE TABLE "vehicle_shares" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_shares_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vehicle_shares_token_key" ON "vehicle_shares"("token");
CREATE INDEX "vehicle_shares_vehicle_id_created_at_idx" ON "vehicle_shares"("vehicle_id", "created_at" DESC);

ALTER TABLE "vehicle_shares" ADD CONSTRAINT "vehicle_shares_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
