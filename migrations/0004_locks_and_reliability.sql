-- Atomic D1 lock table for rotating OAuth refreshes and cron source leases
CREATE TABLE IF NOT EXISTS distributed_locks (
  lock_key TEXT PRIMARY KEY,
  holder TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  acquired_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_distributed_locks_exp ON distributed_locks(expires_at_ms);
