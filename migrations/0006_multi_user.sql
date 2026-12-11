-- Multi-user accounts, per-user personal API tokens, and isolated per-user encrypted vault
-- Shared company sync credentials live under user_id = '__workspace__'.
-- Teammates never see each other's credentials, Gmail, Drive, or private DMs.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member', -- 'admin' | 'member'
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  totp_secret TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'disabled'
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS user_api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT 'default',
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_user_api_tokens_user ON user_api_tokens(user_id);

CREATE TABLE IF NOT EXISTS user_credentials (
  user_id TEXT NOT NULL,
  service TEXT NOT NULL,
  kind TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  expires_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, service)
);
CREATE INDEX IF NOT EXISTS idx_user_credentials_service ON user_credentials(service);

-- Scope private user-owned tables by owner_user_id (default '__workspace__' for shared company sync)
ALTER TABLE gmail_messages ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT '__workspace__';
ALTER TABLE drive_files ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT '__workspace__';
ALTER TABLE amare_posts ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT '__workspace__';
ALTER TABLE open_asks ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT '__workspace__';

CREATE INDEX IF NOT EXISTS idx_gmail_owner_ts ON gmail_messages(owner_user_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_drive_owner_mod ON drive_files(owner_user_id, modified_at DESC);
CREATE INDEX IF NOT EXISTS idx_amare_owner_created ON amare_posts(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_open_asks_owner_status ON open_asks(owner_user_id, status, updated_at DESC);
