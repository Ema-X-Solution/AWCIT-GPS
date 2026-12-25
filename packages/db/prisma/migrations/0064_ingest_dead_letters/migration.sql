-- Dead letters for refused ingest data. The forward endpoint answers 200 for records it rejected
-- (deliberately, so Traccar does not retry a request that will never succeed); until now those
-- records left no trace beyond a counter. This table keeps each one with its reason and a bounded,
-- redacted payload copy, purged on the raw-packet retention schedule.
-- Additive only. Rollback is dropping the table; nothing reads it on the position path.
CREATE TABLE IF NOT EXISTS ingest_dead_letters (
  id bigserial PRIMARY KEY,
  source text NOT NULL,
  identifier text,
  reason text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ingest_dead_letters_received_at_idx ON ingest_dead_letters (received_at);
CREATE INDEX IF NOT EXISTS ingest_dead_letters_reason_received_at_idx ON ingest_dead_letters (reason, received_at);
