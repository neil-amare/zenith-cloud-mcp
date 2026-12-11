/**
 * Atomic D1 distributed lock backed by `distributed_locks`.
 * Uses single-statement INSERT ... ON CONFLICT DO UPDATE WHERE expires_at_ms <= now
 * so only one concurrent Worker invocation can win the lock even under parallel refreshes.
 */
export async function acquireD1Lock(
  db: D1Database,
  lockKey: string,
  ttlMs: number,
): Promise<string | null> {
  const nowMs = Date.now();
  const expMs = nowMs + Math.max(ttlMs, 5_000);
  const holder = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
  const nowIso = new Date(nowMs).toISOString();
  try {
    const res = await db
      .prepare(
        `INSERT INTO distributed_locks (lock_key, holder, expires_at_ms, acquired_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(lock_key) DO UPDATE SET
           holder = excluded.holder,
           expires_at_ms = excluded.expires_at_ms,
           acquired_at = excluded.acquired_at
         WHERE distributed_locks.expires_at_ms <= ?5`,
      )
      .bind(lockKey, holder, expMs, nowIso, nowMs)
      .run();
    if (Number(res.meta?.changes || 0) > 0) {
      return holder;
    }
    return null;
  } catch {
    // If table hasn't been migrated in a test fake, return null so caller can degrade safely
    return null;
  }
}

export async function releaseD1Lock(db: D1Database, lockKey: string, holder: string): Promise<void> {
  try {
    await db
      .prepare("DELETE FROM distributed_locks WHERE lock_key = ?1 AND holder = ?2")
      .bind(lockKey, holder)
      .run();
  } catch {
    // Best-effort release
  }
}
