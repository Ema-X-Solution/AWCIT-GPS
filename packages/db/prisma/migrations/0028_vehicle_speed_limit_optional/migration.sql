-- A vehicle may have no speed limit.
--
-- The column was NOT NULL DEFAULT 100, which meant two things nobody asked for: every vehicle
-- silently carried a 100 km/h limit, and "no limit" could not be stored at all. A client that cleared
-- the field sent NULL, the column refused it, and the request ended as a 500 instead of an answer.
--
-- NULL now means what it says, and the overspeed rule is skipped for a vehicle that has none. The
-- default goes with it, so a new vehicle no longer arrives with a limit its owner never chose.
--
-- Safe to run on a table with rows: dropping NOT NULL and a default rewrites no row and takes no lock
-- beyond the brief catalog change.
ALTER TABLE "vehicles" ALTER COLUMN "speed_limit_kmh" DROP NOT NULL;
ALTER TABLE "vehicles" ALTER COLUMN "speed_limit_kmh" DROP DEFAULT;
