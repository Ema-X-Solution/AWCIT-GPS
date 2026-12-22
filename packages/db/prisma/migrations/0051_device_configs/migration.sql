-- One row per «تهيئة»: the APN configuration an operator prepared a device with.
--
-- The device's own SIM/APN columns (migration 0037) say what a device is set to now; this table says
-- what was prepared on it, when and by whom. The two are kept apart on purpose: an activation is an
-- event, and the history of those events is what an installer reads when a device moves or stops
-- reporting.
--
-- The APN configuration is optional (`config_id` NULL): a device can be prepared with no APN change at
-- all, which is how most of the fleet runs.
--
-- The password is never stored as text. `apn_password_cipher` holds the AES-256-GCM ciphertext (base64
-- of iv | tag | ciphertext) under `APN_SECRET`, exactly like `devices.apn_password_cipher`, and no route
-- returns it.
CREATE TABLE IF NOT EXISTS device_configs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id           uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  config_id           text,
  apn_name            text,
  apn_username        text,
  apn_password_cipher text,
  created_by_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz(3) NOT NULL DEFAULT now(),
  updated_at          timestamptz(3) NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS device_configs_device_id_idx ON device_configs(device_id);
