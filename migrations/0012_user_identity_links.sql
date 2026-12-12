-- 0012_user_identity_links.sql: Verified mapping from signed-in Zenith user_id to stable external account IDs per service
CREATE TABLE IF NOT EXISTS user_identity_links (
  user_id TEXT NOT NULL,
  service TEXT NOT NULL,
  workspace_ref TEXT NOT NULL DEFAULT '',
  external_id TEXT NOT NULL DEFAULT '',
  external_email TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  verified_by TEXT NOT NULL DEFAULT 'provider_api',
  status TEXT NOT NULL DEFAULT 'confirmed',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, service, workspace_ref)
);
CREATE INDEX IF NOT EXISTS idx_identity_links_service_ext ON user_identity_links(service, external_id);
CREATE INDEX IF NOT EXISTS idx_identity_links_email ON user_identity_links(service, external_email);
