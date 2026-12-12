-- 0011_monitor_workflows.sql: Per-user read/review/snooze/follow state, saved views, and ask correction history
CREATE TABLE IF NOT EXISTS monitor_user_item_state (
  user_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  reviewed_at TEXT,
  snoozed_until TEXT,
  followed INTEGER NOT NULL DEFAULT 0,
  read_later INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, item_key)
);
CREATE INDEX IF NOT EXISTS idx_monitor_user_item_user ON monitor_user_item_state(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS monitor_saved_views (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  query_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_monitor_saved_views_user ON monitor_saved_views(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ask_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ask_id TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  prev_status TEXT,
  next_status TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ask_corrections_ask ON ask_corrections(ask_id, created_at DESC);
