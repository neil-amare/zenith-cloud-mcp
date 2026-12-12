-- 0013_monitor_prefs_and_workflows.sql: Per-user role/language/digest preferences, ask ownership/handoff/escalation, and topic group overrides
CREATE TABLE IF NOT EXISTS monitor_user_prefs (
  user_id TEXT PRIMARY KEY,
  role_view TEXT NOT NULL DEFAULT 'all',
  lang TEXT NOT NULL DEFAULT 'en',
  digest_opt_in INTEGER NOT NULL DEFAULT 0,
  digest_channel TEXT NOT NULL DEFAULT 'none',
  quiet_start_ph TEXT NOT NULL DEFAULT '21:00',
  quiet_end_ph TEXT NOT NULL DEFAULT '08:00',
  focus_boards_json TEXT NOT NULL DEFAULT '[]',
  focus_channels_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ask_workflow_meta (
  ask_id TEXT PRIMARY KEY,
  assignee_email TEXT,
  backup_email TEXT,
  approver_email TEXT,
  reminder_at TEXT,
  escalate_at TEXT,
  handoff_note TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ask_workflow_assignee ON ask_workflow_meta(assignee_email, updated_at DESC);

CREATE TABLE IF NOT EXISTS monitor_topic_overrides (
  item_key TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL,
  split_flag INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
