-- Member accounts without passwords (December 2026).
-- Members sign in with a 6-digit code sent by email, or with a code from an
-- authenticator app they have linked. A cookie keeps them signed in.

CREATE TABLE IF NOT EXISTS member (
  id                TEXT PRIMARY KEY,            -- random UUID
  email             TEXT NOT NULL UNIQUE,        -- lower-cased
  display_name      TEXT,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  totp_secret       TEXT,                        -- sealed (AES-GCM) base32 key; NULL = no authenticator
  totp_pending      TEXT,                        -- sealed key waiting for its first code
  totp_last_step    INTEGER,                     -- last accepted 30-second step: each code works once
  totp_failures     INTEGER NOT NULL DEFAULT 0,
  totp_locked_until INTEGER,                     -- epoch seconds
  created_at        INTEGER NOT NULL,            -- epoch seconds
  last_login_at     INTEGER
) STRICT;

CREATE TABLE IF NOT EXISTS member_code (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,                     -- HMAC of email + code; the code itself is never stored
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL,                  -- epoch seconds
  created_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS member_code_email_idx ON member_code (email, created_at);

CREATE TABLE IF NOT EXISTS member_session (
  id_hash      TEXT PRIMARY KEY,                 -- SHA-256 of the cookie token
  member_id    TEXT NOT NULL REFERENCES member (id) ON DELETE CASCADE,
  remember     INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,                 -- epoch seconds
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  verified_at  INTEGER NOT NULL,                 -- last time a code was entered (fresh-code checks)
  user_agent   TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS member_session_member_idx ON member_session (member_id);
CREATE INDEX IF NOT EXISTS member_session_expiry_idx ON member_session (expires_at);
