-- Multi-user isolation for change_feed and search_fts
-- Shared company sources write owner_user_id = '__workspace__'.
-- Private user sources (Gmail, Drive, Amare Work) write the user's id so User A never sees User B's private data.

ALTER TABLE change_feed ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT '__workspace__';
CREATE INDEX IF NOT EXISTS idx_change_feed_owner_ts ON change_feed(owner_user_id, ts DESC);

-- Recreate search_fts with owner_user_id UNINDEXED so every FTS query filters by (owner_user_id IN (userId, '__workspace__'))
DROP TABLE IF EXISTS search_fts;
CREATE VIRTUAL TABLE search_fts USING fts5(
  doc_key UNINDEXED,
  owner_user_id UNINDEXED,
  source UNINDEXED,
  ref_id UNINDEXED,
  container,
  author,
  ts UNINDEXED,
  title,
  body
);
