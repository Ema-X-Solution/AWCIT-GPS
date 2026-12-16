-- `device_models` becomes the published device catalog, not only the models a person curated.
--
-- The table began as a short list of models written down by hand per protocol (packages/protocols
-- overlay.ts). It now also carries Traccar's published device list, one row per published device
-- name. Three facts the curated rows never needed have to be stored as they are instead of guessed:
--
--   * the manufacturer is not in the published list for most rows, so the column can be empty;
--   * 24 published rows name a group ("clones", "relay") and no protocol, so the link can be empty;
--   * the same published name can belong to more than one protocol ("Concox GT02" is published as a
--     gt02 device and as a gt06 one), so a row's identity is the name *and* the protocol.
--
-- Nothing is deleted and no existing row is rewritten: the six curated rows keep their protocol,
-- their manufacturer and their notes, and gain a display name and a catalog key computed from them.

ALTER TABLE device_models ADD COLUMN IF NOT EXISTS display_name text;
UPDATE device_models
   SET display_name = btrim(coalesce(manufacturer || ' ', '') || model)
 WHERE display_name IS NULL;
ALTER TABLE device_models ALTER COLUMN display_name SET NOT NULL;

-- An empty manufacturer means "not established", which is a different fact from a guess. A device
-- whose brand nobody has written down is still a device we must show.
ALTER TABLE device_models ALTER COLUMN manufacturer DROP NOT NULL;

-- An empty protocol is the 24 published rows that name a group rather than a protocol. Such a row is
-- visible in the catalog and can never be registered, which is exactly what its state should be.
ALTER TABLE device_models ALTER COLUMN protocol_id DROP NOT NULL;

-- Where the row came from. `overlay` is a model a person wrote down in packages/protocols;
-- `traccar-devices` is a row parsed from the published device list (docs/protocols/traccar-devices.tsv).
ALTER TABLE device_models ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'overlay';
ALTER TABLE device_models DROP CONSTRAINT IF EXISTS device_models_source_check;
ALTER TABLE device_models ADD CONSTRAINT device_models_source_check
  CHECK (source IN ('overlay', 'traccar-devices'));
ALTER TABLE device_models ADD COLUMN IF NOT EXISTS source_url text;

-- The row's identity: the display name lower-cased and space-normalized, plus the protocol it was
-- published under (empty when it names none). The import upserts on it, so running the import twice
-- changes nothing the second time, and a renamed row is a new row rather than a silent rewrite of
-- the old one. The index is an expression-free unique index so Prisma can see it as a model key.
ALTER TABLE device_models ADD COLUMN IF NOT EXISTS catalog_key text;
UPDATE device_models
   SET catalog_key = lower(regexp_replace(display_name, '\s+', ' ', 'g')) || '|' || coalesce(protocol_id, '')
 WHERE catalog_key IS NULL;
ALTER TABLE device_models ALTER COLUMN catalog_key SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS device_models_catalog_key_key ON device_models (catalog_key);

-- The activation screen lists and searches 2 200 rows: an ordered listing by name, and a filter by
-- protocol. The lower-cased name index is an expression index, which Prisma cannot express in the
-- datamodel, so it lives here only (same as the partial index in 0032).
CREATE INDEX IF NOT EXISTS device_models_display_name_lower_idx ON device_models (lower(display_name));
CREATE INDEX IF NOT EXISTS device_models_protocol_idx ON device_models (protocol_id);
