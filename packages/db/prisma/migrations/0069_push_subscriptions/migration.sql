-- The installations that agreed to receive alerts: one row per browser or app, not one per person.
--
-- `endpoint` is unique on its own. A browser that subscribes again - a new sign-in, a profile that
-- restored its subscription - hands back the same endpoint, and the row is updated in place rather
-- than duplicated, which is what keeps one alert from arriving twice on the same machine.
--
-- `token` is the FCM registration token an app received from a Firebase SDK built against our
-- project. A browser's row leaves it null: the token inside a Chrome endpoint was issued for that
-- subscription under our own VAPID key, not for our Firebase project, and FCM refuses to send to it.
--
-- `p256dh` and `auth` are the browser's own key material for this subscription. A standard Web Push
-- payload is encrypted to them (RFC 8291), so a notification is unreadable to the push service that
-- carries it. They are per-installation secrets and never leave the server.
--
-- `enabled` is not a soft delete: a subscription the push service has retired stays as a row that
-- says so, because a person who asks "why did my laptop stop?" should find an answer rather than a
-- missing row.
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "token" TEXT,
    "p256dh" TEXT,
    "auth" TEXT,
    "platform" TEXT NOT NULL DEFAULT 'web',
    "user_agent" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");
CREATE INDEX "push_subscriptions_enabled_idx" ON "push_subscriptions"("enabled");

ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
