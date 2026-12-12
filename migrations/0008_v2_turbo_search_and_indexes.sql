-- Multi-user external-content normalized search store (eliminates O(N) FTS5 doc_key full scans while keeping strict owner_user_id isolation)
CREATE TABLE IF NOT EXISTS search_docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_key TEXT NOT NULL UNIQUE,
  owner_user_id TEXT NOT NULL DEFAULT '__workspace__',
  source TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  container TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  ts_ms INTEGER NOT NULL DEFAULT 0,
  ts_iso TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  link TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_search_docs_owner_source_ts ON search_docs(owner_user_id, source, deleted, ts_ms DESC);
CREATE INDEX IF NOT EXISTS idx_search_docs_source_ts ON search_docs(source, deleted, ts_ms DESC, id);
CREATE INDEX IF NOT EXISTS idx_search_docs_owner_ts ON search_docs(owner_user_id, deleted, ts_ms DESC);

CREATE VIRTUAL TABLE IF NOT EXISTS search_fts_v2 USING fts5(
  container,
  author,
  title,
  body,
  content='search_docs',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS search_docs_ai AFTER INSERT ON search_docs BEGIN
  INSERT INTO search_fts_v2(rowid, container, author, title, body)
  VALUES (new.id, new.container, new.author, new.title, new.body);
END;

CREATE TRIGGER IF NOT EXISTS search_docs_ad AFTER DELETE ON search_docs BEGIN
  INSERT INTO search_fts_v2(search_fts_v2, rowid, container, author, title, body)
  VALUES ('delete', old.id, old.container, old.author, old.title, old.body);
END;

CREATE TRIGGER IF NOT EXISTS search_docs_au AFTER UPDATE ON search_docs BEGIN
  INSERT INTO search_fts_v2(search_fts_v2, rowid, container, author, title, body)
  VALUES ('delete', old.id, old.container, old.author, old.title, old.body);
  INSERT INTO search_fts_v2(rowid, container, author, title, body)
  VALUES (new.id, new.container, new.author, new.title, new.body);
END;

-- Durable deletion tombstones so pruning change_feed never loses deletion history
CREATE TABLE IF NOT EXISTS tombstones (
  source TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'removed_upstream',
  PRIMARY KEY (source, entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_tombstones_deleted ON tombstones(source, deleted_at DESC);

-- Additional metadata columns on open_asks and monday_updates
ALTER TABLE open_asks ADD COLUMN thread_ref TEXT;
ALTER TABLE open_asks ADD COLUMN channel_ref TEXT;
ALTER TABLE open_asks ADD COLUMN target_owner TEXT;
ALTER TABLE open_asks ADD COLUMN cleared_reason TEXT;
ALTER TABLE monday_updates ADD COLUMN parent_update_id TEXT;
CREATE INDEX IF NOT EXISTS idx_monday_updates_parent ON monday_updates(parent_update_id);

-- Turbo v2 covering and composite indexes for hot intelligence, search, and sync reads
CREATE INDEX IF NOT EXISTS idx_change_feed_source_kind_ts ON change_feed(source, kind, ts DESC);
CREATE INDEX IF NOT EXISTS idx_change_feed_owner_ts_covering ON change_feed(owner_user_id, ts DESC, source, kind, ref_id);
CREATE INDEX IF NOT EXISTS idx_open_asks_status_source ON open_asks(status, source, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_open_asks_ref ON open_asks(source, source_ref, status);
CREATE INDEX IF NOT EXISTS idx_open_asks_owner_status_upd ON open_asks(owner_user_id, status, updated_at DESC, source, source_ref);
CREATE INDEX IF NOT EXISTS idx_pumble_msg_active_ts ON pumble_messages(deleted, ts DESC);
CREATE INDEX IF NOT EXISTS idx_pumble_msg_channel_active_ts ON pumble_messages(channel_id, deleted, ts DESC);
CREATE INDEX IF NOT EXISTS idx_monday_items_active_upd ON monday_items(deleted, archived, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_monday_items_board_active ON monday_items(board_id, deleted, archived, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_amare_posts_active_created ON amare_posts(owner_user_id, deleted, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_drive_files_active_mod ON drive_files(owner_user_id, trashed, modified_at DESC);
