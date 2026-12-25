-- Optional per-device authentication (docs/DEVICE-AUTH.md). Additive and inert on its own: the
-- column holds the SHA-256 hex of a device's secret where an operator provisioned one, and the
-- ingest only checks it when REQUIRE_DEVICE_AUTH is set (off by default, so existing devices are
-- unaffected by this migration). Rollback is dropping the column.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS auth_secret_hash text;
