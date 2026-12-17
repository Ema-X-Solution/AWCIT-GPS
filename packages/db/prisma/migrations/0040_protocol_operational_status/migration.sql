-- Whether a protocol is switched on for the fleet, kept apart from what the repository says it is.
--
-- `protocols.lifecycle` is a claim about the code: catalogued, enabled, tested, verified. It comes
-- from the manifest files and the release writes it. This column is a decision about operations:
-- `active` means devices of this protocol may register and report today, `suspended` means they may
-- not, whoever asks. A release must never overwrite it, and an operator must never be able to change
-- the decoder, the route or the port with it.
-- The default is `suspended`: a protocol that arrives with a release is a definition, not a decision,
-- and nothing may start receiving devices because a row was inserted. The two protocols this
-- deployment already runs are switched on explicitly below, so an upgrade changes nothing for them.
ALTER TABLE protocols ADD COLUMN IF NOT EXISTS operational_status text NOT NULL DEFAULT 'suspended';
ALTER TABLE protocols DROP CONSTRAINT IF EXISTS protocols_operational_status_check;
ALTER TABLE protocols ADD CONSTRAINT protocols_operational_status_check
  CHECK (operational_status IN ('active', 'suspended'));
ALTER TABLE protocols ADD COLUMN IF NOT EXISTS status_reason text;
ALTER TABLE protocols ADD COLUMN IF NOT EXISTS status_changed_at timestamptz(3);
ALTER TABLE protocols ADD COLUMN IF NOT EXISTS status_changed_by uuid;

-- Every change, who made it and why. A switch that silently flips is indistinguishable from a bug
-- three months later, and this table is what makes the two different.
CREATE TABLE IF NOT EXISTS protocol_status_audit (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  protocol_id  text NOT NULL,
  from_status  text,
  to_status    text NOT NULL,
  reason       text,
  actor_id     uuid,
  actor_email  text,
  created_at   timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS protocol_status_audit_protocol_id_created_at_idx ON protocol_status_audit (protocol_id, created_at);

-- The protocols that were live before this column existed. Named one by one rather than "everything
-- currently registered", so a database that already holds a hundred catalogued rows does not switch
-- them all on with this migration.
UPDATE protocols SET operational_status = 'active', status_changed_at = now()
 WHERE id IN ('teltonika', 'gt06')
   AND operational_status = 'suspended'
   AND status_changed_at IS NULL;
