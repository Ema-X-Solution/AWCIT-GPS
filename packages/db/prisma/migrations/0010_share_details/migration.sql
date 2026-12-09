-- The share form carries the fields the platform's own share dialog has: a description and the
-- addresses the link is sent to. Both are optional.
ALTER TABLE "vehicle_shares" ADD COLUMN "description" text;
ALTER TABLE "vehicle_shares" ADD COLUMN "emails" text;
