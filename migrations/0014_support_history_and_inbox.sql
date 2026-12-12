-- 0014_support_history_and_inbox.sql: Per-source sync run history, in-portal digest/reminder inbox, and adoption milestones
CREATE TABLE IF NOT EXISTS sync_run_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  scope_owner_id TEXT NOT NULL DEFAULT '__workspace__',
  trigger_kind TEXT NOT NULL DEFAULT 'scheduled',
  actor TEXT NOT NULL DEFAULT 'scheduler',
  status TEXT NOT NULL,
  fetched_count INTEGER,
  expected_count INTEGER,
  feed_inserted INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error_text TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_run_history_source ON sync_run_history(source, finished_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_run_history_owner ON sync_run_history(scope_owner_id, finished_at DESC);

CREATE TABLE IF NOT EXISTS portal_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'personal',
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_portal_notif_user ON portal_notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_adoption_milestones (
  user_id TEXT PRIMARY KEY,
  first_connection_at TEXT,
  first_connection_service TEXT,
  first_brief_at TEXT,
  last_brief_at TEXT,
  updated_at TEXT NOT NULL
);
