-- Where the receipt sweep stopped, per device and per kind of window.
--
-- The sweep's position is not the replay cursor and must not be: a sweep that stopped on its
-- allowance would otherwise move the cursor that decides what replay reads. Kept in its own table
-- so the two can never be confused, and so a re-created sweep position never rewrites recovery state.

CREATE TABLE "device_sweep_state" (
    "device_id" UUID NOT NULL,
    "window" TEXT NOT NULL,
    "after_server_time" TIMESTAMPTZ(3),
    "after_position_id" BIGINT,
    "window_from" TIMESTAMPTZ(3),
    "window_to" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "device_sweep_state_pkey" PRIMARY KEY ("device_id","window")
);

ALTER TABLE "device_sweep_state"
    ADD CONSTRAINT "device_sweep_state_device_id_fkey"
    FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
