-- Per-user session_version so disabling a teammate or resetting a password immediately revokes
-- all cookie sessions, personal API tokens, and cached OAuth grants.
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1;

-- Rebuild drive_files with composite PRIMARY KEY (owner_user_id, id) so two teammates syncing
-- the same Shared Drive file never overwrite each other's ownership or email.
CREATE TABLE IF NOT EXISTS drive_files_v2 (
  owner_user_id TEXT NOT NULL DEFAULT '__workspace__',
  id TEXT NOT NULL,
  account_email TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT '',
  drive_id TEXT,
  modified_at TEXT NOT NULL DEFAULT '',
  web_view_link TEXT,
  trashed INTEGER NOT NULL DEFAULT 0,
  captured_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, id)
);
INSERT OR IGNORE INTO drive_files_v2 (owner_user_id, id, account_email, name, mime_type, drive_id, modified_at, web_view_link, trashed, captured_at)
SELECT COALESCE(NULLIF(owner_user_id, ''), '__workspace__'), id, account_email, name, mime_type, drive_id, modified_at, web_view_link, trashed, captured_at
FROM drive_files;
DROP TABLE drive_files;
ALTER TABLE drive_files_v2 RENAME TO drive_files;
CREATE INDEX IF NOT EXISTS idx_drive_mod ON drive_files(modified_at DESC);
CREATE INDEX IF NOT EXISTS idx_drive_acct ON drive_files(account_email, modified_at DESC);
CREATE INDEX IF NOT EXISTS idx_drive_owner_mod ON drive_files(owner_user_id, modified_at DESC);
CREATE INDEX IF NOT EXISTS idx_drive_files_active_mod ON drive_files(owner_user_id, trashed, modified_at DESC);

-- Rebuild gmail_messages with composite PRIMARY KEY (owner_user_id, id) for strict per-user isolation.
CREATE TABLE IF NOT EXISTS gmail_messages_v2 (
  owner_user_id TEXT NOT NULL DEFAULT '__workspace__',
  id TEXT NOT NULL,
  thread_id TEXT,
  account_email TEXT NOT NULL DEFAULT '',
  sender TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL,
  labels_json TEXT NOT NULL DEFAULT '[]',
  is_unread INTEGER NOT NULL DEFAULT 0,
  captured_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, id)
);
INSERT OR IGNORE INTO gmail_messages_v2 (owner_user_id, id, thread_id, account_email, sender, subject, snippet, ts, labels_json, is_unread, captured_at)
SELECT COALESCE(NULLIF(owner_user_id, ''), '__workspace__'), id, thread_id, account_email, sender, subject, snippet, ts, labels_json, is_unread, captured_at
FROM gmail_messages;
DROP TABLE gmail_messages;
ALTER TABLE gmail_messages_v2 RENAME TO gmail_messages;
CREATE INDEX IF NOT EXISTS idx_gmail_ts ON gmail_messages(ts DESC);
CREATE INDEX IF NOT EXISTS idx_gmail_acct ON gmail_messages(account_email, ts DESC);
CREATE INDEX IF NOT EXISTS idx_gmail_owner_ts ON gmail_messages(owner_user_id, ts DESC);
