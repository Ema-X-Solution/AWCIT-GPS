-- Two devices must never claim one Traccar device, by either name.
--
-- `devices_traccar_device_id_key` (0031) already stops two rows sharing an id. This adds the same rule
-- for the identifier Traccar calls the device, so a mapping is unique whichever half of it is written
-- first, and an identifier cannot be paired with two of our devices.
--
-- Partial on purpose: NULL means "not paired yet", which is the normal state of a device that has
-- never been through the gateway, and many rows carry it.
CREATE UNIQUE INDEX IF NOT EXISTS devices_traccar_unique_id_key
  ON devices (traccar_unique_id) WHERE traccar_unique_id IS NOT NULL;

-- The ingest looks a device up by the identifier a packet or a forwarded record carries, comparing
-- against the normalized key. This is the index that lookup uses.
CREATE INDEX IF NOT EXISTS device_identifiers_normalized_idx
  ON device_identifiers (normalized) WHERE retired_at IS NULL;
