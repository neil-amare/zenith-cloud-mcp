-- Amare Work cached posts for fast cross-source search and diff digests
CREATE TABLE IF NOT EXISTS amare_posts (
  id TEXT PRIMARY KEY,
  conv_id TEXT NOT NULL,
  conv_name TEXT NOT NULL DEFAULT '',
  author_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  thread_root_id TEXT,
  links_json TEXT NOT NULL DEFAULT '[]',
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_amare_posts_created ON amare_posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_amare_posts_conv ON amare_posts(conv_id, created_at DESC);

-- Monday item comments/updates cache
CREATE TABLE IF NOT EXISTS monday_updates (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL DEFAULT '',
  board_id TEXT,
  author_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_monday_updates_created ON monday_updates(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_monday_updates_item ON monday_updates(item_id, created_at DESC);

-- Persistent open asks ledger across sync runs
CREATE TABLE IF NOT EXISTS open_asks (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  source_ref TEXT,
  ask_text TEXT NOT NULL,
  owner TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  evidence_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  cleared_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_open_asks_status ON open_asks(status, updated_at DESC);

-- Snapshot baselines for diffing WordPress, Checkout, CMS, and Klaviyo
CREATE TABLE IF NOT EXISTS source_snapshots (
  kind TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Unified FTS5 full-text search index across Pumble, Monday, and Amare Work
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
  doc_key UNINDEXED,
  source UNINDEXED,
  ref_id UNINDEXED,
  container,
  author,
  ts UNINDEXED,
  title,
  body
);
