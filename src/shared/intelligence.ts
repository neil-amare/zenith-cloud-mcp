import { acquireD1Lock, releaseD1Lock } from "./locks.js";
import { extractLinks } from "./redaction.js";
import { sharedPumbleChannelSql } from "./syncScope.js";
import { WORKSPACE_USER_ID } from "./users.js";

export interface FtsDoc {
  docKey: string;
  ownerUserId?: string;
  source: string;
  refId: string;
  container: string;
  author: string;
  ts: string;
  title: string;
  body: string;
  link?: string | null;
}

export type NaiveTimezonePolicy = "UTC" | "Asia/Manila" | "reject";

export interface ParsedUtcTimestamp {
  isoUtc: string;
  tsMs: number;
}

export function parseUtcTimestamp(
  raw: string | number | null | undefined,
  opts: { naiveTimezone: NaiveTimezonePolicy; numericUnit?: "ms" | "s" | "auto" },
): ParsedUtcTimestamp | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const ms = opts.numericUnit === "s" ? raw * 1000 : opts.numericUnit === "auto" && raw < 1e11 ? raw * 1000 : raw;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return { isoUtc: d.toISOString(), tsMs: d.getTime() };
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d{10,13}$/.test(s)) {
    return parseUtcTimestamp(Number(s), opts);
  }
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : { isoUtc: new Date(ms).toISOString(), tsMs: ms };
  }
  if (opts.naiveTimezone === "reject") return null;
  const isoish = s.includes("T") ? s : s.replace(" ", "T");
  const suffix = opts.naiveTimezone === "Asia/Manila" ? "+08:00" : "Z";
  const ms = Date.parse(`${isoish}${suffix}`);
  return Number.isNaN(ms) ? null : { isoUtc: new Date(ms).toISOString(), tsMs: ms };
}

export function manilaClockParts(utcDate: Date): { year: number; month: number; day: number; hour: number; minute: number; dateKey: string } {
  const pht = new Date(utcDate.getTime() + 8 * 3600_000);
  const year = pht.getUTCFullYear();
  const month = pht.getUTCMonth() + 1;
  const day = pht.getUTCDate();
  const hour = pht.getUTCHours();
  const minute = pht.getUTCMinutes();
  const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, hour, minute, dateKey };
}

export function formatManilaIso(raw: string | number | null | undefined): string | null {
  const parsed = parseUtcTimestamp(raw, { naiveTimezone: "UTC", numericUnit: "auto" });
  if (!parsed) return null;
  const pht = new Date(parsed.tsMs + 8 * 3600_000);
  return `${pht.toISOString().slice(0, 16).replace("T", " ")} PHT`;
}

const MAX_FUTURE_SKEW_MS = 10 * 60_000;

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): { value: T; corrupt: boolean } {
  if (!raw) return { value: fallback, corrupt: false };
  try {
    return { value: JSON.parse(raw) as T, corrupt: false };
  } catch {
    return { value: fallback, corrupt: true };
  }
}

