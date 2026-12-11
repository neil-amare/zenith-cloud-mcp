-- Encrypted per-service credentials & cookie vaults
CREATE TABLE IF NOT EXISTS credentials (
  service TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  expires_at TEXT,
  updated_at TEXT NOT NULL
);

-- Pumble normalized store
CREATE TABLE IF NOT EXISTS pumble_channels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'channel',
  is_private INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  topic TEXT,
  member_count INTEGER DEFAULT 0,
  members_json TEXT NOT NULL DEFAULT '[]',
  pinned_json TEXT NOT NULL DEFAULT '[]',
  captured_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pumble_people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  display_name TEXT,
  email TEXT,
  role TEXT,
  avatar_url TEXT,
  captured_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pumble_messages (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  author_id TEXT,
  author_name TEXT,
  text TEXT NOT NULL DEFAULT '',
  ts INTEGER NOT NULL,
  thread_root_id TEXT,
  reply_count INTEGER NOT NULL DEFAULT 0,
  last_reply_at INTEGER,
  deleted INTEGER NOT NULL DEFAULT 0,
  links_json TEXT NOT NULL DEFAULT '[]',
  raw_meta_json TEXT NOT NULL DEFAULT '{}',
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pumble_msg_channel_ts ON pumble_messages(channel_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_pumble_msg_thread ON pumble_messages(thread_root_id, ts ASC);
CREATE INDEX IF NOT EXISTS idx_pumble_msg_ts ON pumble_messages(ts DESC);

-- Monday normalized store
CREATE TABLE IF NOT EXISTS monday_boards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'active',
  kind TEXT,
  description TEXT,
  items_count INTEGER,
  workspace_id TEXT,
  groups_json TEXT NOT NULL DEFAULT '[]',
  columns_json TEXT NOT NULL DEFAULT '[]',
  captured_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS monday_items (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL,
  name TEXT NOT NULL,
  group_id TEXT,
  group_title TEXT,
  creator TEXT,
  parent_id TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT,
  updated_at TEXT,
  columns_json TEXT NOT NULL DEFAULT '{}',
  search_text TEXT NOT NULL DEFAULT '',
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_monday_items_board ON monday_items(board_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_monday_items_updated ON monday_items(updated_at DESC);

-- Checkout cached read snapshots
CREATE TABLE IF NOT EXISTS checkout_snapshots (
  kind TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Sync cursors, watermarks, and run logs
CREATE TABLE IF NOT EXISTS sync_state (
  source TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  last_sync_at TEXT,
  whats_new_cursor TEXT,
  cursor_meta_json TEXT NOT NULL DEFAULT '{}',
  summary_json TEXT NOT NULL DEFAULT '{}',
  last_error TEXT
);

-- Audit log for every tool call, auth event, and ingest
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  service TEXT NOT NULL,
  ok INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  detail_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts DESC);

