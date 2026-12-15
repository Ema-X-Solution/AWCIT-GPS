-- Both times a record carries, kept apart.
--
-- Until now a row stored one instant, the fix time. The device time was hashed into the identity but
-- never stored, so a row whose device time differed from its fix time could not be explained later,
-- and an identity built on an assumed time could not be told apart from one built on a recorded one.
--
-- This adds the column and nothing else. It is nullable, no row is rewritten, and it is safe to run
-- before or after 0025: it touches no key and no constraint.
--
-- Who fills it, and the rule that follows from that:
--   - every write path sets it from the record it stores, so a new row always has one;
--   - the restore pass sets it where the time source is proven (a content proof knows both times);
--   - a row whose time source is not proven leaves it NULL: an unverified:v1 identity, or a
--     historical fingerprint that cannot be rebuilt. That is the whole point of the prefix: the row
--     says it does not know rather than guessing.
ALTER TABLE positions ADD COLUMN IF NOT EXISTS device_time timestamptz(3);

COMMENT ON COLUMN positions.device_time IS
  'The device time the record carried, as the identity hashed it. NULL when the time source is not proven: an unverified:v1 identity, or a historical fingerprint that cannot be rebuilt.';
