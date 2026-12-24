-- «التنبيهات»: the alert rules an operator writes, and what an alert row carries once one fires.
--
-- Until now an alert had no rule behind it: the ingest raised overspeed and geofence crossings from
-- two fixed checks and the fleet's own settings, and the alerts table held nothing but the type and
-- where it happened. The platform AWCIT compares us with works the other way round: the operator
-- writes rules (a type, that type's parameters, the vehicles and zones it watches, a weekly grid and
-- the notification settings it carries), and an alert is what one of those rules produced. This
-- migration adds the rules, the two lists a rule points at, and the three columns an alert needs to
-- say which rule fired, what it said and how fast the vehicle was.
--
-- Additive only. No existing row is rewritten and no column changes type: the three columns added to
-- `alerts` are nullable, and the eighteen new type codes join the three that were already there, so an
-- alert written before this migration keeps exactly the meaning it had. Rollback is dropping the two
-- new tables and the three columns; the type codes cannot be removed from an enum, which is harmless
-- because nothing reads a code that no row carries.
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'stop_duration';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'offline_duration';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'move_duration';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'ignition_duration';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'idle_duration';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'ignition_change';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'movement_start';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'driver_change';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'driver_change_permission';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'fuel';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'geofence_both';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'custom_event';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'sos';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'distance';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'poi_stop_duration';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'poi_idle_duration';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'task_status';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'device_expiry';

-- One row per rule. `params` holds that type's own fields, validated against
-- packages/core/src/alert-rules.ts before it is written, so the columns here are the same for every
-- type and a new type is a code change, not a migration.
--
-- The notification columns are per rule, the way the platform asks for them in the rule's own form:
-- there is no global notifications page. A column that only makes sense with its switch is left null
-- while the switch is off, so "off" and "empty" are never confused.
CREATE TABLE IF NOT EXISTS alert_rules (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                   text NOT NULL,
  type                   "AlertType" NOT NULL,
  -- «فعال»: off keeps the rule and its history, and stops it firing.
  enabled                boolean NOT NULL DEFAULT true,
  params                 jsonb NOT NULL DEFAULT '{}',
  -- The weekly grid: seven days by eight three-hour slots, both from Sunday 00:00, plus the switch
  -- that says whether the grid applies at all. Off means the rule runs all the time.
  schedule_enabled       boolean NOT NULL DEFAULT false,
  schedule               jsonb,
  -- «الإخطارات»: the colour a marker and a row are drawn in, and the eight switches under it.
  color                  text NOT NULL DEFAULT '#000000',
  color_enabled          boolean NOT NULL DEFAULT true,
  notify_repeat_enabled  boolean NOT NULL DEFAULT false,
  notify_repeat_minutes  integer,
  -- `hint` or `beepbeep`.
  sound                  text NOT NULL DEFAULT 'hint',
  sound_enabled          boolean NOT NULL DEFAULT true,
  popup_enabled          boolean NOT NULL DEFAULT true,
  popup_seconds          integer NOT NULL DEFAULT 10,
  push_enabled           boolean NOT NULL DEFAULT true,
  email_enabled          boolean NOT NULL DEFAULT false,
  -- Several addresses in one field, separated by semicolons, as the platform's own hint says.
  emails                 text,
  webhook_enabled        boolean NOT NULL DEFAULT false,
  webhook_url            text,
  webhook_title          text,
  share_email_enabled    boolean NOT NULL DEFAULT false,
  share_emails           text,
  -- «أمر»: the command the platform sends to the device when the rule fires. `command_type` names the
  -- command kind from the commands screen; the payload is built from it when the rule fires.
  command_enabled        boolean NOT NULL DEFAULT false,
  command_type           text,
  created_at             timestamptz(3) NOT NULL DEFAULT now(),
  updated_at             timestamptz(3) NOT NULL DEFAULT now()
);

-- The vehicles a rule watches. A rule with no row here watches the whole fleet, which is what the
-- platform's empty device list means.
CREATE TABLE IF NOT EXISTS alert_rule_devices (
  rule_id    uuid NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  PRIMARY KEY (rule_id, vehicle_id)
);
CREATE INDEX IF NOT EXISTS alert_rule_devices_vehicle_idx ON alert_rule_devices (vehicle_id);

-- The zones a rule watches (the geofence types and nothing else).
CREATE TABLE IF NOT EXISTS alert_rule_zones (
  rule_id     uuid NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  geofence_id uuid NOT NULL REFERENCES geofences(id) ON DELETE CASCADE,
  PRIMARY KEY (rule_id, geofence_id)
);
CREATE INDEX IF NOT EXISTS alert_rule_zones_geofence_idx ON alert_rule_zones (geofence_id);

-- What an alert gained: the rule that produced it, the message that rule carried, and the speed at
-- the moment it fired. All three are null on the alerts written before this migration, and on any
-- alert the older fixed checks still raise.
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS rule_id uuid REFERENCES alert_rules(id) ON DELETE SET NULL;
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS message text;
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS speed_kmh double precision;
CREATE INDEX IF NOT EXISTS alerts_rule_id_idx ON alerts (rule_id);
