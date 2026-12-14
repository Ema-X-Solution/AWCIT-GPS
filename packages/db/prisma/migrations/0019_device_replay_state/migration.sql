-- Recovery progress per device, in the database so a restart resumes where each device stopped.
--
-- One row per device rather than one for the fleet: a device with no Traccar id cannot be read at
-- all, and with a single cursor it would freeze everyone else's progress. Here it only holds its own
-- window open, and one failed device cannot stall the rest.
CREATE TABLE "device_replay_state" (
    "device_id" UUID NOT NULL,
    "last_to" TIMESTAMPTZ(3),
    "pending_since" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "device_replay_state_pkey" PRIMARY KEY ("device_id")
);

-- The device owns its progress: deleting a device removes its recovery row.
ALTER TABLE "device_replay_state" ADD CONSTRAINT "device_replay_state_device_id_fkey"
    FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The replay job asks for devices still waiting to recover, oldest first.
CREATE INDEX "device_replay_state_pending_since_idx" ON "device_replay_state" ("pending_since");
