-- The alert rules engine: what a rule remembers between positions, one alert per (vehicle, rule,
-- position), and the change signal that reaches the ingest.
--
-- Migration 0058 added the rules themselves. Nothing evaluated them: the ingest raised two fixed checks
-- and the rules were stored, listed and switched on without ever firing. This migration adds the three
-- pieces the evaluation needs, and nothing else.
--
-- Additive except for one index swap on `alerts`, which replaces a constraint with two partial unique
-- indexes over the same rows: every existing alert keeps its identity, because a row with a null
-- rule_id is unique on (vehicle, type, occurred_at) exactly as before. Rollback is the reverse: drop the
-- two indexes, restore the constraint (safe, the partial one over null rule_ids is stricter), then drop
-- the table, the triggers and the function.

-- What one rule remembers about one vehicle: the episode it is timing, the zones it last saw the vehicle
-- inside, the ignition bit it last saw. In the database, not in the ingest's memory, so a restart or a
-- second ingest instance continues the same episode instead of raising the same alert again - the same
-- reasoning that keeps the overspeed episode in `overspeed_state`.
CREATE TABLE "alert_rule_state" (
    "vehicle_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "state" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "alert_rule_state_pkey" PRIMARY KEY ("vehicle_id","rule_id")
);

-- Deleting a rule or a vehicle takes its episodes with it: a rule that no longer exists has nothing to
-- continue, and a re-created vehicle must not inherit an episode from a car that is gone.
ALTER TABLE "alert_rule_state" ADD CONSTRAINT "alert_rule_state_vehicle_id_fkey"
    FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alert_rule_state" ADD CONSTRAINT "alert_rule_state_rule_id_fkey"
    FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "alert_rule_state_rule_id_idx" ON "alert_rule_state"("rule_id");

-- One alert per (vehicle, rule, position).
--
-- Until now an alert was unique on (vehicle, type, occurred_at), which was right while a type could fire
-- at most once per position: the fixed overspeed check and the fixed zone check. With rules, two rules
-- of the same type can fire at the same position - a 90 km/h overspeed rule and a 120 km/h one, both
-- broken by the same reading - and the old key would silently drop the second alert. The rule is now
-- part of the identity.
--
-- Two partial indexes rather than one: a ruleless alert (the fixed checks, which stay until the rule
-- path replaces them) has a null rule_id, and PostgreSQL treats every null as distinct, so one plain
-- unique index over (vehicle, type, occurred_at, rule_id) would stop deduplicating the ruleless alerts
-- altogether.
DROP INDEX IF EXISTS "alerts_vehicle_type_occurred_key";
CREATE UNIQUE INDEX "alerts_vehicle_rule_position_key"
    ON "alerts" ("vehicle_id", "type", "occurred_at", "rule_id") WHERE "rule_id" IS NOT NULL;
CREATE UNIQUE INDEX "alerts_vehicle_type_occurred_key"
    ON "alerts" ("vehicle_id", "type", "occurred_at") WHERE "rule_id" IS NULL;

-- A rule change reaches the ingest at once.
--
-- The ingest keeps each vehicle's rules in memory for a short TTL, because it must not read the rules
-- table on the hot path. Without a signal, a rule the operator switches off would keep firing for the
-- rest of that TTL. The trigger raises one notification for any change to a rule, to the vehicles it
-- watches, or to the zones it watches, and the ingest clears its cache on it; the TTL remains as the
-- fallback for a listener that is down or reconnecting.
CREATE OR REPLACE FUNCTION notify_alert_rules_changed() RETURNS trigger AS $$
BEGIN
    PERFORM pg_notify('alert_rules_changed', '');
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER alert_rules_changed_rule
    AFTER INSERT OR UPDATE OR DELETE ON "alert_rules"
    FOR EACH STATEMENT EXECUTE FUNCTION notify_alert_rules_changed();

CREATE TRIGGER alert_rules_changed_devices
    AFTER INSERT OR UPDATE OR DELETE ON "alert_rule_devices"
    FOR EACH STATEMENT EXECUTE FUNCTION notify_alert_rules_changed();

CREATE TRIGGER alert_rules_changed_zones
    AFTER INSERT OR UPDATE OR DELETE ON "alert_rule_zones"
    FOR EACH STATEMENT EXECUTE FUNCTION notify_alert_rules_changed();
