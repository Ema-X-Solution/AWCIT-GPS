-- AlterTable
ALTER TABLE "geofences" ALTER COLUMN "shape" SET DEFAULT 'circle';

-- CreateTable
CREATE TABLE "device_manufacturers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "model" TEXT,
    "full_name" TEXT NOT NULL,
    "protocol_family" TEXT NOT NULL,
    "supported" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_manufacturers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_command_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "manufacturer_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "template" TEXT NOT NULL,

    CONSTRAINT "device_command_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "apn_presets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "country_code" TEXT NOT NULL,
    "operator" TEXT NOT NULL,
    "apn_name" TEXT NOT NULL,
    "apn_username" TEXT NOT NULL DEFAULT '',
    "apn_password" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "apn_presets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_activations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "device_id" UUID NOT NULL,
    "manufacturer_id" UUID,
    "apn_preset_id" UUID,
    "apn_name" TEXT NOT NULL,
    "apn_username" TEXT NOT NULL DEFAULT '',
    "apn_password" TEXT NOT NULL DEFAULT '',
    "server_ip" TEXT,
    "server_port" INTEGER,
    "commands" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'prepared',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_activations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "device_manufacturers_slug_key" ON "device_manufacturers"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "device_command_templates_manufacturer_id_position_key" ON "device_command_templates"("manufacturer_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "apn_presets_country_code_operator_apn_name_key" ON "apn_presets"("country_code", "operator", "apn_name");

-- CreateIndex
CREATE INDEX "device_activations_device_id_idx" ON "device_activations"("device_id");

-- AddForeignKey
ALTER TABLE "device_command_templates" ADD CONSTRAINT "device_command_templates_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id") REFERENCES "device_manufacturers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_activations" ADD CONSTRAINT "device_activations_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_activations" ADD CONSTRAINT "device_activations_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id") REFERENCES "device_manufacturers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_activations" ADD CONSTRAINT "device_activations_apn_preset_id_fkey" FOREIGN KEY ("apn_preset_id") REFERENCES "apn_presets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
