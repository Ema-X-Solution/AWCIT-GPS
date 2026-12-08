-- The platform's zone fields: a colour, an eye, an optional speed limit, and the polygon shape as the default.
ALTER TABLE "geofences" ADD COLUMN "color" TEXT NOT NULL DEFAULT '#7d7d7d';
ALTER TABLE "geofences" ADD COLUMN "visible" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "geofences" ADD COLUMN "speed_limit_kmh" INTEGER;
ALTER TABLE "geofences" ADD COLUMN "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now();
ALTER TABLE "geofences" ALTER COLUMN "shape" SET DEFAULT 'polygon';
