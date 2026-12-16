-- One active device per vehicle, enforced by the database rather than by a screen.
--
-- Two devices on one vehicle is not a display problem: their positions interleave into one vehicle's
-- history, and nothing downstream can tell which device a point came from. The screen filters, but a
-- screen is not a rule - two requests that arrive together both see a free vehicle and both write.
--
-- A partial unique index is the only version of this that a concurrent write cannot slip past. It
-- covers assigned devices only: a device with no vehicle is normal (registered, not installed yet),
-- and every such row may share the NULL.
--
-- Measured before writing this: the live database had 12 devices, 4 assigned, and no vehicle with more
-- than one device, so the index is created on data that already satisfies it.
CREATE UNIQUE INDEX IF NOT EXISTS devices_one_per_vehicle_idx
  ON devices (vehicle_id)
  WHERE vehicle_id IS NOT NULL;
