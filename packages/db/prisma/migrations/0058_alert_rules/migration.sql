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
-- `alerts` are nullable, and the seventeen new type codes join the three that were already there, so an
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
CREATE TABLE "alert_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "type" "AlertType" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "params" JSONB NOT NULL DEFAULT '{}',
    "schedule_enabled" BOOLEAN NOT NULL DEFAULT false,
    "schedule" JSONB,
    "color" TEXT NOT NULL DEFAULT '#000000',
    "color_enabled" BOOLEAN NOT NULL DEFAULT true,
    "notify_repeat_enabled" BOOLEAN NOT NULL DEFAULT false,
    "notify_repeat_minutes" INTEGER,
    "sound" TEXT NOT NULL DEFAULT 'hint',
    "sound_enabled" BOOLEAN NOT NULL DEFAULT true,
    "popup_enabled" BOOLEAN NOT NULL DEFAULT true,
    "popup_seconds" INTEGER NOT NULL DEFAULT 10,
    "push_enabled" BOOLEAN NOT NULL DEFAULT true,
    "email_enabled" BOOLEAN NOT NULL DEFAULT false,
    "emails" TEXT,
    "webhook_enabled" BOOLEAN NOT NULL DEFAULT false,
    "webhook_url" TEXT,
    "webhook_title" TEXT,
    "share_email_enabled" BOOLEAN NOT NULL DEFAULT false,
    "share_emails" TEXT,
    "command_enabled" BOOLEAN NOT NULL DEFAULT false,
    "command_type" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_rules_pkey" PRIMARY KEY ("id")
);

-- The rules list filters by type.
CREATE INDEX "alert_rules_type_idx" ON "alert_rules"("type");

-- The vehicles a rule watches. A rule with no row here watches the whole fleet, which is what the
-- platform's empty device list means.
CREATE TABLE "alert_rule_devices" (
    "rule_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,

    CONSTRAINT "alert_rule_devices_pkey" PRIMARY KEY ("rule_id","vehicle_id")
);

CREATE INDEX "alert_rule_devices_vehicle_id_idx" ON "alert_rule_devices"("vehicle_id");

-- The zones a rule watches (the geofence types and nothing else).
CREATE TABLE "alert_rule_zones" (
    "rule_id" UUID NOT NULL,
    "geofence_id" UUID NOT NULL,

    CONSTRAINT "alert_rule_zones_pkey" PRIMARY KEY ("rule_id","geofence_id")
);

CREATE INDEX "alert_rule_zones_geofence_id_idx" ON "alert_rule_zones"("geofence_id");

-- What an alert gained: the rule that produced it, the message that rule carried, and the speed at
-- the moment it fired. All three are null on the alerts written before this migration, and on any
-- alert the older fixed checks still raise.
ALTER TABLE "alerts" ADD COLUMN "rule_id" UUID;
ALTER TABLE "alerts" ADD COLUMN "message" TEXT;
ALTER TABLE "alerts" ADD COLUMN "speed_kmh" DOUBLE PRECISION;

CREATE INDEX "alerts_rule_id_idx" ON "alerts"("rule_id");

ALTER TABLE "alert_rule_devices" ADD CONSTRAINT "alert_rule_devices_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alert_rule_devices" ADD CONSTRAINT "alert_rule_devices_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alert_rule_zones" ADD CONSTRAINT "alert_rule_zones_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alert_rule_zones" ADD CONSTRAINT "alert_rule_zones_geofence_id_fkey" FOREIGN KEY ("geofence_id") REFERENCES "geofences"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
