-- Cached Gmail messages (Zenith-scoped across all connected mailboxes)
CREATE TABLE IF NOT EXISTS gmail_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT,
  account_email TEXT NOT NULL DEFAULT '',
  sender TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  ts TEXT NOT NULL,
  labels_json TEXT NOT NULL DEFAULT '[]',
  is_unread INTEGER NOT NULL DEFAULT 0,
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gmail_ts ON gmail_messages(ts DESC);
CREATE INDEX IF NOT EXISTS idx_gmail_acct ON gmail_messages(account_email, ts DESC);

-- Cached Google Drive files (Zenith-scoped across all accounts + Shared Drives)
CREATE TABLE IF NOT EXISTS drive_files (
  id TEXT PRIMARY KEY,
  account_email TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT '',
  drive_id TEXT,
  modified_at TEXT NOT NULL DEFAULT '',
  web_view_link TEXT,
  trashed INTEGER NOT NULL DEFAULT 0,
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drive_mod ON drive_files(modified_at DESC);
CREATE INDEX IF NOT EXISTS idx_drive_acct ON drive_files(account_email, modified_at DESC);

-- Unified append-only change feed across all 9 sources
CREATE TABLE IF NOT EXISTS change_feed (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  container TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  link TEXT,
  dedupe_key TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_change_feed_ts ON change_feed(ts DESC);
CREATE INDEX IF NOT EXISTS idx_change_feed_source_ts ON change_feed(source, ts DESC);
