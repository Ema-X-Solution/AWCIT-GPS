-- Saved reports and the log of generated files.
-- Additive only: two new tables, no existing row rewritten, and the reports screen works with both
-- empty. Nothing here touches positions, trips or alerts, so a deploy that runs it cannot change what
-- the map or the device ingest sees.
CREATE TABLE "saved_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "type_id" INTEGER NOT NULL,
    "format" TEXT NOT NULL,
    "from_at" TIMESTAMPTZ(3),
    "to_at" TIMESTAMPTZ(3),
    "vehicle_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "speed_limit" INTEGER,
    "skip_empty" BOOLEAN NOT NULL DEFAULT false,
    "addresses" BOOLEAN NOT NULL DEFAULT true,
    "zones_instead" BOOLEAN NOT NULL DEFAULT false,
    "emails" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "schedule" TEXT NOT NULL DEFAULT 'none',
    "schedule_time" TEXT,
    "schedule_day" INTEGER,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "saved_reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "saved_reports_created_at_idx" ON "saved_reports" ("created_at" DESC);

CREATE TABLE "report_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "saved_report_id" UUID,
    "name" TEXT NOT NULL,
    "type_id" INTEGER NOT NULL,
    "format" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sent" BOOLEAN NOT NULL DEFAULT false,
    "generated_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "report_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "report_logs_created_at_idx" ON "report_logs" ("created_at" DESC);
ALTER TABLE "report_logs" ADD CONSTRAINT "report_logs_saved_report_id_fkey"
    FOREIGN KEY ("saved_report_id") REFERENCES "saved_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
