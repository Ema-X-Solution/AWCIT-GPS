-- Share tokens hashed at rest.
--
-- A share token is the whole secret of a public link, and it sat in `vehicle_shares.token` in the
-- clear: a database or backup leak was every live link. New rows store only the SHA-256 of the
-- token (`token_hash`) and the plaintext is answered once, at creation. Existing rows are hashed
-- here and their plaintext cleared, so links already handed out keep opening - the public route
-- looks the presented token up by its hash. The `token` column stays, nullable, for the slot still
-- serving the previous release during a blue/green deploy: a row it writes carries plaintext and no
-- hash, and the new code upgrades that row on first open. Once no old slot can write, a later
-- migration can drop the column.
ALTER TABLE vehicle_shares ADD COLUMN token_hash text;
UPDATE vehicle_shares
   SET token_hash = encode(sha256(token::bytea), 'hex')
 WHERE token IS NOT NULL;
ALTER TABLE vehicle_shares ALTER COLUMN token DROP NOT NULL;
UPDATE vehicle_shares SET token = NULL;
CREATE UNIQUE INDEX vehicle_shares_token_hash_key ON vehicle_shares (token_hash);
