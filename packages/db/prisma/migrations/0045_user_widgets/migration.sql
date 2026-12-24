-- The map's widget apps, saved per user: the master switch, the default flag, the ticks and their order.
ALTER TABLE "user_preferences" ADD COLUMN "widgets" JSONB NOT NULL DEFAULT '{}';
