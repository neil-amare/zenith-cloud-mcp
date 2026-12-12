CREATE TABLE IF NOT EXISTS incident_events (
  id INTEGER PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES incidents(incident_id),
  action TEXT NOT NULL CHECK (action IN ('claim', 'escalate')),
  actor TEXT NOT NULL,
  recorded_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS incident_events_latest ON incident_events(incident_id, action, id DESC);
CREATE TABLE IF NOT EXISTS migration_reviews (
  id INTEGER PRIMARY KEY,
  pair_id TEXT NOT NULL,
  wp_url TEXT NOT NULL,
  cms_url TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('hold', 'approved', 'switched', 'verified')),
  evidence TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  checked_links TEXT,
  browser_id INTEGER,
  valid_until_ms INTEGER,
  reviewed_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS migration_reviews_latest ON migration_reviews(pair_id, id DESC);
CREATE TABLE IF NOT EXISTS browser_checks (
  id INTEGER PRIMARY KEY,
  target_id TEXT NOT NULL,
  checked_ms INTEGER NOT NULL,
  device TEXT NOT NULL,
  report_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS browser_checks_latest ON browser_checks(target_id, checked_ms DESC);
