-- Password recovery by email.
--
-- A reset link carries a random token; only its SHA-256 is stored, it expires in an hour, and it
-- is single-use (`used_at`). Asking again invalidates the previous link. Additive: the previous
-- release neither reads nor writes this table.
CREATE TABLE password_reset_tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  expires_at timestamptz(3) NOT NULL,
  used_at    timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX password_reset_tokens_user_id_idx ON password_reset_tokens (user_id);
CREATE INDEX password_reset_tokens_expires_at_idx ON password_reset_tokens (expires_at);
