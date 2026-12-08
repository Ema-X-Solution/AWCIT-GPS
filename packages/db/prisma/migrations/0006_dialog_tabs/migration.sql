-- The maintenance dialog's full set of fields (the table still shows name + expiry date).
ALTER TABLE "vehicle_services"
    ADD COLUMN "expiry_type"            text NOT NULL DEFAULT 'odometer',
    ADD COLUMN "period"                 text,
    ADD COLUMN "last_service_at"        text,
    ADD COLUMN "departure_event_capture" text,
    ADD COLUMN "renew_after_expiry"     boolean NOT NULL DEFAULT false,
    ADD COLUMN "allow_expired_value"    boolean NOT NULL DEFAULT false,
    ADD COLUMN "current_odometer"       numeric(12, 2),
    ADD COLUMN "current_engine_hours"   numeric(12, 4),
    ADD COLUMN "description"            text,
    ADD COLUMN "email"                  text;

-- The cameras tab: whether the piece is shown, and the camera's FTP login.
-- ftp_password_enc holds AES-GCM ciphertext; the clear password is never stored or returned.
ALTER TABLE "vehicle_cameras"
    ADD COLUMN "show_piece"       boolean NOT NULL DEFAULT false,
    ADD COLUMN "ftp_username"     text,
    ADD COLUMN "ftp_password_enc" text;

-- The sensors tab: the sensor definitions a vehicle carries.
CREATE TABLE "vehicle_sensors" (
    "id"         uuid NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id" uuid NOT NULL,
    "name"       text NOT NULL,
    "template"   text,
    "created_at" timestamptz(3) NOT NULL DEFAULT now(),
    "updated_at" timestamptz(3) NOT NULL,
    CONSTRAINT "vehicle_sensors_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "vehicle_sensors"
    ADD CONSTRAINT "vehicle_sensors_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "vehicle_sensors_vehicle_id_name_key" ON "vehicle_sensors" ("vehicle_id", "name");
CREATE INDEX "vehicle_sensors_vehicle_id_idx" ON "vehicle_sensors" ("vehicle_id");

-- Every vehicle starts with the platform's eight sensors.
INSERT INTO "vehicle_sensors" ("vehicle_id", "name", "template", "updated_at")
SELECT v."id", s."name", s."template", now()
FROM "vehicles" v
CROSS JOIN (VALUES
    ('تحول قاسي', 'Harsh Cornering'),
    ('فرامل قاسية', 'Harsh Braking'),
    ('سرعة قاسية', 'Harsh acceleration'),
    ('عداد المسافات', 'COUNT'),
    ('الأقمار الصناعية', 'الاقمار'),
    ('حمل', 'الوزن'),
    ('ساعات المحرك', 'عمل المحرك'),
    ('الاشتعال داخل المحرك ايقاف/تشغيل', 'حاله الموتور')
) AS s("name", "template")
ON CONFLICT ("vehicle_id", "name") DO NOTHING;

-- The expenses tab: its types, its rows, and the currency the totals are shown in.
CREATE TABLE "expense_types" (
    "id"         uuid NOT NULL DEFAULT gen_random_uuid(),
    "name"       text NOT NULL,
    "created_at" timestamptz(3) NOT NULL DEFAULT now(),
    "updated_at" timestamptz(3) NOT NULL,
    CONSTRAINT "expense_types_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "expense_types_name_key" ON "expense_types" ("name");
INSERT INTO "expense_types" ("name", "updated_at")
VALUES ('وقود', now()), ('صيانة', now()), ('إطارات', now()), ('زيت', now()), ('غسيل', now()), ('رسوم', now()), ('أخرى', now())
ON CONFLICT ("name") DO NOTHING;

CREATE TABLE "vehicle_expenses" (
    "id"             uuid NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id"     uuid NOT NULL,
    "name"           text NOT NULL,
    "spent_at"       date,
    "type_id"        uuid,
    "quantity"       numeric(12, 2) NOT NULL,
    "unit_cost"      numeric(12, 2) NOT NULL,
    "total"          numeric(14, 2) NOT NULL,
    "supplier"       text,
    "buyer"          text,
    "invoice_number" text,
    "notes"          text,
    "created_at"     timestamptz(3) NOT NULL DEFAULT now(),
    "updated_at"     timestamptz(3) NOT NULL,
    CONSTRAINT "vehicle_expenses_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "vehicle_expenses"
    ADD CONSTRAINT "vehicle_expenses_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_expenses"
    ADD CONSTRAINT "vehicle_expenses_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "expense_types" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "vehicle_expenses_vehicle_id_spent_at_idx" ON "vehicle_expenses" ("vehicle_id", "spent_at");

CREATE TABLE "settings" (
    "key"        text NOT NULL,
    "value"      jsonb NOT NULL,
    "updated_at" timestamptz(3) NOT NULL,
    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);
-- The currency the expenses are shown in. The platform does not show one; SAR is assumed.
INSERT INTO "settings" ("key", "value", "updated_at") VALUES ('currency', '"SAR"'::jsonb, now())
ON CONFLICT ("key") DO NOTHING;
