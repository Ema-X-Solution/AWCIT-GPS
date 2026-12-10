-- Which account may see which vehicle. An admin sees the fleet; every other account sees only these.
CREATE TABLE "vehicle_access" (
    "vehicle_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_access_pkey" PRIMARY KEY ("vehicle_id","user_id")
);

CREATE INDEX "vehicle_access_user_id_idx" ON "vehicle_access"("user_id");

ALTER TABLE "vehicle_access" ADD CONSTRAINT "vehicle_access_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_access" ADD CONSTRAINT "vehicle_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