export function normalizeIsoUtc(raw: string | number | null | undefined, assumeOffsetHours = 0): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const ms = raw < 1e11 ? raw * 1000 : raw;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const s = String(raw).trim();
  if (!s) return null;
  // Bare numeric epoch string (10-digit seconds or 13-digit ms) - prevents RangeError in Date.parse (SE-02)
  if (/^\d{10,13}$/.test(s)) {
    const num = Number(s);
    if (!Number.isFinite(num) || num <= 0) return null;
    const ms = s.length <= 10 ? num * 1000 : num;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  // Already has timezone info (Z or +HH:MM / -HH:MM)
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  // RFC 2822 / non-ISO strings (e.g. "Wed, 10 Dec 2026 09:00:00 +0800" or GMT) (SE-12)
  if (/[a-z]{3},\s+\d{1,2}\s+[a-z]{3}/i.test(s) || /\b(GMT|UTC)\b/i.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  // Naive ISO date-time (e.g. WordPress modified in local timezone, or "YYYY-MM-DD HH:MM:SS")
  const isoish = s.includes("T") ? s : s.replace(" ", "T");
  const sign = assumeOffsetHours >= 0 ? "+" : "-";
  const absH = String(Math.abs(assumeOffsetHours)).padStart(2, "0");
  const withTz = assumeOffsetHours === 0 ? `${isoish}Z` : `${isoish}${sign}${absH}:00`;
  const ms = Date.parse(withTz);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export function clampWatermarkIso(raw: string | number | null | undefined, nowMs = Date.now()): string | null {
  const iso = normalizeIsoUtc(raw);
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  // Reject future clock-skew timestamps so a bad date can never freeze a source forever (SE-13)
  if (ms > nowMs + MAX_FUTURE_SKEW_MS) return new Date(nowMs).toISOString();
  return iso;
}

export function maxIsoTimestamp(a: string | null | undefined, b: string | null | undefined, nowMs = Date.now()): string | null {
  const na = clampWatermarkIso(a, nowMs);
  const nb = clampWatermarkIso(b, nowMs);
  if (!na) return nb;
  if (!nb) return na;
  return Date.parse(na) >= Date.parse(nb) ? na : nb;
}

export function shortStableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function isSuspectRoundCount(count: number | null | undefined, expected: number | null | undefined): boolean {
  if (typeof count !== "number" || count <= 0) return false;
  if (typeof expected === "number" && expected > 0) return count !== expected;
  return [20, 25, 30, 50, 100].includes(count);
}

export function isCampaignActiveAt(
  c: { status?: string | null; publishStatus?: string | null; startAt?: string | null; endAt?: string | null; timing?: string | null },
  nowMs = Date.now(),
): boolean {
  const st = String(c.publishStatus || c.status || "").toLowerCase();
  if (st !== "published") return false;
  if (c.timing) {
    return String(c.timing).toLowerCase() === "running";
  }
  const startMs = c.startAt ? Date.parse(c.startAt) : Number.NEGATIVE_INFINITY;
  const endMs = c.endAt ? Date.parse(c.endAt) : Number.POSITIVE_INFINITY;
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
  return startMs <= nowMs && nowMs < endMs;
}

export function isDraftInWindowAt(
  c: { status?: string | null; publishStatus?: string | null; startAt?: string | null; endAt?: string | null; timing?: string | null },
  nowMs = Date.now(),
): boolean {
  const st = String(c.publishStatus || c.status || "").toLowerCase();
  if (st !== "draft") return false;
  if (c.timing) {
    return String(c.timing).toLowerCase() === "running";
  }
  const startMs = c.startAt ? Date.parse(c.startAt) : Number.NEGATIVE_INFINITY;
  const endMs = c.endAt ? Date.parse(c.endAt) : Number.POSITIVE_INFINITY;
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
  return startMs <= nowMs && nowMs < endMs;
}

export function resolvePumbleMentions(text: string, peopleById: ReadonlyMap<string, string>): string {
  if (!text || !text.includes("<<@")) return text;
  return text.replace(/<<@([0-9a-f]{16,32})>>/gi, (_m, id: string) => {
    const name = peopleById.get(id) || peopleById.get(id.toLowerCase());
    return name ? `@${name}` : `@${id.slice(-6)}`;
  });
}

export function sanitizeFtsQuery(raw: string): string {
  // Preserve single-character alphanumeric tokens and keep #/@-prefixed identifiers (e.g. "#1135", "@owner", "A/B")
  const tokens = raw
    .replace(/[#@]+([\p{L}\p{N}_.-]+)/gu, "$1")
    .replace(/[^\p{L}\p{N}_.-]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 1)
    .slice(0, 8);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t.replace(/"/g, "")}"*`).join(" AND ");
}

export function sanitizeFtsQueryRelaxed(raw: string): string {
  const tokens = raw
    .replace(/[#@]+([\p{L}\p{N}_.-]+)/gu, "$1")
    .replace(/[^\p{L}\p{N}_.-]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  if (tokens.length <= 1) return "";
  return tokens.map((t) => `"${t.replace(/"/g, "")}"*`).join(" OR ");
}

const lastFtsWriteMsByDb = new WeakMap<object, number>();
const ftsGenByDb = new WeakMap<object, number>();
const REPLICA_WRITE_GRACE_MS = 10_000;

function markFtsWrite(db: D1Database): void {
  const key = db as unknown as object;
  lastFtsWriteMsByDb.set(key, Date.now());
  ftsGenByDb.set(key, (ftsGenByDb.get(key) ?? 0) + 1);
}

export function getLocalFtsGeneration(db: D1Database): number {
  return ftsGenByDb.get(db as unknown as object) ?? 0;
}

function prepareSearchWrites(db: D1Database, docs: FtsDoc[]) {
  const nowIso = new Date().toISOString();
  // Pack 7 rows per INSERT statement (7 * 12 = 84 bound params, below D1's 100-param limit per statement)
  const v2Stmts: D1PreparedStatement[] = [];
  const ROWS_PER_STMT = 7;
  for (let i = 0; i < docs.length; i += ROWS_PER_STMT) {
    const chunk = docs.slice(i, i + ROWS_PER_STMT);
    const placeholders: string[] = [];
    const binds: unknown[] = [];
    let p = 1;
    for (const d of chunk) {
      const parsed = parseUtcTimestamp(d.ts, { naiveTimezone: "UTC", numericUnit: "auto" });
      const tsIso = parsed?.isoUtc || d.ts || "";
      const tsMs = parsed?.tsMs || 0;
      placeholders.push(`(?${p}, ?${p + 1}, ?${p + 2}, ?${p + 3}, ?${p + 4}, ?${p + 5}, ?${p + 6}, ?${p + 7}, ?${p + 8}, ?${p + 9}, ?${p + 10}, 0, ?${p + 11})`);
      binds.push(d.docKey, d.ownerUserId || WORKSPACE_USER_ID, d.source, d.refId, d.container, d.author, tsMs, tsIso, d.title, d.body, d.link ?? null, nowIso);
      p += 12;
    }
    v2Stmts.push(
      db
        .prepare(
          `INSERT INTO search_docs (doc_key, owner_user_id, source, ref_id, container, author, ts_ms, ts_iso, title, body, link, deleted, updated_at)
           VALUES ${placeholders.join(", ")}
           ON CONFLICT(doc_key) DO UPDATE SET
             owner_user_id = excluded.owner_user_id,
             source = excluded.source,
             ref_id = excluded.ref_id,
             container = excluded.container,
             author = excluded.author,
             ts_ms = excluded.ts_ms,
             ts_iso = excluded.ts_iso,
             title = excluded.title,
             body = excluded.body,
             link = COALESCE(excluded.link, search_docs.link),
             deleted = 0,
             updated_at = excluded.updated_at
           WHERE search_docs.owner_user_id IS NOT excluded.owner_user_id
              OR search_docs.source IS NOT excluded.source
              OR search_docs.ref_id IS NOT excluded.ref_id
              OR search_docs.container IS NOT excluded.container
              OR search_docs.author IS NOT excluded.author
              OR search_docs.ts_ms IS NOT excluded.ts_ms
              OR search_docs.ts_iso IS NOT excluded.ts_iso
              OR search_docs.title IS NOT excluded.title
              OR search_docs.body IS NOT excluded.body
              OR search_docs.link IS NOT COALESCE(excluded.link, search_docs.link)
              OR search_docs.deleted IS NOT excluded.deleted`,
        )
        .bind(...binds),
    );
  }
  return v2Stmts;
}

export async function upsertFtsDocs(db: D1Database, docs: FtsDoc[]): Promise<number> {
  if (docs.length === 0) return 0;
  markFtsWrite(db);
  try {
    const v2Stmts = prepareSearchWrites(db, docs);
    for (let i = 0; i < v2Stmts.length; i += 80) {
      await db.batch(v2Stmts.slice(i, i + 80));
    }
    return docs.length;
  } catch (error) {
    if (!/no such table:\s*(search_docs|search_fts_v2)/i.test(String(error))) throw error;
  }
  const stmts: D1PreparedStatement[] = [];
  for (const d of docs) {
    stmts.push(db.prepare("DELETE FROM search_fts WHERE doc_key = ?1").bind(d.docKey));
    stmts.push(
      db
        .prepare(
          "INSERT INTO search_fts (doc_key, owner_user_id, source, ref_id, container, author, ts, title, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )
        .bind(d.docKey, d.ownerUserId || WORKSPACE_USER_ID, d.source, d.refId, d.container, d.author, d.ts, d.title, d.body.slice(0, 4000)),
    );
  }
  for (let i = 0; i < stmts.length; i += 60) {
    await db.batch(stmts.slice(i, i + 60));
  }
  return docs.length;
}

export async function deleteFtsDocKeys(db: D1Database, docKeys: string[]): Promise<number> {
  if (docKeys.length === 0) return 0;
  markFtsWrite(db);
  const nowIso = new Date().toISOString();
  const v2Stmts = docKeys.map((k) =>
    db.prepare("UPDATE search_docs SET deleted = 1, updated_at = ?2 WHERE doc_key = ?1").bind(k, nowIso),
  );
  try {
    for (let i = 0; i < v2Stmts.length; i += 80) {
      await db.batch(v2Stmts.slice(i, i + 80));
    }
  } catch {
    // Fallback to legacy FTS table
  }
  const legacy = docKeys.map((k) => db.prepare("DELETE FROM search_fts WHERE doc_key = ?1").bind(k));
  for (let i = 0; i < legacy.length; i += 80) {
    await db.batch(legacy.slice(i, i + 80)).catch(() => {});
  }
  return docKeys.length;
}

export async function recordTombstones(
  db: D1Database,
  items: Array<{ source: string; entityType: string; entityId: string; reason?: string }>,
): Promise<number> {
  if (items.length === 0) return 0;
  const nowIso = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  const ROWS_PER_STMT = 18;
  for (let i = 0; i < items.length; i += ROWS_PER_STMT) {
    const chunk = items.slice(i, i + ROWS_PER_STMT);
    const placeholders: string[] = [];
    const binds: unknown[] = [];
    let p = 1;
    for (const it of chunk) {
      placeholders.push(`(?${p}, ?${p + 1}, ?${p + 2}, ?${p + 3}, ?${p + 4})`);
      binds.push(it.source, it.entityType, it.entityId, nowIso, it.reason || "removed_upstream");
      p += 5;
    }
    stmts.push(
      db
        .prepare(
          `INSERT INTO tombstones (source, entity_type, entity_id, deleted_at, reason)
           VALUES ${placeholders.join(", ")}
           ON CONFLICT(source, entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at, reason = excluded.reason`,
        )
        .bind(...binds),
    );
  }
  try {
    for (let i = 0; i < stmts.length; i += 80) {
      await db.batch(stmts.slice(i, i + 80));
    }
  } catch {
    // Pre-0008 mock DB without tombstones table
  }
  return items.length;
}

const REPAIR_LOCK = "lock:fts:rebuild";
const REPAIR_STATE = "fts_rebuild_state";
const PAGE_SIZE = 350;

const stores = [
  {
    name: "pumble", key: "'pumble:' || r.id",
    from: `pumble_messages r JOIN pumble_channels c ON c.id=r.channel_id
      WHERE r.deleted=0 AND ${sharedPumbleChannelSql}`,
    fields: `c.name AS container, COALESCE(r.author_name,'') AS author, r.ts,
      c.name AS title, r.text AS body, c.captured_at AS parentVersion`,
  },
  {
    name: "monday", key: "'monday:' || r.id",
    from: `monday_items r LEFT JOIN monday_boards b ON b.id=r.board_id
      WHERE r.deleted=0 AND r.archived=0 AND lower(COALESCE(b.kind,''))<>'private'`,
    fields: `COALESCE(b.name,r.board_id) AS container, COALESCE(r.creator,'') AS author,
      COALESCE(r.updated_at,'') AS ts, r.name AS title, r.search_text AS body, b.captured_at AS parentVersion`,
  },
  {
    name: "monday_update", key: "'monday_update:' || r.id",
    from: `monday_updates r LEFT JOIN monday_boards b ON b.id=r.board_id
      WHERE lower(COALESCE(b.kind,''))<>'private'`,
    fields: `r.item_id AS itemId, r.item_name AS container, r.author_name AS author,
      r.created_at AS ts, r.item_name AS title, r.body, b.captured_at AS parentVersion`,
  },
  {
    name: "amare", key: "'amare:' || r.owner_user_id || ':' || r.id",
    from: "amare_posts r WHERE r.deleted=0",
    fields: `r.owner_user_id AS ownerUserId, COALESCE(NULLIF(r.conv_name,''),r.conv_id) AS container, r.author_name AS author,
      r.created_at AS ts, r.conv_name AS title, r.body, NULL AS parentVersion`,
  },
  {
    name: "gmail", key: "'gmail:' || r.owner_user_id || ':' || r.id",
    from: "gmail_messages r WHERE 1",
    fields: `r.owner_user_id AS ownerUserId, r.account_email AS container, r.sender AS author,
      r.ts, r.subject AS title, r.subject || ' ' || r.snippet AS body, NULL AS parentVersion`,
  },
  {
    name: "drive", key: "'drive:' || r.owner_user_id || ':' || r.id",
    from: "drive_files r WHERE r.trashed=0",
    fields: `r.owner_user_id AS ownerUserId, r.account_email AS container, '' AS author,
      r.modified_at AS ts, r.name AS title, r.web_view_link AS link,
      r.name || ' ' || r.mime_type || ' ' || COALESCE(r.web_view_link,'') AS body, NULL AS parentVersion`,
  },
] as const;

interface StoreRow {
  cursor: number;
  version: string;
  parentVersion: string | null;
  docKey: string;
  ownerUserId?: string;
  id: string;
  itemId?: string;
  container: string;
  author: string;
  ts: string | number;
  title: string;
  body: string;
  link?: string | null;
}

const emptyCounts = {
  pumble: 0, monday: 0, mondayUpdates: 0, amare: 0, gmail: 0, drive: 0,
  wordpress: 0, checkout: 0, cms: 0, klaviyo: 0,
};

interface RepairProgress {
  status: "in_progress";
  startedAt: string;
  store: number;
  cursor: number;
  counts: typeof emptyCounts;
  snapshotRevision?: string;
}

export async function searchRepairPending(db: D1Database) {
  const state = await getSourceSnapshot<{ status: string }>(db, REPAIR_STATE);
  return state?.payload?.status === "in_progress" || state?.payload?.status === "queued";
}

export async function queueEmptyIndexRepair(db: D1Database): Promise<boolean> {
  try {
    if (await db.prepare("SELECT 1 FROM search_docs WHERE deleted=0 LIMIT 1").first()) return false;
  } catch (error) {
    // Legacy indexes support reads and writes but lack the repair tables.
    if (/no such table:.*search_docs/i.test(String(error))) return false;
    throw error;
  }
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO source_snapshots(kind,payload_json,updated_at)
    SELECT 'fts_rebuild_state','{"status":"queued"}',?1
    WHERE NOT EXISTS (SELECT 1 FROM search_docs WHERE deleted=0)
    ON CONFLICT(kind) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at
    WHERE json_extract(source_snapshots.payload_json,'$.status')='complete'`).bind(now).run();
  return true;
}

const snapshotQuery = `SELECT kind, payload_json, updated_at FROM source_snapshots
  WHERE kind IN ('wordpress_pages', 'checkout_state', 'checkout_overview', 'cms_summary', 'klaviyo_summary')
  ORDER BY kind`;

type SearchSnapshot = { kind: string; payload_json: string; updated_at: string };

function snapshotDocs(snapshots: SearchSnapshot[]) {
  const snapByKind = new Map<string, { payload: unknown; updatedAt: string }>();
  const authoritative = new Set<string>();
  for (const s of snapshots) {
    const parsed = safeJsonParse<unknown>(s.payload_json, null);
    if (parsed.corrupt || !parsed.value || typeof parsed.value !== "object") throw new Error(`Invalid search snapshot: ${s.kind}`);
    const value = parsed.value as Record<string, unknown>;
    if (s.kind === "wordpress_pages" && Array.isArray(value)) authoritative.add("wordpress");
    if (value.complete === true) {
      if (s.kind === "checkout_state" && Array.isArray(value.pages) && Array.isArray(value.offers)) authoritative.add("checkout");
      if (s.kind === "cms_summary" && Array.isArray(value.publishedPagesList) && Array.isArray(value.activeCampaigns)) authoritative.add("cms");
      if (s.kind === "klaviyo_summary" && Array.isArray(value.allCampaigns) && Array.isArray(value.flows)) authoritative.add("klaviyo");
    }
    snapByKind.set(s.kind, { payload: parsed.value, updatedAt: s.updated_at });
  }
  const wpSnap = (snapByKind.get("wordpress_pages") ?? null) as { payload: Array<{ id?: number; slug?: string; title?: string; modified?: string; status?: string }>; updatedAt: string } | null;
  const chkSnap = (snapByKind.get("checkout_state") ?? snapByKind.get("checkout_overview") ?? null) as { payload: { pages?: Array<Record<string, string>>; offers?: Array<Record<string, string>> }; updatedAt: string } | null;
  const cmsSnap = (snapByKind.get("cms_summary") ?? null) as { payload: { activeCampaigns?: Array<{ slug?: string; status?: string; endAt?: string }> }; updatedAt: string } | null;
  const klavSnap = (snapByKind.get("klaviyo_summary") ?? null) as { payload: { recentCampaigns?: Array<{ id?: string; name?: string; status?: string; updated?: string; sendTime?: string }>; flows?: Array<{ id?: string; name?: string; status?: string; updated?: string }> }; updatedAt: string } | null;

  const docs: FtsDoc[] = [];
  let wpCount = 0;
  let chkCount = 0;
  let cmsCount = 0;
  let klavCount = 0;

  for (const p of wpSnap?.payload || []) {
    const id = String(p.id ?? p.slug ?? "");
    if (!id) continue;
    wpCount++;
    docs.push({ docKey: `wordpress:${id}`, ownerUserId: WORKSPACE_USER_ID, source: "wordpress", refId: id, container: "lp.tryzenith.ph", author: "", ts: String(p.modified || wpSnap?.updatedAt || ""), title: String(p.title || p.slug || id), body: `${p.slug || ""} ${p.title || ""} ${p.status || ""}`, link: p.slug ? `https://lp.tryzenith.ph/${p.slug}/` : null });
  }
  for (const row of chkSnap?.payload?.pages || []) {
    const key = row._href || JSON.stringify(row).slice(0, 64);
    chkCount++;
    docs.push({ docKey: `checkout:page:${key}`, ownerUserId: WORKSPACE_USER_ID, source: "checkout", refId: key, container: "checkout_pages", author: "", ts: chkSnap?.updatedAt || "", title: Object.values(row)[0] || "checkout page", body: JSON.stringify(row), link: row._href || null });
  }
  for (const row of chkSnap?.payload?.offers || []) {
    const key = row._href || JSON.stringify(row).slice(0, 64);
    chkCount++;
    docs.push({ docKey: `checkout:offer:${key}`, ownerUserId: WORKSPACE_USER_ID, source: "checkout", refId: key, container: "checkout_offers", author: "", ts: chkSnap?.updatedAt || "", title: Object.values(row)[0] || "checkout offer", body: JSON.stringify(row), link: row._href || null });
  }
  for (const camp of cmsSnap?.payload?.activeCampaigns || []) {
    const slug = String(camp.slug || "");
    if (!slug) continue;
    cmsCount++;
    docs.push({ docKey: `cms:campaign:${slug}`, ownerUserId: WORKSPACE_USER_ID, source: "cms", refId: slug, container: "cms_campaigns", author: "", ts: String(camp.endAt || cmsSnap?.updatedAt || ""), title: slug, body: `campaign ${slug} ${camp.status || ""}` });
  }
  const cmsPagesForFts = (cmsSnap?.payload as { publishedPagesList?: Array<{ id?: string; slug?: string; title?: string }>; recentPages?: Array<{ id?: string; slug?: string; status?: string; updatedAt?: string }> } | undefined)?.publishedPagesList
    || (cmsSnap?.payload as { recentPages?: Array<{ id?: string; slug?: string; status?: string; updatedAt?: string }> } | undefined)?.recentPages
    || [];
  for (const p of cmsPagesForFts) {
    const key = String(p.slug || p.id || "");
    if (!key) continue;
    cmsCount++;
    docs.push({ docKey: `cms:page:${key}`, ownerUserId: WORKSPACE_USER_ID, source: "cms", refId: key, container: "cms_landing_pages", author: "", ts: String((p as { updatedAt?: string }).updatedAt || cmsSnap?.updatedAt || ""), title: String((p as { title?: string }).title || key), body: `landing_page ${p.slug || ""} ${(p as { title?: string }).title || ""}`, link: p.slug ? `https://promo.tryzenith.ph/${p.slug}/` : null });
  }
  const klavCampsForFts = (klavSnap?.payload as { allCampaigns?: Array<{ id?: string; name?: string; status?: string; updated?: string; sendTime?: string }>; recentCampaigns?: Array<{ id?: string; name?: string; status?: string; updated?: string; sendTime?: string }> } | undefined)?.allCampaigns
    || klavSnap?.payload?.recentCampaigns
    || [];
  for (const c of klavCampsForFts) {
    if (!c.id) continue;
    klavCount++;
    docs.push({ docKey: `klaviyo:campaign:${c.id}`, ownerUserId: WORKSPACE_USER_ID, source: "klaviyo", refId: c.id, container: "klaviyo_campaigns", author: "", ts: String(c.updated || c.sendTime || klavSnap?.updatedAt || ""), title: String(c.name || c.id), body: `${c.name || ""} ${c.status || ""}` });
  }
  for (const f of klavSnap?.payload?.flows || []) {
    if (!f.id) continue;
    klavCount++;
    docs.push({ docKey: `klaviyo:flow:${f.id}`, ownerUserId: WORKSPACE_USER_ID, source: "klaviyo", refId: f.id, container: "klaviyo_flows", author: "", ts: String(f.updated || klavSnap?.updatedAt || ""), title: String(f.name || f.id), body: `${f.name || ""} ${f.status || ""}` });
  }

  return { docs, authoritative, counts: { wordpress: wpCount, checkout: chkCount, cms: cmsCount, klaviyo: klavCount } };
}

// Personal Monday copies come from live account sync. Only the workspace
// copies can be reconstructed from the shared Monday tables.
function repairScope(source: string) {
  return source === "monday" || source === "monday_update"
    ? " AND owner_user_id = '__workspace__'"
    : "";
}

function verifySearchCoverage(db: D1Database, docs: FtsDoc[]) {
  const mismatches = stores.map(store => {
    const owner = PRIVATE_USER_SOURCES.has(store.name) ? "r.owner_user_id" : "'__workspace__'";
    return `EXISTS (
      SELECT count(*) FROM (
        SELECT ${store.key} AS doc_key, ${owner} AS owner_user_id FROM ${store.from}
      ) eligible LEFT JOIN search_docs d ON d.doc_key=eligible.doc_key
        AND d.owner_user_id=eligible.owner_user_id AND d.source='${store.name}' AND d.deleted=0
      HAVING count(*) <> count(d.id) OR count(*) <> (
        SELECT count(*) FROM search_docs WHERE source='${store.name}' AND deleted=0${repairScope(store.name)}
      )
    )`;
  });
  // Run in the same batch as the final checkpoint. An earlier page may have
  // changed while a later source was being repaired.
  mismatches.push(`EXISTS (SELECT 1 FROM json_each(?1) k WHERE NOT EXISTS (
    SELECT 1 FROM search_docs d WHERE d.doc_key=k.value AND d.deleted=0 AND d.owner_user_id=?2
  ))`);
  return db.prepare(`UPDATE source_snapshots SET payload_json='{"status":"queued"}'
    WHERE kind='fts_rebuild_state' AND (${mismatches.join(" OR ")})`)
    .bind(JSON.stringify(docs.map(doc => doc.docKey)), WORKSPACE_USER_ID);
}

export async function rebuildFtsFromStore(db: D1Database, maxPages = Infinity) {
  const holder = await acquireD1Lock(db, REPAIR_LOCK, 60_000);
  if (!holder) throw new Error("Search repair is already running or the lease is unavailable");
  try {
    const previous = await getSourceSnapshot<RepairProgress>(db, REPAIR_STATE);
    const saved = previous?.payload;
    const progress: RepairProgress = saved?.status === "in_progress" && saved.counts && Number.isInteger(saved.store)
      ? saved
      : { status: "in_progress", startedAt: new Date().toISOString(), store: 0, cursor: 0, counts: { ...emptyCounts } };

    // D1 rolls back the whole batch if the lease or source revision changed.
    // A failed check violates source_snapshots.payload_json's NOT NULL constraint.
    const commit = async (writes: D1PreparedStatement[], state: object, check = "1", params: (number | string)[] = []) => {
      const now = Date.now();
      const checkpoint = db.prepare(`INSERT INTO source_snapshots(kind, payload_json, updated_at)
        VALUES ('fts_rebuild_state', CASE WHEN
          EXISTS (SELECT 1 FROM distributed_locks WHERE lock_key='lock:fts:rebuild' AND holder=?1
            AND expires_at_ms > (julianday('now') - 2440587.5) * 86400000)
          AND (${check}) THEN ?2 END, ?3)
        ON CONFLICT(kind) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at`)
        .bind(holder, JSON.stringify(state), new Date(now).toISOString(), ...params);
      const renew = db.prepare("UPDATE distributed_locks SET expires_at_ms=?1 WHERE lock_key=?2 AND holder=?3")
        .bind(now + 60_000, REPAIR_LOCK, holder);
      const batch = await db.batch([checkpoint, renew, ...writes]);
      if (writes.length) markFtsWrite(db);
      return batch;
    };

    await commit([], progress);
    const people = new Map<string, string>();
    if (progress.store === 0) {
      const rows = await db.prepare("SELECT id, COALESCE(NULLIF(display_name,''),name) AS name FROM pumble_people")
        .all<{ id: string; name: string }>();
      for (const row of rows.results) people.set(row.id, row.name);
    }

    let pages = 0;
    while (progress.store < stores.length) {
      const store = stores[progress.store];
      const page = (param: string) => `SELECT r.rowid AS cursor, r.id, r.captured_at AS version, ${store.key} AS docKey, ${store.fields}
        FROM ${store.from} AND r.rowid > ${param} ORDER BY r.rowid LIMIT ${PAGE_SIZE}`;
      const cursor = progress.cursor;
      const { results } = await db.prepare(page("?1")).bind(cursor).all<StoreRow>();
      const docs = results.map((r): FtsDoc => ({
        docKey: r.docKey,
        ownerUserId: r.ownerUserId,
        source: store.name,
        refId: r.itemId ?? r.id,
        container: r.container,
        author: r.author,
        ts: typeof r.ts === "number" ? parseUtcTimestamp(r.ts, { naiveTimezone: "UTC", numericUnit: "auto" })?.isoUtc ?? "" : r.ts,
        title: r.title,
        body: (store.name === "pumble" ? resolvePumbleMentions(r.body, people) : r.body).slice(0, 3000),
        link: r.link,
      }));
      const countKey = store.name === "monday_update" ? "mondayUpdates" : store.name;
      progress.counts[countKey] += docs.length;
      const writes = prepareSearchWrites(db, docs);
      if (results.length < PAGE_SIZE) {
        writes.push(db.prepare(`DELETE FROM search_docs WHERE source=?1${repairScope(store.name)}
          AND doc_key NOT IN (SELECT ${store.key} FROM ${store.from})`).bind(store.name));
        progress.store++;
        progress.cursor = 0;
      } else {
        progress.cursor = results[results.length - 1].cursor;
      }
      const revision = results.map(r => [r.cursor, r.docKey, r.version, r.parentVersion]);
      const check = `(SELECT json_group_array(json_array(cursor,docKey,version,parentVersion))
        FROM (${page("?4")})) = ?5`;
      await commit(writes, progress, check, [cursor, JSON.stringify(revision)]);
      if (++pages >= maxPages) return null;
    }

    const { results } = await db.prepare(snapshotQuery).all<SearchSnapshot>();
    const { docs, counts, authoritative } = snapshotDocs(results);
    const revision = JSON.stringify(results.map(row => [row.kind, row.updated_at]));
    const check = `(SELECT json_group_array(json_array(kind,updated_at)) FROM (${snapshotQuery})) = ?4
      AND NOT EXISTS (SELECT 1 FROM distributed_locks
        WHERE lock_key IN ('sync:lease:wordpress','sync:lease:cms','sync:lease:klaviyo','sync:lease:checkout')
        AND expires_at_ms > (julianday('now') - 2440587.5) * 86400000)`;
    if (progress.snapshotRevision !== revision) {
      progress.snapshotRevision = revision;
      progress.cursor = 0;
    }
    for (let i = progress.cursor; i < docs.length; i += PAGE_SIZE) {
      progress.cursor = i + PAGE_SIZE;
      await commit(prepareSearchWrites(db, docs.slice(i, i + PAGE_SIZE)), progress, check, [revision]);
      if (++pages >= maxPages) return null;
    }
    const prune: D1PreparedStatement[] = [];
    for (const source of authoritative) {
      const keys = docs.filter(doc => doc.source === source).map(doc => doc.docKey);
      prune.push(db.prepare(`DELETE FROM search_docs WHERE source=?1
        AND doc_key NOT IN (SELECT value FROM json_each(?2))`).bind(source, JSON.stringify(keys)));
    }
    const indexed = { ...progress.counts, ...counts };
    const totalDocs = Object.values(indexed).reduce((sum, count) => sum + count, 0);
    const batch = await commit([...prune, verifySearchCoverage(db, docs)], {
      status: "complete", completedAt: new Date().toISOString(), totalDocs, counts: indexed,
    }, check, [revision]);
    if (batch.at(-1)?.meta?.changes) return null;
    return indexed;
  } finally {
    await releaseD1Lock(db, REPAIR_LOCK, holder);
  }
}

export const PRIVATE_USER_SOURCES = new Set(["amare", "gmail", "drive"]);

export async function queryFts(db: D1Database, query: string, sources?: string[], limit = 30, actorUserId: string = WORKSPACE_USER_ID) {
  const match = sanitizeFtsQuery(query);
  if (!match) return [];
  const cap = Math.min(Math.max(limit, 1), 100);
  // Private sources (amare, gmail, drive) are strictly scoped to actorUserId (never fall back to __workspace__).
  // Shared company sources (pumble, monday, wordpress, checkout, cms, klaviyo) allow actorUserId OR __workspace__.
  const ownerClause = `(d.owner_user_id = ?2 OR (d.owner_user_id = ?3 AND d.source NOT IN ('amare', 'gmail', 'drive')))
    AND (d.source <> 'pumble' OR EXISTS (
      SELECT 1 FROM pumble_messages m JOIN pumble_channels c ON c.id=m.channel_id
      WHERE m.id=d.ref_id AND m.deleted=0 AND ${sharedPumbleChannelSql}
    ))
    AND (d.owner_user_id <> ?3 OR d.source <> 'monday' OR EXISTS (
      SELECT 1 FROM monday_items i LEFT JOIN monday_boards b ON b.id=i.board_id
      WHERE i.id=d.ref_id AND i.deleted=0 AND i.archived=0 AND lower(COALESCE(b.kind,''))<>'private'
    ))
    AND (d.owner_user_id <> ?3 OR d.source <> 'monday_update' OR EXISTS (
      SELECT 1 FROM monday_updates u LEFT JOIN monday_boards b ON b.id=u.board_id
      WHERE u.id=substr(d.doc_key,length('monday_update:')+1) AND lower(COALESCE(b.kind,''))<>'private'
    ))`;
  const lastWrite = lastFtsWriteMsByDb.get(db as unknown as object) ?? 0;
  const canUseReplica =
    Date.now() - lastWrite > REPLICA_WRITE_GRACE_MS &&
    typeof (db as unknown as { withSession?: (c?: string) => D1Database }).withSession === "function";

  type FtsRow = { doc_key: string; source: string; ref_id: string; container: string; author: string; ts: string; title: string; snippet: string; link?: string | null; rank_score: number };
  const srcList = [...new Set(sources)];
  const fields = `d.doc_key, d.source, d.ref_id, d.container, d.author, d.ts_iso AS ts, d.title,
    substr(d.body, 1, 280) AS snippet, d.link`;
  const score = "bm25(search_fts_v2, 1.0, 1.0, 3.0, 1.0) - COALESCE(d.ts_ms, 0) / 1e14";
  const matching = `FROM search_fts_v2 JOIN search_docs d ON d.id=search_fts_v2.rowid
    WHERE search_fts_v2 MATCH ?1 AND d.deleted=0 AND ${ownerClause}`;
  const runV2On = async (targetDb: D1Database, ftsExpr: string) => {
    if (srcList.length <= 1) {
      const rows = await targetDb.prepare(`SELECT ${fields}, ${score} AS rank_score
        ${matching} AND (?4 IS NULL OR d.source=?4)
        ORDER BY rank_score, d.ts_ms DESC, d.id LIMIT ?5`)
        .bind(ftsExpr, actorUserId, WORKSPACE_USER_ID, srcList[0] ?? null, cap)
        .all<FtsRow>();
      return rows.results;
    }
    const perSource = Math.max(1, Math.floor(cap / srcList.length));
    // Materialize bm25 before applying a window function. FTS5 can only
    // calculate it while the MATCH cursor is active.
    const rows = await targetDb.prepare(`
      WITH matches AS MATERIALIZED (
        SELECT d.id, d.source, d.ts_ms, ${score} AS rank_score
        ${matching} AND d.source IN (SELECT value FROM json_each(?4))
      ), ranked AS (
        SELECT *, row_number() OVER (PARTITION BY source ORDER BY rank_score, ts_ms DESC, id) AS position
        FROM matches
      )
      SELECT ${fields}, ranked.rank_score
      FROM ranked JOIN search_docs d ON ranked.id=d.id
      WHERE ranked.position<=?5
      ORDER BY ranked.rank_score, ranked.ts_ms DESC,
        (SELECT key FROM json_each(?4) WHERE value=ranked.source), ranked.id
      LIMIT ?6`)
      .bind(ftsExpr, actorUserId, WORKSPACE_USER_ID, JSON.stringify(srcList), perSource, cap)
      .all<FtsRow>();
    return rows.results;
  };
  const runV2 = async (ftsExpr: string) => {
    if (canUseReplica) {
      try {
        const replicaDb = (db as unknown as { withSession: (c?: string) => D1Database }).withSession("first-unconstrained");
        return await runV2On(replicaDb, ftsExpr);
      } catch {
        // Fall back to primary DB on transient replica session failure
      }
    }
    return runV2On(db, ftsExpr);
  };
  try {
    const strict = await runV2(match);
    if (strict.length > 0) return strict;
    const relaxed = sanitizeFtsQueryRelaxed(query);
    if (relaxed) return await runV2(relaxed);
    return strict;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such table:\s*search_fts_v2|no such table:\s*search_docs/i.test(msg)) {
      throw err;
    }
  }
  const legacyOwnerClause =
    "(owner_user_id = ?2 OR (owner_user_id = ?3 AND source NOT IN ('amare', 'gmail', 'drive')))";
  if (sources && sources.length > 0) {
    const placeholders = sources.map((_, idx) => `?${idx + 4}`).join(", ");
    const limitParam = `?${sources.length + 4}`;
    const rows = await db
      .prepare(
        `SELECT doc_key, source, ref_id, container, author, ts, title, substr(body, 1, 280) as snippet FROM search_fts WHERE search_fts MATCH ?1 AND ${legacyOwnerClause} AND source IN (${placeholders}) ORDER BY ts DESC LIMIT ${limitParam}`,
      )
      .bind(match, actorUserId, WORKSPACE_USER_ID, ...sources, cap)
      .all<{ doc_key: string; source: string; ref_id: string; container: string; author: string; ts: string; title: string; snippet: string }>();
    return rows.results;
  }
  const rows = await db
    .prepare(
      `SELECT doc_key, source, ref_id, container, author, ts, title, substr(body, 1, 280) as snippet FROM search_fts WHERE search_fts MATCH ?1 AND ${legacyOwnerClause} ORDER BY ts DESC LIMIT ?4`,
    )
    .bind(match, actorUserId, WORKSPACE_USER_ID, cap)
    .all<{ doc_key: string; source: string; ref_id: string; container: string; author: string; ts: string; title: string; snippet: string }>();
  return rows.results;
}

export async function getSourceSnapshot<T>(db: D1Database, kind: string): Promise<{ payload: T; updatedAt: string; corrupt?: boolean } | null> {
  const row = await db
    .prepare("SELECT payload_json, updated_at FROM source_snapshots WHERE kind = ?1")
    .bind(kind)
    .first<{ payload_json: string; updated_at: string }>();
  if (!row) return null;
  try {
    return { payload: JSON.parse(row.payload_json) as T, updatedAt: row.updated_at, corrupt: false };
  } catch {
    return { payload: null as unknown as T, updatedAt: row.updated_at, corrupt: true };
  }
}

export async function putSourceSnapshot(db: D1Database, kind: string, payload: unknown): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO source_snapshots (kind, payload_json, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(kind) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at",
    )
    .bind(kind, JSON.stringify(payload), now)
    .run();
}

function parseNum(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^0-9.-]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function pickCol(row: Record<string, string>, prefix: string): string {
  for (const [k, v] of Object.entries(row)) {
    if (k.toLowerCase().startsWith(prefix.toLowerCase())) return v;
  }
  return "";
}

export function diffCheckoutState(
  prev: { pages?: Array<Record<string, string>>; offers?: Array<Record<string, string>>; splitTests?: Array<Record<string, string>> } | null,
  cur: { pages: Array<Record<string, string>>; offers: Array<Record<string, string>>; splitTests: Array<Record<string, string>> },
) {
  const VOLATILE_COL_RE = /(visitors|views|orders|revenue|conv|conversion|updated|last seen|captured)/i;
  const stableRowKey = (row: Record<string, string>) => {
    const entries = Object.entries(row)
      .filter(([k]) => !VOLATILE_COL_RE.test(k))
      .sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify(entries);
  };
  const splitDeltas = cur.splitTests.map((row) => {
    const name = pickCol(row, "Test");
    const status = pickCol(row, "Status");
    const leader = pickCol(row, "Leading").replace(/[—–]/g, "-");
    const day = pickCol(row, "Day").replace(/[—–]/g, "-");
    const visitors = parseNum(pickCol(row, "Visitors"));
    const orders = parseNum(pickCol(row, "Orders"));
    const old = (prev?.splitTests || []).find((p) => pickCol(p, "Test") === name);
    const prevVisitors = old ? parseNum(pickCol(old, "Visitors")) : visitors;
    const prevOrders = old ? parseNum(pickCol(old, "Orders")) : orders;
    const prevLeader = old ? pickCol(old, "Leading").replace(/[—–]/g, "-") : leader;
    return {
      name,
      status,
      leader,
      day,
      visitors,
      orders,
      visitorsDelta: visitors - prevVisitors,
      ordersDelta: orders - prevOrders,
      leaderChanged: Boolean(old && prevLeader !== leader),
    };
  });

  const prevOfferSet = new Set((prev?.offers || []).map(stableRowKey));
  const curOfferSet = new Set(cur.offers.map(stableRowKey));
  const allChangedOffers = prev
    ? cur.offers.filter((o) => !prevOfferSet.has(stableRowKey(o)))
    : [];
  const removedOffersCount = prev
    ? (prev.offers || []).filter((o) => !curOfferSet.has(stableRowKey(o))).length
    : 0;

  const prevPageSet = new Set((prev?.pages || []).map(stableRowKey));
  const curPageSet = new Set(cur.pages.map(stableRowKey));
  const allChangedPages = prev
    ? cur.pages.filter((p) => !prevPageSet.has(stableRowKey(p)))
    : [];
  const removedPagesCount = prev
    ? (prev.pages || []).filter((p) => !curPageSet.has(stableRowKey(p))).length
    : 0;

  // Count before slicing so summaries always reflect true change volume (SE-24)
  return {
    splitDeltas,
    changedOffersCount: allChangedOffers.length,
    changedPagesCount: allChangedPages.length,
    removedOffersCount,
    removedPagesCount,
    changedOffers: allChangedOffers.slice(0, 15),
    changedPages: allChangedPages.slice(0, 15),
  };
}

export function diffWordPressPages(
  prev: Array<{ id?: number; slug?: string; title?: string; modified?: string; status?: string }> | null,
  cur: Array<{ id?: number; slug?: string; title?: string; modified?: string; status?: string }>,
) {
  if (!prev || prev.length === 0) return { added: [] as typeof cur, modified: [] as typeof cur, addedTotal: 0, modifiedTotal: 0, removedCount: 0 };
  const normTitle = (t: string | undefined) =>
    String(t || "")
      .replace(/&amp;/g, "&")
      .replace(/&#038;/g, "&")
      .replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, "-")
      .replace(/&#8217;|&#039;|&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .trim();
  const byId = new Map(prev.map((p) => [String(p.id ?? p.slug ?? ""), p]));
  const added: typeof cur = [];
  const modified: typeof cur = [];
  for (const p of cur) {
    const key = String(p.id ?? p.slug ?? "");
    const old = byId.get(key);
    if (!old) added.push(p);
    else if (old.modified !== p.modified || normTitle(old.title) !== normTitle(p.title) || old.status !== p.status) modified.push(p);
  }
  const curIds = new Set(cur.map((p) => String(p.id ?? p.slug ?? "")));
  const removedIds = prev
    .map((p) => String(p.id ?? p.slug ?? ""))
    .filter((id) => Boolean(id) && !curIds.has(id));
  return { added, modified, addedTotal: added.length, modifiedTotal: modified.length, removedCount: removedIds.length, removedIds };
}

const BOT_AUTHOR_RE = /(staging check|bot\b|webhook|notifier|github actions|ci\b|monitor\b|cron\b|health check)/i;
const NOTIF_CHANNEL_RE = /(^|[-_#])(notifs?|notifications?|alerts?|logs?|ci|deploys?|staging-check)([-_]|$)/i;
const PASSING_BOT_RE = /(scenarios? passed|all checks? passed|build succeeded|deploy succeeded|100% passed|\b\d+\/\d+\s+(scenarios?\s+)?passed\b)/i;
const CLAUSE_NEGATED_CRITICAL_RE = /\b(no outage|no issue|no issues|no problem|not down|not broken|not failing|working fine|back up|price is down to|down to \d+|down by \d+|marked down|markdown|price drop|discount down)\b/i;
const CRITICAL_SIGNAL_RE = /(❌|🔴|\b(checkout\s+(is\s+)?down|site\s+(is\s+)?down|page\s+(is\s+)?down|server\s+(is\s+)?down|app\s+(is\s+)?down|api\s+(is\s+)?down|went down|failed|failure|outage|broken|incident|rollback|reverted|timed out|urgent|asap|blocker|blocked|not working|stopped working|http\s*50[023]|error\s*50[023]|status\s*50[023])\b)/i;
const HIGH_ASK_RE = /(?:^|\b)(approved\?|ok to merge|okay to merge|can you|could you|can we|should we|please check|please review|please confirm|pls check|pls confirm|pls review|paki[- ]?check|pwede pa[- ]?check|pa[- ]?check|paki[- ]?review|pa[- ]?approve|paki[- ]?confirm|bago mag[- ]?live|need your|need approval|waiting on|let me know|approve\b|approval\b|deadline\b|due today|before launch|before flip|go ahead\?)/i;
const CASUAL_FYI_RE = /^(\*\*[^*]+\*\*\s*)?(noted\b|got it\b|fyi\b|heads[- ]up\b|yeah\b|yep\b|yup\b|lol\b|haha|just saying\b|all good\b|lunch is here\b)/i;

export type AskSeverity = "critical" | "high" | "normal";

function hasUnnegatedCriticalClause(text: string): boolean {
  const clauses = text.split(/(?:[.!?;]|\bbut\b|\bhowever\b|\bthough\b|\bpero\b)/i);
  for (const raw of clauses) {
    const clause = raw.trim();
    if (!clause) continue;
    if (CLAUSE_NEGATED_CRITICAL_RE.test(clause)) continue;
    if (CRITICAL_SIGNAL_RE.test(clause)) return true;
  }
  return false;
}

export function classifyAskSeverity(text: string, author = "", ref = ""): AskSeverity | null {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length < 6) return null;
  const noUrls = normalized.replace(/https?:\/\/\S+/gi, " ").replace(/\s+/g, " ").trim();
  if (noUrls.length < 6) return null;

  const isBotOrNotif = BOT_AUTHOR_RE.test(author) || NOTIF_CHANNEL_RE.test(ref);
  const hasCritical = hasUnnegatedCriticalClause(noUrls);
  if (isBotOrNotif) {
    // Never turn passing automated CI/E2E notifications into open asks; only surface real failures
    if (PASSING_BOT_RE.test(noUrls) && !hasCritical) return null;
    if (hasCritical) return "critical";
    return null;
  }

  if (PASSING_BOT_RE.test(noUrls) && !hasCritical) return null;
  if (hasCritical) return "critical";

  const hasDirectQuestion = /[^\s]\?(?:\s|$|["')])/.test(noUrls);
  if (HIGH_ASK_RE.test(noUrls) || hasDirectQuestion) {
    if (CASUAL_FYI_RE.test(noUrls) && !hasDirectQuestion) return null;
    if (noUrls.length < 14 && !HIGH_ASK_RE.test(noUrls)) return null;
    return "high";
  }
  return null;
}

export function extractAskCandidates(items: Array<{ id: string; source: string; ref: string; author: string; text: string; ts: string }>) {
  const out: Array<{ id: string; source: string; sourceRef: string; askText: string; owner: string; evidenceUrl: string | null; ts: string }> = [];
  for (const it of items) {
    const text = it.text.replace(/\s+/g, " ").trim();
    const severity = classifyAskSeverity(text, it.author || "", it.ref || "");
    if (!severity) continue;
    const links = extractLinks(text);
    out.push({
      id: `${it.source}:${it.id}`,
      source: it.source,
      sourceRef: it.ref,
      askText: text,
      owner: it.author || "unknown",
      evidenceUrl: links[0] || null,
      ts: it.ts,
    });
  }
  return out;
}

export async function upsertOpenAsks(
  db: D1Database,
  asks: Array<{ id: string; ownerUserId?: string; source: string; sourceRef?: string; askText: string; owner?: string; dueDate?: string; status?: string; evidenceUrl?: string | null; ts?: string }>,
): Promise<number> {
  if (asks.length === 0) return 0;
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  for (const a of asks) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO open_asks (id, owner_user_id, source, source_ref, ask_text, owner, due_date, status, evidence_url, created_at, updated_at, cleared_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
           ON CONFLICT(id) DO UPDATE SET
             ask_text = excluded.ask_text,
             source_ref = COALESCE(excluded.source_ref, open_asks.source_ref),
             owner = COALESCE(excluded.owner, open_asks.owner),
             due_date = COALESCE(excluded.due_date, open_asks.due_date),
             status = CASE WHEN open_asks.status IN ('cleared', 'answered', 'likely_cleared') AND excluded.status = 'open' THEN open_asks.status ELSE excluded.status END,
             evidence_url = COALESCE(excluded.evidence_url, open_asks.evidence_url),
             updated_at = CASE WHEN open_asks.ask_text != excluded.ask_text
               OR (excluded.status <> 'open' AND open_asks.status != excluded.status)
               THEN excluded.updated_at ELSE open_asks.updated_at END
           WHERE open_asks.owner_user_id = excluded.owner_user_id AND open_asks.source = excluded.source`,
        )
        .bind(
          a.id,
          a.ownerUserId || WORKSPACE_USER_ID,
          a.source,
          a.sourceRef || null,
          a.askText,
          a.owner || null,
          a.dueDate || null,
          a.status || "open",
          a.evidenceUrl || null,
          a.ts || now,
          a.ts || now,
          a.status === "cleared" ? now : null,
        ),
    );
  }
  let changed = 0;
  for (let i = 0; i < stmts.length; i += 60) {
    const results = await db.batch(stmts.slice(i, i + 60));
    for (const result of results) changed += result.meta.changes ?? 0;
  }
  return changed;
}

export function parseGoogleDocOrSheetUrl(url: string): { kind: "doc" | "sheet" | "drive_file"; id: string } | null {
  const docM = url.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/i);
  if (docM) return { kind: "doc", id: docM[1] };
  const sheetM = url.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/i);
  if (sheetM) return { kind: "sheet", id: sheetM[1] };
  const fileM = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([a-zA-Z0-9_-]+)/i);
  if (fileM) return { kind: "drive_file", id: fileM[1] };
  return null;
}

export interface ChangeFeedEvent {
  ts: string;
  ownerUserId?: string;
  source: string;
  kind: string;
  refId: string;
  container: string;
  actor?: string;
  title: string;
  summary: string;
  link?: string | null;
  dedupeKey: string;
}

export async function recordChangeFeed(db: D1Database, events: ChangeFeedEvent[]): Promise<number> {
  if (events.length === 0) return 0;
  const stmts: D1PreparedStatement[] = [];
  for (const e of events) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO change_feed (ts, owner_user_id, source, kind, ref_id, container, actor, title, summary, link, dedupe_key)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
           ON CONFLICT(dedupe_key) DO UPDATE SET
             title = excluded.title,
             summary = excluded.summary,
             link = COALESCE(excluded.link, change_feed.link)
           WHERE change_feed.summary != excluded.summary OR change_feed.title != excluded.title`,
        )
        .bind(
          e.ts,
          e.ownerUserId || WORKSPACE_USER_ID,
          e.source,
          e.kind,
          e.refId,
          e.container.slice(0, 140),
          (e.actor || "").slice(0, 100),
          e.title.slice(0, 220),
          e.summary.slice(0, 320),
          e.link || null,
          e.dedupeKey,
        ),
    );
  }
  let inserted = 0;
  for (let i = 0; i < stmts.length; i += 60) {
    const results = await db.batch(stmts.slice(i, i + 60));
    for (const r of results) inserted += Number(r.meta?.changes || 0);
  }
  return inserted;
}

export async function updateSyncState(
  db: D1Database,
  source: string,
  args: {
    status: "complete" | "partial" | "blocked" | "error";
    newestAt?: string | null;
    cursorMeta?: Record<string, unknown>;
    summary?: Record<string, unknown>;
    lastError?: string | null;
    preserveCursorOnError?: boolean;
    expectedCount?: number | null;
    fetchedCount?: number | null;
    pagesFetched?: number | null;
    reconcileAt?: string | null;
    reconcileDrift?: number | null;
  },
): Promise<{ consecutiveFailures: number }> {
  const now = new Date().toISOString();
  const existing = await db
    .prepare("SELECT cursor_meta_json, summary_json FROM sync_state WHERE source = ?1")
    .bind(source)
    .first<{ cursor_meta_json: string | null; summary_json: string | null }>();
  const parsedPrev = safeJsonParse<Record<string, unknown>>(existing?.cursor_meta_json, {});
  const prevCursor = parsedPrev.value;
  const prevFails = Number(prevCursor.consecutiveFailures || 0);
  // Count partial, blocked, and error as failures so partial never silently hides forever
  const isErr = args.status === "error" || args.status === "blocked" || args.status === "partial";
  const consecutiveFailures = isErr ? prevFails + 1 : 0;
  const normNewest = clampWatermarkIso(args.newestAt ?? null);
  const mergedCursor = {
    ...(args.preserveCursorOnError && isErr ? prevCursor : { ...prevCursor, ...(args.cursorMeta || {}) }),
    consecutiveFailures,
    ...(normNewest ? { newestAt: normNewest } : {}),
    ...(args.expectedCount !== undefined ? { expectedCount: args.expectedCount } : {}),
    ...(args.fetchedCount !== undefined ? { fetchedCount: args.fetchedCount } : {}),
    ...(args.pagesFetched !== undefined ? { pagesFetched: args.pagesFetched } : {}),
    ...(args.reconcileAt ? { lastFullReconcileAt: args.reconcileAt } : {}),
    ...(args.reconcileDrift !== undefined ? { reconcileDrift: args.reconcileDrift } : {}),
  };
  const summaryToWrite = args.summary !== undefined ? JSON.stringify(args.summary) : (isErr ? JSON.stringify({ error: args.lastError || args.status }) : "{}");
  await db
    .prepare(
      `INSERT INTO sync_state (source, status, last_sync_at, cursor_meta_json, summary_json, last_error)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(source) DO UPDATE SET
         status = excluded.status,
         last_sync_at = excluded.last_sync_at,
         cursor_meta_json = excluded.cursor_meta_json,
         summary_json = excluded.summary_json,
         last_error = excluded.last_error`,
    )
    .bind(
      source,
      args.status,
      now,
      JSON.stringify(mergedCursor),
      summaryToWrite,
      args.lastError ?? null,
    )
    .run();
  return { consecutiveFailures };
}

export async function listAllSyncStates(db: D1Database) {
  const rows = await db
    .prepare("SELECT source, status, last_sync_at, cursor_meta_json, summary_json, last_error FROM sync_state ORDER BY source ASC")
    .all<{ source: string; status: string; last_sync_at: string | null; cursor_meta_json: string | null; summary_json: string | null; last_error: string | null }>();
  return rows.results.map((r) => {
    const parsedMeta = safeJsonParse<Record<string, unknown>>(r.cursor_meta_json, {});
    const parsedSummary = safeJsonParse<Record<string, unknown>>(r.summary_json, {});
    const cursorMeta = parsedMeta.value;
    const summary = parsedSummary.value;
    const ageMin = r.last_sync_at ? Math.round((Date.now() - Date.parse(r.last_sync_at)) / 60_000) : null;
    const expectedCount = typeof cursorMeta.expectedCount === "number" ? cursorMeta.expectedCount : null;
    const fetchedCount = typeof cursorMeta.fetchedCount === "number" ? cursorMeta.fetchedCount : null;
    const pagesFetched = typeof cursorMeta.pagesFetched === "number" ? cursorMeta.pagesFetched : null;
    const suspectRoundCount = isSuspectRoundCount(fetchedCount, expectedCount);
    return {
      source: r.source,
      status: r.status,
      partial: r.status === "partial",
      lastSyncAt: r.last_sync_at,
      ageMinutes: ageMin,
      newestAt: normalizeIsoUtc((cursorMeta.newestAt as string | undefined) || null),
      expectedCount,
      fetchedCount,
      pagesFetched,
      suspectRoundCount,
      lastFullReconcileAt: (cursorMeta.lastFullReconcileAt as string | undefined) || null,
      reconcileDrift: typeof cursorMeta.reconcileDrift === "number" ? cursorMeta.reconcileDrift : null,
      consecutiveFailures: Number(cursorMeta.consecutiveFailures || 0),
      lastError: r.last_error,
      ...(parsedMeta.corrupt || parsedSummary.corrupt ? { corruptMeta: true } : {}),
      summary,
    };
  });
}

export { isActiveManilaHours } from "./syncScope.js";

const NEGATIVE_RESOLUTION = /\b(no idea|not yet|not (?:fully )?(?:complete|completed|fixed|resolved|confirmed|live|cleared)|no longer approved|not sure|not approved|not ok|not okay|not done|not ready|don't approve|do not approve|disapproved|rejected|still checking|still working|can't|cannot|haven't|didn't|wait|hold on|blocked|later|hindi\b|di pa|di ok|di approved|wala pa|wait lang|teka|sandali|mamaya|checking pa|hold muna|bawal pa|huwag|wag muna)\b/i;

export function detectResolutionText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  // A question is never a confirmation or approval
  if (/\?\s*$/.test(trimmed)) return false;
  if (NEGATIVE_RESOLUTION.test(trimmed)) return false;
  // Require a substantive decision/completion phrase (never bare "Thanks!" alone)
  if (/^(thanks!?|thank you!?|ty!?|salamat!?|noted!?|okay!?|ok!?)$/i.test(trimmed)) return false;
  return /\b(done|fixed|live now|pushed|merged|cleared|resolved|confirmed|completed|all clear|removed|updated on prod|applied|yess*!?|yes\b|oo\b|sige\b|tapos na|ayos na|ok na|okay na|keep it|got it|sounds good|approved|looks good|lgtm|go ahead)\b/i.test(
    trimmed,
  );
}

interface AskReply {
  id: string;
  status: string;
  cleared_at: string | null;
  cleared_reason: string | null;
  text: string | null;
  author_name: string | null;
  ts: number | null;
}

// A thread reply answers at most the most recent question before it. Replay
// stored replies too, so edits and earlier cross-thread guesses self-correct.
export async function reconcilePumbleAsks(db: D1Database): Promise<number> {
  const { results } = await db.prepare(`
    WITH questions AS (
      SELECT a.id, a.status, a.cleared_at, a.cleared_reason, m.channel_id, m.ts,
        COALESCE(m.thread_root_id,m.id) AS root, NULLIF(m.author_id, '') AS author_id, m.author_name,
        lead(m.ts) OVER (PARTITION BY m.channel_id, COALESCE(m.thread_root_id,m.id)
                         ORDER BY m.ts,m.id) AS next_question
      FROM open_asks a JOIN pumble_messages m ON m.id=substr(a.id,8)
      JOIN pumble_channels c ON c.id=m.channel_id
      WHERE a.source='pumble' AND a.owner_user_id=?1 AND m.deleted=0 AND m.ts<=?2 AND ${sharedPumbleChannelSql}
    )
    SELECT q.id,q.status,q.cleared_at,q.cleared_reason,r.text,r.author_name,r.ts
    FROM questions q LEFT JOIN pumble_messages r
      ON r.channel_id=q.channel_id AND r.thread_root_id=q.root AND r.deleted=0
      AND r.ts>q.ts AND r.ts<=?2 AND (q.next_question IS NULL OR r.ts<q.next_question)
      AND CASE WHEN NULLIF(r.author_id,'') IS NOT NULL AND q.author_id IS NOT NULL THEN r.author_id<>q.author_id
               ELSE NULLIF(lower(trim(r.author_name)),'')<>NULLIF(lower(trim(q.author_name)),'') END
    ORDER BY q.id,r.ts,r.id`).bind(WORKSPACE_USER_ID, Date.now()).all<AskReply>();
  return reconcileReplies(db, results);
}

export async function reconcileMondayAsks(db: D1Database, completeIds: string[]) {
  if (completeIds.length === 0) return 0;
  const { results } = await db.prepare(`
    WITH messages AS (
      SELECT u.*, COALESCE(u.parent_update_id,u.id) AS root
      FROM monday_updates u WHERE u.item_id IN (SELECT value FROM json_each(?1))
    ), questions AS (
      SELECT a.id,a.status,a.cleared_at,a.cleared_reason,m.root,m.item_id,m.author_name,m.created_at,
        lead(m.created_at) OVER (PARTITION BY m.item_id,m.root ORDER BY m.created_at,m.id) AS next_question
      FROM messages m JOIN open_asks a ON a.id='monday:' || m.id
      WHERE a.owner_user_id=?2 AND a.source='monday'
    )
    SELECT q.id,q.status,q.cleared_at,q.cleared_reason,r.body AS text,r.author_name,
      round(unixepoch(r.created_at,'subsec')*1000) AS ts
    FROM questions q LEFT JOIN messages r ON r.item_id=q.item_id AND r.root=q.root
      AND r.created_at>q.created_at AND (q.next_question IS NULL OR r.created_at<q.next_question)
      AND NULLIF(lower(trim(r.author_name)),'')<>NULLIF(lower(trim(q.author_name)),'')
    ORDER BY q.id,r.created_at,r.id`)
    .bind(JSON.stringify(completeIds), WORKSPACE_USER_ID).all<AskReply>();
  return reconcileReplies(db, results);
}

export async function reconcileAmareAsks(db: D1Database, ownerId: string) {
  const prefix = ownerId === WORKSPACE_USER_ID ? "amare:" : `amare:${ownerId}:`;
  const { results } = await db.prepare(`
    WITH questions AS (
      SELECT a.id,a.status,a.cleared_at,a.cleared_reason,p.conv_id,p.created_at,p.author_name,
        COALESCE(p.thread_root_id,p.id) AS root,
        p.thread_root_id IS NULL AND lower(p.conv_name) LIKE 'dm:%' AS direct,
        lead(p.created_at) OVER (PARTITION BY p.conv_id,
          CASE WHEN p.thread_root_id IS NULL AND lower(p.conv_name) LIKE 'dm:%' THEN NULL
               ELSE COALESCE(p.thread_root_id,p.id) END ORDER BY p.created_at,p.id) AS next_question
      FROM open_asks a JOIN amare_posts p ON p.owner_user_id=a.owner_user_id AND p.id=substr(a.id,length(?2)+1)
      WHERE a.owner_user_id=?1 AND a.source='amare' AND a.id=?2 || p.id AND p.deleted=0
    )
    SELECT q.id,q.status,q.cleared_at,q.cleared_reason,r.body AS text,r.author_name,
      round(unixepoch(r.created_at,'subsec')*1000) AS ts
    FROM questions q LEFT JOIN amare_posts r ON r.owner_user_id=?1 AND r.conv_id=q.conv_id AND r.deleted=0
      AND (r.thread_root_id=q.root OR (q.direct AND r.thread_root_id IS NULL))
      AND r.created_at>q.created_at AND (q.next_question IS NULL OR r.created_at<q.next_question)
      AND NULLIF(lower(trim(r.author_name)),'')<>NULLIF(lower(trim(q.author_name)),'')
    ORDER BY q.id,r.created_at,r.id`).bind(ownerId, prefix).all<AskReply>();
  return reconcileReplies(db, results, ownerId);
}

async function reconcileReplies(db: D1Database, results: AskReply[], ownerId = WORKSPACE_USER_ID) {
  const answers = new Map<string, AskReply>();
  for (const row of results) {
    if (row.ts && row.ts > Date.now()) continue;
    if (!answers.has(row.id) || (row.text && (detectResolutionText(row.text) || NEGATIVE_RESOLUTION.test(row.text)))) {
      answers.set(row.id, row);
    }
  }
  const writes: D1PreparedStatement[] = [];
  let closed = 0;
  for (const row of answers.values()) {
    const text = row.text || "";
    const answered = row.ts !== null && detectResolutionText(text);
    const status = answered ? "answered" : "open";
    const time = answered ? normalizeIsoUtc(row.ts) : null;
    const reason = answered ? `Reply from ${row.author_name || "teammate"}: ${text.replace(/\s+/g, " ").slice(0,120)}` : null;
    if (status === row.status && time === row.cleared_at && reason === row.cleared_reason) continue;
    if (answered && row.status !== "answered") closed++;
    writes.push(db.prepare(`UPDATE open_asks SET status=?1, cleared_at=?2, cleared_reason=?3,
      updated_at=COALESCE(?2,created_at) WHERE id=?4 AND owner_user_id=?5 AND status=?6`)
      .bind(status, time, reason, row.id, ownerId, row.status));
  }
  for (let i = 0; i < writes.length; i += 60) await db.batch(writes.slice(i, i + 60));
  return closed;
}

export async function autoDetectClearedAsks(
  db: D1Database,
  recentMessages: Array<{ id?: string; source: string; ref: string; author: string; text: string; ts: string; threadRootId?: string | null }>,
  ownerUserId: string = WORKSPACE_USER_ID,
): Promise<number> {
  if (recentMessages.length === 0) return 0;
  const openRows = await db
    .prepare("SELECT id, source, source_ref, ask_text, owner, created_at FROM open_asks WHERE status = 'open' AND owner_user_id = ?1 ORDER BY updated_at DESC LIMIT 200")
    .bind(ownerUserId)
    .all<{ id: string; source: string; source_ref: string | null; ask_text?: string | null; owner: string | null; created_at: string }>();
  const updates: D1PreparedStatement[] = [];
  const usedReplies = new Set<string>();
  const negativeReplyRe = /\b(no idea|not sure|not yet|not approved|not ok|not okay|not done|not ready|disapproved|rejected|still checking|still working|can't|cannot|haven't|didn't|idk|dunno|not me|hindi\b|di pa|di ok|di approved|wala pa|wait lang|teka|sandali|mamaya|checking pa|hold muna|bawal pa|huwag|wag muna)\b/i;
  const extractKeywords = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !["that", "this", "with", "from", "have", "will", "just", "please", "confirm", "check", "update", "about", "there", "their", "would", "could", "should"].includes(w)),
    );
  openRows.results.sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const ask of openRows.results) {
    const askOwner = (ask.owner || "").trim().toLowerCase();
    const ownerFirst = askOwner.split(/[\s.@]/)[0] || "";
    const askIdTail = ask.id.includes(":") ? ask.id.slice(ask.id.lastIndexOf(":") + 1) : ask.id;
    const isDm = Boolean(ask.source_ref && /^dm:/i.test(ask.source_ref));
    const askKeywords = extractKeywords(ask.ask_text || "");
    const match = recentMessages.find((m) => {
      if (m.source !== ask.source || (m.id && usedReplies.has(m.id))) return false;
      if (!m.ref || !ask.source_ref || m.ref !== ask.source_ref) return false;
      if (m.ts <= ask.created_at) return false;
      if (negativeReplyRe.test(m.text)) return false;
      if (/\?\s*$/.test(m.text.trim())) return false;
      const replyAuthor = (m.author || "").trim().toLowerCase();
      const differentPersonReplied = Boolean(askOwner && replyAuthor && replyAuthor !== askOwner);
      const sameThread = Boolean(m.threadRootId && m.threadRootId === askIdTail);
      const hasResolution = detectResolutionText(m.text);
      if (m.threadRootId) return sameThread && differentPersonReplied && hasResolution;
      const lowerReply = m.text.toLowerCase();
      const mentionsAsker = Boolean(ownerFirst && ownerFirst.length >= 3 && lowerReply.includes(ownerFirst));
      let keywordOverlap = false;
      if (askKeywords.size > 0) {
        for (const kw of askKeywords) {
          if (lowerReply.includes(kw)) { keywordOverlap = true; break; }
        }
      }
      return differentPersonReplied && hasResolution && (isDm || mentionsAsker || keywordOverlap);
    });
    if (match) {
      if (match.id) usedReplies.add(match.id);
      const reason = `Reply from ${match.author || "teammate"}: ${match.text.replace(/\s+/g, " ").slice(0, 120)}`;
      const realLink = extractLinks(match.text)[0] || null;
      updates.push(
        db
          .prepare(
            "UPDATE open_asks SET status = ?1, updated_at = ?2, cleared_at = ?3, cleared_reason = ?4, evidence_url = COALESCE(evidence_url, ?5) WHERE id = ?6 AND status = 'open'",
          )
          .bind("answered", match.ts, match.ts, reason, realLink, ask.id),
      );
    }
  }
  for (let i = 0; i < updates.length; i += 60) {
    await db.batch(updates.slice(i, i + 60));
  }
  return updates.length;
}
