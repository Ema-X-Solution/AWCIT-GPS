-- «قوالب جي بي آر إس»: a saved command text an operator can pick instead of typing it again.
--
-- A template is a title, the text it sends, and who it is for: the whole fleet (`all`) or a chosen set of
-- devices (`devices`). The set is a table of its own rather than an array column, so a device that is
-- deleted takes its row with it and nothing points at a device that no longer exists.
--
-- Additive only. Rollback is dropping the two tables.
CREATE TABLE IF NOT EXISTS gprs_templates (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The reference does not require a title, and neither do we: an operator who only wants the text can
  -- leave it empty, and the list shows the message's first line instead.
  title            text,
  -- `all` or `devices`. Stored, not derived from the rows below: an empty device set on an `all`
  -- template is a different thing from an empty device set somebody forgot to fill.
  scope            text NOT NULL DEFAULT 'all',
  message          text NOT NULL,
  created_by_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by_email text,
  created_at       timestamptz(3) NOT NULL DEFAULT now(),
  updated_at       timestamptz(3) NOT NULL DEFAULT now()
);

-- The list is read newest first.
CREATE INDEX IF NOT EXISTS gprs_templates_created_at_idx ON gprs_templates(created_at DESC);

CREATE TABLE IF NOT EXISTS gprs_template_devices (
  template_id uuid NOT NULL REFERENCES gprs_templates(id) ON DELETE CASCADE,
  device_id   uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  PRIMARY KEY (template_id, device_id)
);

-- The second index is the one a device deletion uses to find the rows it must take with it.
CREATE INDEX IF NOT EXISTS gprs_template_devices_device_id_idx ON gprs_template_devices(device_id);
