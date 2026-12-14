-- Traccar own device id, learned from the forwarded records. Used only to read a device positions
-- back on the replay path; nothing in the application keys on it, because it changes when Traccar is
-- reinstalled. Nullable: a device that has never been forwarded has no id yet.
ALTER TABLE "devices" ADD COLUMN "traccar_device_id" INTEGER;
