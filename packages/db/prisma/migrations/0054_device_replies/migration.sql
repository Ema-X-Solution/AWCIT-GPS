-- «رد الجهاز»: what a device answers after a command, kept beside the command that caused it.
--
-- A Teltonika answers a codec 12 command with a codec 12 frame whose payload is text (firmware,
-- settings, the getinfo block). Traccar decodes it into a position whose `result` attribute holds that
-- text and forwards it to us like any other record; until now our ingest refused it, because a record
-- without coordinates is not a position.
--
-- The reply is its own row rather than a column on the command: a device can answer twice, and an answer
-- can arrive when no command matches it at all. `command_id` is set when the reply is matched to the last
-- command the device was given; NULL means it arrived unmatched and is kept as it came.
--
-- Additive only: two nullable columns on `device_commands` and a new table. Rollback is dropping the
-- table and the two columns.
CREATE TABLE IF NOT EXISTS command_replies (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id      uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  -- The identifier the record arrived with, kept as text: a serial keeps its letters.
  imei           text,
  text           text NOT NULL,
  raw_attributes jsonb,
  received_at    timestamptz(3) NOT NULL DEFAULT now(),
  command_id     uuid REFERENCES device_commands(id) ON DELETE SET NULL,
  linked_at      timestamptz(3),
  created_at     timestamptz(3) NOT NULL DEFAULT now()
);

-- The log reads a device's replies newest first, and the linker looks at the newest unlinked ones.
CREATE INDEX IF NOT EXISTS command_replies_device_received_idx
  ON command_replies(device_id, received_at DESC);
CREATE INDEX IF NOT EXISTS command_replies_command_id_idx
  ON command_replies(command_id);

-- The command's own copy of the answer, so the log draws a command and its reply in one row without a
-- second query per row.
ALTER TABLE device_commands ADD COLUMN IF NOT EXISTS reply_text text;
ALTER TABLE device_commands ADD COLUMN IF NOT EXISTS reply_at timestamptz(3);
