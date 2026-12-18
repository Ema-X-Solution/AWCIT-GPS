-- Condition 5: a worker that dies after the effect and before the marker must not produce the effect
-- twice. These two keys are what make the rules pass repeatable rather than merely retried.
--
-- A trip is keyed by the position it started at; an alert by the rule, the vehicle and the position
-- that fired it. Both are the natural identity of the thing itself, not a run identifier.

CREATE UNIQUE INDEX IF NOT EXISTS trips_vehicle_started_key
  ON trips (vehicle_id, started_at);

CREATE UNIQUE INDEX IF NOT EXISTS alerts_vehicle_type_occurred_key
  ON alerts (vehicle_id, type, occurred_at);
