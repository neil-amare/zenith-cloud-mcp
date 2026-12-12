import { DurableObject } from "cloudflare:workers";

export interface LeaseAcquireResult {
  acquired: boolean;
  holder?: string;
  existingHolder?: string;
  expiresAtMs?: number;
}

/** Pure lease + cursor state machine usable inside SyncCoordinatorDO and unit tests */
export class SyncCoordinatorState {
  private readonly leases = new Map<string, { holder: string; expiresAtMs: number }>();
  private readonly cursors = new Map<string, Record<string, unknown>>();

  acquireLease(key: string, ttlMs: number, nowMs = Date.now()): LeaseAcquireResult {
    const cur = this.leases.get(key);
    if (cur && cur.expiresAtMs > nowMs) {
      return { acquired: false, existingHolder: cur.holder, expiresAtMs: cur.expiresAtMs };
    }
    const holder = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
    const expiresAtMs = nowMs + Math.max(ttlMs, 5_000);
    this.leases.set(key, { holder, expiresAtMs });
    return { acquired: true, holder, expiresAtMs };
  }

  releaseLease(key: string, holder: string): boolean {
    const cur = this.leases.get(key);
    if (!cur || cur.holder !== holder) return false;
    this.leases.delete(key);
    return true;
  }

  getCursor(key: string): Record<string, unknown> | null {
    return this.cursors.get(key) ?? null;
  }

  setCursor(key: string, value: Record<string, unknown>): void {
    this.cursors.set(key, value);
  }
}

export class SyncCoordinatorDO extends DurableObject {
  private initialized = false;

  private ensureTables() {
    if (this.initialized) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS do_leases (
        lease_key TEXT PRIMARY KEY,
        holder TEXT NOT NULL,
        expires_at_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS do_cursors (
        cursor_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    this.initialized = true;
  }

  async fetch(request: Request): Promise<Response> {
    this.ensureTables();
    const url = new URL(request.url);
    if (url.pathname === "/lease/acquire" && request.method === "POST") {
      const body = (await request.json()) as { key: string; ttlMs?: number };
      const nowMs = Date.now();
      const ttlMs = Math.max(Number(body.ttlMs || 180_000), 5_000);
      const rows = this.ctx.storage.sql
        .exec<{ holder: string; expires_at_ms: number }>("SELECT holder, expires_at_ms FROM do_leases WHERE lease_key = ?", body.key)
        .toArray();
      const existing = rows[0];
      if (existing && existing.expires_at_ms > nowMs) {
        return Response.json({ acquired: false, existingHolder: existing.holder, expiresAtMs: existing.expires_at_ms });
      }
      const holder = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
      const expiresAtMs = nowMs + ttlMs;
      this.ctx.storage.sql.exec(
        "INSERT INTO do_leases (lease_key, holder, expires_at_ms) VALUES (?, ?, ?) ON CONFLICT(lease_key) DO UPDATE SET holder = excluded.holder, expires_at_ms = excluded.expires_at_ms",
        body.key,
        holder,
        expiresAtMs,
      );
      return Response.json({ acquired: true, holder, expiresAtMs });
    }
    if (url.pathname === "/lease/release" && request.method === "POST") {
      const body = (await request.json()) as { key: string; holder: string };
      this.ctx.storage.sql.exec("DELETE FROM do_leases WHERE lease_key = ? AND holder = ?", body.key, body.holder);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/cursor" && request.method === "GET") {
      const key = url.searchParams.get("key") || "";
      const rows = this.ctx.storage.sql
        .exec<{ payload_json: string; updated_at: string }>("SELECT payload_json, updated_at FROM do_cursors WHERE cursor_key = ?", key)
        .toArray();
      if (!rows[0]) return Response.json({ found: false, cursor: null });
      return Response.json({ found: true, cursor: JSON.parse(rows[0].payload_json), updatedAt: rows[0].updated_at });
    }
    if (url.pathname === "/cursor" && request.method === "PUT") {
      const body = (await request.json()) as { key: string; cursor: Record<string, unknown> };
      const now = new Date().toISOString();
      this.ctx.storage.sql.exec(
        "INSERT INTO do_cursors (cursor_key, payload_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(cursor_key) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at",
        body.key,
        JSON.stringify(body.cursor),
        now,
      );
      return Response.json({ ok: true, updatedAt: now });
    }
    return new Response("Not found", { status: 404 });
  }
}
