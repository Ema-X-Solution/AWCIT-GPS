-- The SIM and the APN a device needs, as facts about the device rather than a note somewhere.
--
-- Every column is optional: a device can be registered before its SIM is known, and an installer who
-- does not have the SIM details to hand must not be blocked from finishing the activation.
--
-- The APN password is never stored as text. `apn_password_cipher` holds the AES-256-GCM ciphertext
-- (base64 of iv | tag | ciphertext) under a key that lives only in the deployment's environment
-- (`APN_SECRET`), so a database dump does not carry the password. A NULL means no password was set;
-- there is no column that holds one in the clear, and none is ever returned by the api.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS sim_number text;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS sim_iccid text;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS sim_carrier text;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS sim_country text;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS apn text;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS apn_username text;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS apn_password_cipher text;
