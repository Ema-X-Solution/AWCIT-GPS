-- Vehicle details for the add/edit dialog, and the GPS on/off switch on the device.
-- Additive only: every column has a default or is nullable, so existing rows stay valid.

ALTER TABLE "vehicles"
  ADD COLUMN "group_name"              text,
  ADD COLUMN "phone"                   text,
  ADD COLUMN "install_date"            date,
  ADD COLUMN "sim_activated_at"        date,
  ADD COLUMN "sim_expires_at"          date,
  ADD COLUMN "registration_no"         text,
  ADD COLUMN "vin"                     text,
  ADD COLUMN "owner_name"              text,
  ADD COLUMN "notes"                   text,
  ADD COLUMN "comment"                 text,
  ADD COLUMN "icon_type"               text    NOT NULL DEFAULT 'arrow',
  ADD COLUMN "icon_color_moving"       text    NOT NULL DEFAULT '#22c55e',
  ADD COLUMN "icon_color_stopped"      text    NOT NULL DEFAULT '#ef4444',
  ADD COLUMN "icon_color_offline"      text    NOT NULL DEFAULT '#111827',
  ADD COLUMN "icon_color_engine"       text    NOT NULL DEFAULT '#84cc16',
  ADD COLUMN "icon_color_blocked"      text    NOT NULL DEFAULT '#111827',
  ADD COLUMN "gps_check"               boolean NOT NULL DEFAULT true,
  ADD COLUMN "detect_move_by"          text    NOT NULL DEFAULT 'gps',
  ADD COLUMN "detect_speed_by"         text    NOT NULL DEFAULT 'gps',
  ADD COLUMN "min_move_speed_kmh"      integer NOT NULL DEFAULT 6,
  ADD COLUMN "fuel_increase_threshold" integer NOT NULL DEFAULT 10,
  ADD COLUMN "fuel_theft_threshold"    integer NOT NULL DEFAULT 10,
  ADD COLUMN "trail_color"             text    NOT NULL DEFAULT '#33cc33',
  ADD COLUMN "trail_length"            integer NOT NULL DEFAULT 5;

ALTER TABLE "vehicles"
  ADD CONSTRAINT "vehicles_min_move_speed_range"   CHECK ("min_move_speed_kmh" BETWEEN 0 AND 200),
  ADD CONSTRAINT "vehicles_fuel_thresholds_range"  CHECK ("fuel_increase_threshold" BETWEEN 0 AND 100
                                                     AND "fuel_theft_threshold" BETWEEN 0 AND 100),
  ADD CONSTRAINT "vehicles_trail_length_range"     CHECK ("trail_length" BETWEEN 0 AND 10),
  ADD CONSTRAINT "vehicles_icon_type_allowed"      CHECK ("icon_type" IN ('arrow', 'side')),
  ADD CONSTRAINT "vehicles_detect_by_allowed"      CHECK ("detect_move_by" IN ('gps', 'ignition')
                                                     AND "detect_speed_by" IN ('gps', 'obd'));

ALTER TABLE "devices" ADD COLUMN "enabled" boolean NOT NULL DEFAULT true;

CREATE INDEX "vehicles_group_name_idx" ON "vehicles" ("group_name");
