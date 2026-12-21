-- Drivers, as the platform AWCIT compares with keeps them.
--
-- Additive: two new tables, no column of an existing table touched, no row rewritten. A driver holds
-- a name, an RFID card, a phone, an email and a note, and is assigned to any number of cars; the pair
-- (driver, vehicle) is the key of the link table, so the same car sent twice still leaves one row.
-- Nothing in the ingest, the positions or the trips reads these tables.
--
-- The assignment points at vehicles, not at devices: in this product a car carries one tracker and the
-- car is what a person recognises, so the platform's «الاجهزة» list is our list of cars.
--
-- «الجهاز الحالي» is a nullable pointer to one of the assigned cars. The platform's own control for it
-- is disabled, so nothing writes it yet and the column it fills stays empty; the field exists so
-- turning that control on later needs no migration.
--
-- «هوية شخصية» is a column the platform shows in its column settings and never fills from its form.
-- It is kept for the same reason: an import can write it, and the table hides it until someone asks
-- for it.

CREATE TABLE IF NOT EXISTS drivers (
  id                 uuid NOT NULL DEFAULT gen_random_uuid(),
  name               text NOT NULL,
  rfid               text,
  phone              text,
  email              text,
  description        text,
  national_id        text,
  current_vehicle_id uuid,
  created_at         timestamptz(3) NOT NULL DEFAULT now(),
  updated_at         timestamptz(3) NOT NULL,
  CONSTRAINT drivers_pkey PRIMARY KEY (id)
);

-- The list is ordered by name, and the search filters on it.
CREATE INDEX IF NOT EXISTS drivers_name_idx ON drivers (name);

-- The car a driver is currently on. Deleting that car must not delete the driver.
ALTER TABLE drivers DROP CONSTRAINT IF EXISTS drivers_current_vehicle_id_fkey;
ALTER TABLE drivers ADD CONSTRAINT drivers_current_vehicle_id_fkey
  FOREIGN KEY (current_vehicle_id) REFERENCES vehicles (id) ON DELETE SET NULL ON UPDATE NO ACTION;

CREATE TABLE IF NOT EXISTS driver_vehicles (
  driver_id  uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT driver_vehicles_pkey PRIMARY KEY (driver_id, vehicle_id)
);

-- The reverse direction: which drivers a car carries, read when a car is opened or deleted.
CREATE INDEX IF NOT EXISTS driver_vehicles_vehicle_id_idx ON driver_vehicles (vehicle_id);

-- Both links die with the row they point at; a driver never outlives its cars by a dangling row.
ALTER TABLE driver_vehicles DROP CONSTRAINT IF EXISTS driver_vehicles_driver_id_fkey;
ALTER TABLE driver_vehicles ADD CONSTRAINT driver_vehicles_driver_id_fkey
  FOREIGN KEY (driver_id) REFERENCES drivers (id) ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE driver_vehicles DROP CONSTRAINT IF EXISTS driver_vehicles_vehicle_id_fkey;
ALTER TABLE driver_vehicles ADD CONSTRAINT driver_vehicles_vehicle_id_fkey
  FOREIGN KEY (vehicle_id) REFERENCES vehicles (id) ON DELETE CASCADE ON UPDATE NO ACTION;
