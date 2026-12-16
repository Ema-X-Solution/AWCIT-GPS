-- The four states a protocol can be in, and the facts the catalog now carries.
--
-- `protocols` is a projection of packages/protocols, so these columns add information to rows that
-- already exist; nothing about a device, a position or a receipt changes, and no row is rewritten.
--
-- The default for existing rows is 'enabled', not 'catalogued', and that is deliberate: the two rows
-- that exist today (teltonika, gt06) are the two protocols a device can be registered with, and a
-- deployment that runs this migration before anyone runs the sync must not refuse to create a device
-- in the meantime. Every row the sync writes from now on states its own lifecycle explicitly.
ALTER TABLE protocols ADD COLUMN IF NOT EXISTS lifecycle text NOT NULL DEFAULT 'enabled';
ALTER TABLE protocols DROP CONSTRAINT IF EXISTS protocols_lifecycle_check;
ALTER TABLE protocols ADD CONSTRAINT protocols_lifecycle_check
  CHECK (lifecycle IN ('catalogued', 'enabled', 'tested', 'verified'));

-- The sockets Traccar says the protocol can use ('tcp', 'udp', 'http', 'outbound'), comma separated.
-- Empty means the row predates the catalog; the sync fills it.
ALTER TABLE protocols ADD COLUMN IF NOT EXISTS transports text NOT NULL DEFAULT '';

-- Traccar's own default port for the protocol, which is not always the port we listen on: 5027 is
-- ours for teltonika, and Traccar's own teltonika row is DISABLED because of it.
ALTER TABLE protocols ADD COLUMN IF NOT EXISTS default_port integer NOT NULL DEFAULT 0;

-- The command types the protocol accepts, named the way Traccar's API names them:
-- {"data": ["engineStop", ...], "text": []}. Empty for the 212 protocols that accept none.
ALTER TABLE protocols ADD COLUMN IF NOT EXISTS commands jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Whether a person has written down the facts this entry needs (overlay.ts). A row with no overlay
-- cannot leave 'catalogued'.
ALTER TABLE protocols ADD COLUMN IF NOT EXISTS has_overlay boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS protocols_lifecycle_idx ON protocols (lifecycle);
