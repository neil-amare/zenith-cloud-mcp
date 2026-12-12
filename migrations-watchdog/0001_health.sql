-- 0001_health.sql: Dedicated Zenith Watchdog production monitoring schema
CREATE TABLE IF NOT EXISTS targets (
  target_id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL DEFAULT 'zenith',
  source TEXT NOT NULL,
  source_ref TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'landing_page',
  priority INTEGER NOT NULL DEFAULT 50,
  interval_s INTEGER NOT NULL DEFAULT 7200,
  next_due_ms INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  campaign_slug TEXT,
  expected_json TEXT NOT NULL DEFAULT '{}',
  updated_ms INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_targets_brand_url ON targets(brand_id, url);
CREATE INDEX IF NOT EXISTS idx_targets_due ON targets(enabled, next_due_ms, priority);

CREATE TABLE IF NOT EXISTS probe_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_id TEXT NOT NULL,
  checked_ms INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  http_status INTEGER NOT NULL DEFAULT 0,
  ttfb_ms INTEGER NOT NULL DEFAULT 0,
  cache_status TEXT NOT NULL DEFAULT '',
  final_url TEXT NOT NULL DEFAULT '',
  checkout_links_json TEXT NOT NULL DEFAULT '[]',
  tracking_json TEXT NOT NULL DEFAULT '{}',
  checks_json TEXT NOT NULL DEFAULT '[]',
  error_text TEXT
);
CREATE INDEX IF NOT EXISTS idx_results_target_ts ON probe_results(target_id, checked_ms DESC);
CREATE INDEX IF NOT EXISTS idx_results_retention ON probe_results(checked_ms);

CREATE TABLE IF NOT EXISTS target_health (
  target_id TEXT PRIMARY KEY,
  checked_ms INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  http_status INTEGER NOT NULL DEFAULT 0,
  ttfb_ms INTEGER NOT NULL DEFAULT 0,
  cache_status TEXT NOT NULL DEFAULT '',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  consecutive_passes INTEGER NOT NULL DEFAULT 0,
  checkout_links_count INTEGER NOT NULL DEFAULT 0,
  broken_checkout_count INTEGER NOT NULL DEFAULT 0,
  tracking_ok INTEGER NOT NULL DEFAULT 1,
  summary_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_target_health_verdict ON target_health(verdict, checked_ms DESC);

CREATE TABLE IF NOT EXISTS incidents (
  incident_id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL DEFAULT 'zenith',
  fingerprint TEXT NOT NULL,
  target_id TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  check_code TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  status TEXT NOT NULL DEFAULT 'open',
  title TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  opened_ms INTEGER NOT NULL,
  last_seen_ms INTEGER NOT NULL,
  ack_by TEXT,
  ack_ms INTEGER,
  resolved_ms INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_incident_active ON incidents(brand_id, fingerprint) WHERE resolved_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_incident_dash ON incidents(brand_id, status, severity, last_seen_ms DESC);

CREATE TABLE IF NOT EXISTS migration_pairs (
  pair_id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL DEFAULT 'zenith',
  slug TEXT NOT NULL,
  wp_url TEXT NOT NULL DEFAULT '',
  cms_url TEXT NOT NULL DEFAULT '',
  wp_target_id TEXT,
  cms_target_id TEXT,
  wp_ttfb_ms INTEGER,
  cms_ttfb_ms INTEGER,
  stage TEXT NOT NULL DEFAULT 'discovered',
  tracking_parity INTEGER NOT NULL DEFAULT 0,
  checkout_parity INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  updated_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_migration_brand_stage ON migration_pairs(brand_id, stage, slug);

CREATE TABLE IF NOT EXISTS health_snapshots (
  brand_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  generated_ms INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (brand_id, scope)
);
