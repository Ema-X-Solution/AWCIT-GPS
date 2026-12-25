-- The link token, sealed with AES-256-GCM under SHARE_TOKEN_KEY, so the owner can copy the link again
-- at any time. The column beside it holds the lookup HMAC, never the token itself.
--
-- Rows written before this migration keep a plaintext token and a null cipher: they still open, and the
-- first time one is read the api seals the token it already has. Nothing has to be converted up front.
ALTER TABLE "vehicle_shares" ADD COLUMN "token_cipher" TEXT;
