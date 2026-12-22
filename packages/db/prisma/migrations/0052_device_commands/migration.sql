-- One row per command an operator sent to a device, and what became of it.
--
-- The log on the screen is this table, not Traccar's. Traccar keeps the queue of commands waiting for a
-- device (`tc_commands_queue`) and the event that says one went out, and both live in its own database,
-- which is a cache we are allowed to lose: it is replaced when Traccar is reinstalled, and its buffer is
-- only kept for days. What AWCIT owes the operator is a durable answer to «who asked for what, on which
-- device, when, and what did the gateway say» - that answer has to survive Traccar.
--
-- `status` is one of four:
--   sent       Traccar had a live session for the device and wrote the command to it (HTTP 200).
--   queued     the device was not connected, so Traccar holds the command and sends it on the device's
--              next connection (HTTP 202). `queued_command_id` is the id of the row in Traccar's queue.
--   delivered  Traccar reported that a queued command went out (its `queuedCommandSent` event).
--   failed     Traccar refused, could not be reached, or there is no Traccar device to send to.
--
-- `attempts` counts the calls made to the gateway for this command, and `traccar_response` keeps what it
-- answered in one line: an HTTP status and the class of the refusal, never a stack trace.
--
-- Additive only: nothing existing is read, rewritten or dropped. Rollback is dropping this table.
CREATE TABLE IF NOT EXISTS device_commands (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id         uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  -- `custom` (free text) or `photo` (the camera request). Video and scheduled kinds are not built.
  kind              text NOT NULL,
  -- What travels on the wire, exactly as Traccar's Teltonika encoder will put it in codec 12.
  payload           text NOT NULL,
  -- `gprs` today. The column exists so an SMS row could never be mistaken for a GPRS one.
  channel           text NOT NULL DEFAULT 'gprs',
  status            text NOT NULL,
  attempts          integer NOT NULL DEFAULT 0,
  -- Traccar's id for a queued command, which its delivery event carries. Null for an immediate send.
  queued_command_id bigint,
  traccar_response  text,
  -- Who sent it. The row and its time stay when the account goes; the address is kept beside the id so
  -- the log still reads after a deletion.
  created_by_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by_email  text,
  created_at        timestamptz(3) NOT NULL DEFAULT now(),
  updated_at        timestamptz(3) NOT NULL DEFAULT now()
);

-- The log is read newest first, and can be narrowed to one device. The name is the one the datamodel
-- gives this index (`map:` on it), so a fresh database built from these migrations and the datamodel
-- describe the same index and `prisma migrate diff` sees no drift.
CREATE INDEX IF NOT EXISTS device_commands_device_id_created_at_idx
  ON device_commands(device_id, created_at DESC);

-- The reconciler asks for the commands still waiting for a device. A plain index rather than a partial
-- one: a partial index cannot be expressed in the datamodel, and an index the schema does not know
-- about is drift. `status` leads, so the waiting rows are still found without reading the rest.
CREATE INDEX IF NOT EXISTS device_commands_status_created_at_idx
  ON device_commands(status, created_at DESC);
