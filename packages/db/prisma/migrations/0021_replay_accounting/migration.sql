-- Two gaps the replay could not see: a record the pipeline refused and the cursor walked past, and a
-- device that kept failing while the linker worked through its queue in a fixed order.

-- What a replay read from Traccar and our own pipeline refused for good, with the reason. Written
-- before the device's progress moves past it, so "nothing was silently dropped" is checkable.
CREATE TABLE "replay_rejections" (
    "device_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "records" INTEGER NOT NULL DEFAULT 0,
    "window_from" TIMESTAMPTZ(3) NOT NULL,
    "window_to" TIMESTAMPTZ(3) NOT NULL,
    "first_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "replay_rejections_pkey" PRIMARY KEY ("device_id", "reason")
);
ALTER TABLE "replay_rejections" ADD CONSTRAINT "replay_rejections_device_id_fkey"
    FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- When the linker last tried this device. The queue is ordered by it so a device that fails every
-- attempt rotates to the back instead of holding up the ones behind it.
ALTER TABLE "devices" ADD COLUMN "link_attempted_at" TIMESTAMPTZ(3);
CREATE INDEX "devices_link_attempted_at_idx" ON "devices" ("link_attempted_at");
