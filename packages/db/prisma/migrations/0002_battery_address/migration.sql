-- Phase D: device battery level and cached reverse-geocoded address. Additive only.

ALTER TABLE "vehicles"
  ADD COLUMN "last_address" TEXT,
  ADD COLUMN "last_address_at" TIMESTAMPTZ(3);

-- Reverse-geocode results keyed by rounded "lat,lon" (~111 m), so repeat
-- positions and nearby vehicles share one lookup and the provider stays
-- well under its rate limit.
CREATE TABLE "geocode_cache" (
  "key" TEXT NOT NULL,
  "lat" DOUBLE PRECISION NOT NULL,
  "lon" DOUBLE PRECISION NOT NULL,
  "display_name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

  CONSTRAINT "geocode_cache_pkey" PRIMARY KEY ("key")
);
