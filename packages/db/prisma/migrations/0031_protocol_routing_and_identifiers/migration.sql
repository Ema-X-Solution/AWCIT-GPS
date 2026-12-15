-- Protocol routing, the protocol catalog, and device identifiers.
--
-- Nothing here changes how a device is read: `route` defaults to 'direct' for the rows that already
-- exist, and the classifier that decides which existing rows are really gateway devices is a separate
-- step that runs before any flag is turned on. No position, device or receipt row is rewritten.

-- How a device reaches us: our own listener, or Traccar forwarding to us.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS route text NOT NULL DEFAULT 'direct';
ALTER TABLE devices DROP CONSTRAINT IF EXISTS devices_route_check;
ALTER TABLE devices ADD CONSTRAINT devices_route_check CHECK (route IN ('direct', 'gateway'));

-- What Traccar calls the device, next to the id it gave it, so a mapping can be checked rather than
-- trusted: a traccar_device_id with no matching uniqueId is a mapping to question.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS traccar_unique_id text;

-- Two devices must never claim one Traccar device. The old mapping was written from whatever the
-- forwarder said, with no uniqueness at all.
CREATE UNIQUE INDEX IF NOT EXISTS devices_traccar_device_id_key
  ON devices (traccar_device_id) WHERE traccar_device_id IS NOT NULL;

-- The two jobs that ask for gateway devices filter on this pair.
CREATE INDEX IF NOT EXISTS devices_route_enabled_idx ON devices (route, enabled);

-- The protocol registry as a projection of packages/protocols.
CREATE TABLE IF NOT EXISTS protocols (
  id              text PRIMARY KEY,
  name            text NOT NULL,
  manufacturer    text NOT NULL,
  decoder         text NOT NULL CHECK (decoder IN ('awcit-ingest', 'traccar')),
  default_route   text NOT NULL CHECK (default_route IN ('direct', 'gateway')),
  listener_kind   text NOT NULL CHECK (listener_kind IN ('tcp', 'traccar')),
  listener_port   integer NOT NULL,
  listener_public boolean NOT NULL,
  identifier_type text NOT NULL,
  registry_hash   text NOT NULL,
  synced_at       timestamptz(3) NOT NULL DEFAULT now()
);

-- The manufacturer and model catalog. Adding a model never needs a writer change: it is data.
CREATE TABLE IF NOT EXISTS device_models (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  protocol_id  text NOT NULL REFERENCES protocols (id) ON DELETE CASCADE,
  manufacturer text NOT NULL,
  model        text NOT NULL,
  notes        text,
  created_at   timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (protocol_id, manufacturer, model)
);

ALTER TABLE devices ADD COLUMN IF NOT EXISTS model_id uuid
  REFERENCES device_models (id) ON DELETE SET NULL;

-- Every identifier a device answers to. `value` is the identifier exactly as the device sends it and
-- keeps its leading zeros; `normalized` is the comparison key. A retired identifier stays on the row
-- as history, which is why the uniqueness is partial.
CREATE TABLE IF NOT EXISTS device_identifiers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id  uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
  type       text NOT NULL,
  value      text NOT NULL,
  normalized text NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  retired_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS device_identifiers_live_key
  ON device_identifiers (type, normalized) WHERE retired_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS device_identifiers_primary_key
  ON device_identifiers (device_id, type) WHERE retired_at IS NULL AND is_primary;
CREATE INDEX IF NOT EXISTS device_identifiers_device_idx ON device_identifiers (device_id);

-- Backfill: every device's imei becomes its primary identifier, stored exactly as it is today and
-- normalized by the same rule the registry uses for its protocol (digits only, leading zeros kept).
INSERT INTO device_identifiers (device_id, type, value, normalized, is_primary)
SELECT d.id, 'imei', d.imei, regexp_replace(d.imei, '[^0-9]', '', 'g'), true
FROM devices d
WHERE NOT EXISTS (
  SELECT 1 FROM device_identifiers i
  WHERE i.device_id = d.id AND i.type = 'imei' AND i.retired_at IS NULL
);
