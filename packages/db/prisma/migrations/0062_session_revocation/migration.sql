-- Ending a session before its token expires.
--
-- `session_version` ends every session of an account at once: a token carries the version it was signed
-- under, and a password change raises it. `revoked_sessions` ends one session, which is what signing out
-- on one device means. A row is kept only until the token it names would have expired.
--
-- Additive: the version serving before this release neither reads nor writes any of it.
ALTER TABLE users ADD COLUMN session_version integer NOT NULL DEFAULT 0;

CREATE TABLE revoked_sessions (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  expires_at timestamptz(3) NOT NULL
);
CREATE INDEX revoked_sessions_user_id_idx ON revoked_sessions (user_id);
CREATE INDEX revoked_sessions_expires_at_idx ON revoked_sessions (expires_at);
