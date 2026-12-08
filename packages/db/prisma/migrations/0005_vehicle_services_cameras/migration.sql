-- The "maintenance" tab: the services a vehicle has, and when each one runs out.
CREATE TABLE "vehicle_services" (
    "id"         uuid NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id" uuid NOT NULL,
    "name"       text NOT NULL,
    "expires_at" date,
    "created_at" timestamptz(3) NOT NULL DEFAULT now(),
    "updated_at" timestamptz(3) NOT NULL,
    CONSTRAINT "vehicle_services_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "vehicle_services"
    ADD CONSTRAINT "vehicle_services_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "vehicle_services_vehicle_id_expires_at_idx" ON "vehicle_services" ("vehicle_id", "expires_at");

-- The "cameras" tab: a catalogue of models, and the cameras linked to each vehicle.
CREATE TABLE "camera_models" (
    "id"         uuid NOT NULL DEFAULT gen_random_uuid(),
    "name"       text NOT NULL,
    "created_at" timestamptz(3) NOT NULL DEFAULT now(),
    "updated_at" timestamptz(3) NOT NULL,
    CONSTRAINT "camera_models_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "camera_models_name_key" ON "camera_models" ("name");

CREATE TABLE "vehicle_cameras" (
    "id"              uuid NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id"      uuid NOT NULL,
    "camera_model_id" uuid NOT NULL,
    "name"            text,
    "created_at"      timestamptz(3) NOT NULL DEFAULT now(),
    CONSTRAINT "vehicle_cameras_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "vehicle_cameras"
    ADD CONSTRAINT "vehicle_cameras_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_cameras"
    ADD CONSTRAINT "vehicle_cameras_camera_model_id_fkey" FOREIGN KEY ("camera_model_id") REFERENCES "camera_models" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "vehicle_cameras_vehicle_id_idx" ON "vehicle_cameras" ("vehicle_id");
CREATE INDEX "vehicle_cameras_camera_model_id_idx" ON "vehicle_cameras" ("camera_model_id");
