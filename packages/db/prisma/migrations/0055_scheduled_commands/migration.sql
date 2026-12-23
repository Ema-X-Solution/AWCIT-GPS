-- «إضافة الجدول الزمني»: a command an operator schedules, and when it should go.
--
-- The command is frozen on the row (kind, text, side, queue_when_offline): a schedule that read its text
-- from a template could send something the operator never saw. `run_at` is the next due time; a repeating
-- schedule moves it forward after each send, a one-off keeps the time it ran.
--
-- `status` is pending / running / sent / failed / cancelled. `running` is the claim one api instance takes
-- before it sends, so the blue and green containers cannot both send the same schedule.
--
-- Additive only. Rollback is dropping the two tables.
CREATE TABLE IF NOT EXISTS scheduled_commands (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind               text NOT NULL,
  text               text,
  side               text,
  channel            text NOT NULL DEFAULT 'gprs',
  queue_when_offline boolean NOT NULL DEFAULT true,
  run_at             timestamptz(3) NOT NULL,
  recurrence         text NOT NULL DEFAULT 'once',
  status             text NOT NULL DEFAULT 'pending',
  last_run_at        timestamptz(3),
  last_error         text,
  created_by_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by_email   text,
  created_at         timestamptz(3) NOT NULL DEFAULT now(),
  updated_at         timestamptz(3) NOT NULL DEFAULT now()
);

-- The runner asks one question, over and over: which pending rows are due?
CREATE INDEX IF NOT EXISTS scheduled_commands_due_idx ON scheduled_commands(status, run_at);

CREATE TABLE IF NOT EXISTS scheduled_command_devices (
  scheduled_id uuid NOT NULL REFERENCES scheduled_commands(id) ON DELETE CASCADE,
  device_id    uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  PRIMARY KEY (scheduled_id, device_id)
);

CREATE INDEX IF NOT EXISTS scheduled_command_devices_device_idx ON scheduled_command_devices(device_id);
