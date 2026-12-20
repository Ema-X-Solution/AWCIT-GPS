-- The trail behind the arrow is measured in kilometres now, not in a count of points.
ALTER TABLE "vehicles" ADD COLUMN "trail_distance_km" DOUBLE PRECISION DEFAULT 2;
