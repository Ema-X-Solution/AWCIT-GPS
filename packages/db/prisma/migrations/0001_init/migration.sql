-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('admin', 'viewer');

-- CreateEnum
CREATE TYPE "AlertType" AS ENUM ('overspeed', 'geofence_enter', 'geofence_exit');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'viewer',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "plate" TEXT,
    "type" TEXT,
    "speed_limit_kmh" INTEGER NOT NULL DEFAULT 100,
    "last_lat" DOUBLE PRECISION,
    "last_lon" DOUBLE PRECISION,
    "last_speed_kmh" DOUBLE PRECISION,
    "last_heading" INTEGER,
    "last_position_at" TIMESTAMPTZ(3),
    "ignition" BOOLEAN,
    "last_attributes" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "imei" TEXT NOT NULL,
    "model" TEXT,
    "protocol" TEXT NOT NULL DEFAULT 'teltonika',
    "vehicle_id" UUID,
    "last_seen_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "positions" (
    "device_id" UUID NOT NULL,
    "vehicle_id" UUID,
    "ts" TIMESTAMPTZ(3) NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lon" DOUBLE PRECISION NOT NULL,
    "speed_kmh" DOUBLE PRECISION NOT NULL,
    "heading" INTEGER NOT NULL,
    "altitude" DOUBLE PRECISION NOT NULL,
    "satellites" INTEGER NOT NULL,
    "gps_valid" BOOLEAN NOT NULL,
    "attributes" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "positions_pkey" PRIMARY KEY ("device_id","ts")
) PARTITION BY RANGE ("ts");

-- CreateTable
CREATE TABLE "trips" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "start_lat" DOUBLE PRECISION NOT NULL,
    "start_lon" DOUBLE PRECISION NOT NULL,
    "end_lat" DOUBLE PRECISION,
    "end_lon" DOUBLE PRECISION,
    "distance_m" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_speed_kmh" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "last_moving_at" TIMESTAMPTZ(3),

    CONSTRAINT "trips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "geofences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "shape" TEXT NOT NULL DEFAULT 'circle',
    "center_lat" DOUBLE PRECISION,
    "center_lon" DOUBLE PRECISION,
    "radius_m" DOUBLE PRECISION,
    "polygon" JSONB,
    "alert_on_enter" BOOLEAN NOT NULL DEFAULT true,
    "alert_on_exit" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "geofences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "geofence_vehicles" (
    "geofence_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "inside" BOOLEAN,

    CONSTRAINT "geofence_vehicles_pkey" PRIMARY KEY ("geofence_id","vehicle_id")
);

-- CreateTable
CREATE TABLE "alerts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "type" "AlertType" NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "geofence_id" UUID,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "lat" DOUBLE PRECISION,
    "lon" DOUBLE PRECISION,
    "data" JSONB,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raw_packets" (
    "id" BIGSERIAL NOT NULL,
    "imei" TEXT,
    "hex" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "raw_packets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "devices_imei_key" ON "devices"("imei");

-- CreateIndex
CREATE INDEX "devices_vehicle_id_idx" ON "devices"("vehicle_id");

-- CreateIndex
CREATE INDEX "positions_vehicle_id_ts_idx" ON "positions"("vehicle_id", "ts" DESC);

-- CreateIndex
CREATE INDEX "trips_vehicle_id_started_at_idx" ON "trips"("vehicle_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "alerts_created_at_idx" ON "alerts"("created_at" DESC);

-- CreateIndex
CREATE INDEX "alerts_vehicle_id_created_at_idx" ON "alerts"("vehicle_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "raw_packets_received_at_idx" ON "raw_packets"("received_at");

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trips" ADD CONSTRAINT "trips_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "geofence_vehicles" ADD CONSTRAINT "geofence_vehicles_geofence_id_fkey" FOREIGN KEY ("geofence_id") REFERENCES "geofences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "geofence_vehicles" ADD CONSTRAINT "geofence_vehicles_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Monthly partitions for positions. Rows outside any month go to the default partition.
CREATE TABLE "positions_default" PARTITION OF "positions" DEFAULT;

CREATE OR REPLACE FUNCTION ensure_position_partitions(months_ahead int DEFAULT 2)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  m date;
  i int;
BEGIN
  FOR i IN -1..months_ahead LOOP
    m := date_trunc('month', now() AT TIME ZONE 'UTC')::date + make_interval(months => i)::interval;
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'positions_' || to_char(m, 'YYYY_MM')) THEN
      BEGIN
        EXECUTE format(
          'CREATE TABLE %I PARTITION OF positions FOR VALUES FROM (%L) TO (%L)',
          'positions_' || to_char(m, 'YYYY_MM'),
          m::timestamptz AT TIME ZONE 'UTC',
          (m + interval '1 month')::timestamptz AT TIME ZONE 'UTC'
        );
      EXCEPTION WHEN others THEN
        -- The default partition may hold rows for this month (late device data); skip, do not fail.
        RAISE NOTICE 'partition % not created: %', m, SQLERRM;
      END;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION drop_expired_positions(retention_months int)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r record;
  cutoff date := date_trunc('month', now() AT TIME ZONE 'UTC')::date - make_interval(months => retention_months)::interval;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c
    JOIN pg_inherits i ON i.inhrelid = c.oid
    JOIN pg_class p ON p.oid = i.inhparent AND p.relname = 'positions'
    WHERE c.relname ~ '^positions_[0-9]{4}_[0-9]{2}$'
  LOOP
    IF to_date(substring(r.relname from 11), 'YYYY_MM') < cutoff THEN
      EXECUTE format('DROP TABLE %I', r.relname);
    END IF;
  END LOOP;
  DELETE FROM positions_default WHERE ts < now() - make_interval(months => retention_months);
END $$;

SELECT ensure_position_partitions(2);
