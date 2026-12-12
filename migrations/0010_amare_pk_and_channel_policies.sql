-- 0010: Composite PK (owner_user_id, id) on amare_posts so two teammates in the same channel never overwrite each other,
-- plus explicit shared_channel_policies table so admins control which Pumble channels are synced into shared team storage.

CREATE TABLE IF NOT EXISTS amare_posts_v2 (
  owner_user_id TEXT NOT NULL DEFAULT '__workspace__',
  id TEXT NOT NULL,
  conv_id TEXT NOT NULL,
  conv_name TEXT NOT NULL DEFAULT '',
  author_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  thread_root_id TEXT,
  links_json TEXT NOT NULL DEFAULT '[]',
  deleted INTEGER NOT NULL DEFAULT 0,
  captured_at TEXT NOT NULL,
  PRIMARY KEY (owner_user_id, id)
);
INSERT OR IGNORE INTO amare_posts_v2 (owner_user_id, id, conv_id, conv_name, author_name, body, created_at, thread_root_id, links_json, deleted, captured_at)
SELECT COALESCE(NULLIF(owner_user_id, ''), '__workspace__'), id, conv_id, conv_name, author_name, body, created_at, thread_root_id, links_json, COALESCE(deleted, 0), captured_at
FROM amare_posts;
DROP TABLE amare_posts;
ALTER TABLE amare_posts_v2 RENAME TO amare_posts;
CREATE INDEX IF NOT EXISTS idx_amare_posts_created ON amare_posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_amare_posts_conv ON amare_posts(conv_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_amare_owner_created ON amare_posts(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_amare_posts_active_created ON amare_posts(owner_user_id, deleted, created_at DESC);

CREATE TABLE IF NOT EXISTS shared_channel_policies (
  source TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  channel_name TEXT NOT NULL DEFAULT '',
  allowed INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (source, channel_id)
);
