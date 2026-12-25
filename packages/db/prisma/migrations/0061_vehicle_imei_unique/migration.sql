-- One tracker, one car.
--
-- `vehicles.electron_unit_id` is the IMEI the vehicle carries (migration 0028 added the column, and
-- the vehicle form has written it since the activation screen stopped asking for one). Nothing made
-- it unique, so two cars could be saved under the same number, and both then claimed the same device.
--
-- The index is partial and compares the trimmed value: a blank string is not an identifier, and a
-- row without one must stay allowed. btrim() rather than lower() because an IMEI is digits and a
-- serial keeps its case; the comparison only drops the whitespace a paste carries in.
CREATE UNIQUE INDEX IF NOT EXISTS vehicles_electron_unit_id_key
  ON vehicles (btrim(electron_unit_id))
  WHERE electron_unit_id IS NOT NULL AND btrim(electron_unit_id) <> '';
