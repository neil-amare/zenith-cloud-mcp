import { acquireD1Lock, releaseD1Lock } from "./locks.js";
import { extractLinks } from "./redaction.js";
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

export async function upsertFtsDocs(db: D1Database, docs: FtsDoc[]): Promise<number> {
  if (docs.length === 0) return 0;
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

export async function rebuildFtsFromStore(db: D1Database): Promise<{ pumble: number; monday: number; mondayUpdates: number; amare: number; gmail: number; drive: number }> {
  const lockHolder = await acquireD1Lock(db, "lock:fts:rebuild", 60_000);
  await putSourceSnapshot(db, "fts_rebuild_state", { status: "in_progress", startedAt: new Date().toISOString() }).catch(() => {});
  try {
  await db.prepare("DELETE FROM search_fts").run();
  const [pplRows, pumRows, monRows, monUpdRows, awRows, gmailRows, driveRows] = await Promise.all([
    db.prepare("SELECT id, COALESCE(NULLIF(display_name, ''), name) as name FROM pumble_people").all<{ id: string; name: string }>(),
    db
      .prepare(
        "SELECT m.id, COALESCE(c.name, m.channel_id) as ch, COALESCE(m.author_name, '') as author, m.text, m.ts FROM pumble_messages m LEFT JOIN pumble_channels c ON c.id = m.channel_id WHERE m.deleted = 0 ORDER BY m.ts DESC LIMIT 2000",
      )
      .all<{ id: string; ch: string; author: string; text: string; ts: number }>(),
    db
      .prepare(
        "SELECT i.id, COALESCE(b.name, i.board_id) as board, i.name, COALESCE(i.creator, '') as creator, COALESCE(i.updated_at, '') as updated_at, i.search_text FROM monday_items i LEFT JOIN monday_boards b ON b.id = i.board_id WHERE i.deleted = 0 AND i.archived = 0 ORDER BY i.updated_at DESC LIMIT 5000",
      )
      .all<{ id: string; board: string; name: string; creator: string; updated_at: string; search_text: string }>(),
    db
      .prepare("SELECT id, item_id, item_name, author_name, body, created_at FROM monday_updates ORDER BY created_at DESC LIMIT 500")
      .all<{ id: string; item_id: string; item_name: string; author_name: string; body: string; created_at: string }>(),
    db
      .prepare("SELECT id, owner_user_id, conv_id, conv_name, author_name, body, created_at FROM amare_posts WHERE COALESCE(deleted, 0) = 0 ORDER BY created_at DESC LIMIT 2000")
      .all<{ id: string; owner_user_id: string; conv_id: string; conv_name: string; author_name: string; body: string; created_at: string }>(),
    db
      .prepare("SELECT id, owner_user_id, account_email, sender, subject, snippet, ts FROM gmail_messages ORDER BY ts DESC LIMIT 800")
      .all<{ id: string; owner_user_id: string; account_email: string; sender: string; subject: string; snippet: string; ts: string }>(),
    db
      .prepare("SELECT id, owner_user_id, account_email, name, mime_type, modified_at, web_view_link FROM drive_files WHERE trashed = 0 ORDER BY modified_at DESC LIMIT 1200")
      .all<{ id: string; owner_user_id: string; account_email: string; name: string; mime_type: string; modified_at: string; web_view_link: string | null }>(),
  ]);

  const peopleById = new Map(pplRows.results.map((p) => [p.id, p.name]));
  const stmts: D1PreparedStatement[] = [];

  for (const m of pumRows.results) {
    const cleanText = resolvePumbleMentions(m.text, peopleById);
    stmts.push(
      db
        .prepare("INSERT INTO search_fts (doc_key, owner_user_id, source, ref_id, container, author, ts, title, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
        .bind(`pumble:${m.id}`, WORKSPACE_USER_ID, "pumble", m.id, m.ch, m.author, m.ts ? new Date(m.ts).toISOString() : "", m.ch, cleanText.slice(0, 3000)),
    );
  }
  for (const it of monRows.results) {
    stmts.push(
      db
        .prepare("INSERT INTO search_fts (doc_key, owner_user_id, source, ref_id, container, author, ts, title, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
        .bind(`monday:${it.id}`, WORKSPACE_USER_ID, "monday", it.id, it.board, it.creator, it.updated_at, it.name, it.search_text.slice(0, 3000)),
    );
  }
  for (const u of monUpdRows.results) {
    stmts.push(
      db
        .prepare("INSERT INTO search_fts (doc_key, owner_user_id, source, ref_id, container, author, ts, title, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
        .bind(`monday_update:${u.id}`, WORKSPACE_USER_ID, "monday_update", u.item_id, u.item_name, u.author_name, u.created_at, u.item_name, u.body.slice(0, 3000)),
    );
  }
  for (const a of awRows.results) {
    stmts.push(
      db
        .prepare("INSERT INTO search_fts (doc_key, owner_user_id, source, ref_id, container, author, ts, title, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
        .bind(`amare:${a.id}`, a.owner_user_id || WORKSPACE_USER_ID, "amare", a.id, a.conv_name || a.conv_id, a.author_name, a.created_at, a.conv_name, a.body.slice(0, 3000)),
    );
  }
  for (const g of gmailRows.results) {
    stmts.push(
      db
        .prepare("INSERT INTO search_fts (doc_key, owner_user_id, source, ref_id, container, author, ts, title, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
        .bind(`gmail:${g.id}`, g.owner_user_id || WORKSPACE_USER_ID, "gmail", g.id, g.account_email, g.sender, g.ts, g.subject, `${g.subject} ${g.snippet}`.slice(0, 3000)),
    );
  }
  for (const d of driveRows.results) {
    stmts.push(
      db
        .prepare("INSERT INTO search_fts (doc_key, owner_user_id, source, ref_id, container, author, ts, title, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
        .bind(`drive:${d.id}`, d.owner_user_id || WORKSPACE_USER_ID, "drive", d.id, d.account_email, "", d.modified_at, d.name, `${d.name} ${d.mime_type} ${d.web_view_link || ""}`.slice(0, 3000)),
    );
  }

  for (let i = 0; i < stmts.length; i += 80) {
    await db.batch(stmts.slice(i, i + 80));
  }
  const counts = {
    pumble: pumRows.results.length,
    monday: monRows.results.length,
    mondayUpdates: monUpdRows.results.length,
    amare: awRows.results.length,
    gmail: gmailRows.results.length,
    drive: driveRows.results.length,
  };
  const totalDocs = Object.values(counts).reduce((a, b) => a + b, 0);
  await putSourceSnapshot(db, "fts_rebuild_state", { status: "complete", completedAt: new Date().toISOString(), totalDocs, counts }).catch(() => {});
  return counts;
  } finally {
    if (lockHolder) await releaseD1Lock(db, "lock:fts:rebuild", lockHolder);
  }
}

export const PRIVATE_USER_SOURCES = new Set(["amare", "gmail", "drive"]);

export async function queryFts(db: D1Database, query: string, sources?: string[], limit = 30, actorUserId: string = WORKSPACE_USER_ID) {
  const match = sanitizeFtsQuery(query);
  if (!match) return [];
  const cap = Math.min(Math.max(limit, 1), 100);
  // Private sources (amare, gmail, drive) are strictly scoped to actorUserId (never fall back to __workspace__).
  // Shared company sources (pumble, monday, wordpress, checkout, cms, klaviyo) allow actorUserId OR __workspace__.
  const ownerClause =
    "(owner_user_id = ?2 OR (owner_user_id = ?3 AND source NOT IN ('amare', 'gmail', 'drive')))";
  if (sources && sources.length > 0) {
    const placeholders = sources.map((_, idx) => `?${idx + 4}`).join(", ");
    const limitParam = `?${sources.length + 4}`;
    const rows = await db
      .prepare(
        `SELECT doc_key, source, ref_id, container, author, ts, title, substr(body, 1, 280) as snippet FROM search_fts WHERE search_fts MATCH ?1 AND ${ownerClause} AND source IN (${placeholders}) ORDER BY ts DESC LIMIT ${limitParam}`,
      )
      .bind(match, actorUserId, WORKSPACE_USER_ID, ...sources, cap)
      .all<{ doc_key: string; source: string; ref_id: string; container: string; author: string; ts: string; title: string; snippet: string }>();
    return rows.results;
  }
  const rows = await db
    .prepare(
      `SELECT doc_key, source, ref_id, container, author, ts, title, substr(body, 1, 280) as snippet FROM search_fts WHERE search_fts MATCH ?1 AND ${ownerClause} ORDER BY ts DESC LIMIT ?4`,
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

  const prevOfferSet = new Set((prev?.offers || []).map((o) => JSON.stringify(o)));
  const curOfferSet = new Set(cur.offers.map((o) => JSON.stringify(o)));
  const allChangedOffers = prev
    ? cur.offers.filter((o) => !prevOfferSet.has(JSON.stringify(o)))
    : [];
  const removedOffersCount = prev
    ? (prev.offers || []).filter((o) => !curOfferSet.has(JSON.stringify(o))).length
    : 0;

  const prevPageSet = new Set((prev?.pages || []).map((p) => JSON.stringify(p)));
  const curPageSet = new Set(cur.pages.map((p) => JSON.stringify(p)));
  const allChangedPages = prev
    ? cur.pages.filter((p) => !prevPageSet.has(JSON.stringify(p)))
    : [];
  const removedPagesCount = prev
    ? (prev.pages || []).filter((p) => !curPageSet.has(JSON.stringify(p))).length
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
  if (!prev || prev.length === 0) return { added: [] as typeof cur, modified: [] as typeof cur, removedCount: 0 };
  const byId = new Map(prev.map((p) => [String(p.id ?? p.slug ?? ""), p]));
  const added: typeof cur = [];
  const modified: typeof cur = [];
  for (const p of cur) {
    const key = String(p.id ?? p.slug ?? "");
    const old = byId.get(key);
    if (!old) added.push(p);
    else if (old.modified !== p.modified || old.title !== p.title || old.status !== p.status) modified.push(p);
  }
  const curIds = new Set(cur.map((p) => String(p.id ?? p.slug ?? "")));
  const removedCount = prev.filter((p) => !curIds.has(String(p.id ?? p.slug ?? ""))).length;
  return { added: added.slice(0, 20), modified: modified.slice(0, 20), removedCount };
}

export function extractAskCandidates(items: Array<{ id: string; source: string; ref: string; author: string; text: string; ts: string }>) {
  const askRe = /\?|can you|could you|please\b|pls\b|need to|waiting on|let me know|confirm|heads-up|follow-up|action item|deadline|by (mon|tue|wed|thu|fri|sat|sun|dec|jan)/i;
  const out: Array<{ id: string; source: string; sourceRef: string; askText: string; owner: string; evidenceUrl: string | null; ts: string }> = [];
  for (const it of items) {
    const text = it.text.replace(/\s+/g, " ").trim();
    if (text.length < 18 || !askRe.test(text)) continue;
    const links = extractLinks(text);
    out.push({
      id: `${it.source}:${it.id}`,
      source: it.source,
      sourceRef: it.ref,
      askText: text.slice(0, 260),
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
             owner = COALESCE(excluded.owner, open_asks.owner),
             due_date = COALESCE(excluded.due_date, open_asks.due_date),
             status = CASE WHEN open_asks.status IN ('cleared', 'answered', 'likely_cleared') AND excluded.status = 'open' THEN open_asks.status ELSE excluded.status END,
             evidence_url = COALESCE(excluded.evidence_url, open_asks.evidence_url),
             updated_at = CASE WHEN open_asks.ask_text != excluded.ask_text OR open_asks.status != excluded.status THEN excluded.updated_at ELSE open_asks.updated_at END`,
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
          now,
          a.status === "cleared" ? now : null,
        ),
    );
  }
  for (let i = 0; i < stmts.length; i += 60) {
    await db.batch(stmts.slice(i, i + 60));
  }
  return asks.length;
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

export function isActiveManilaHours(utcDate: Date): boolean {
  const phtHour = (utcDate.getUTCHours() + 8) % 24;
  return phtHour >= 9 || phtHour < 2;
}

export function detectResolutionText(text: string): boolean {
  return /\b(done|fixed|live now|pushed|merged|cleared|resolved|confirmed|completed|all clear|removed|updated on prod|applied|yess*!?|yes\b|keep it|got it|sounds good|approved|looks good|lgtm|noted|thanks|thank you|go ahead|ok\b|okay\b)\b/i.test(text);
}

export async function autoDetectClearedAsks(
  db: D1Database,
  recentMessages: Array<{ id?: string; source: string; ref: string; author: string; text: string; ts: string; threadRootId?: string | null }>,
): Promise<number> {
  if (recentMessages.length === 0) return 0;
  const openRows = await db
    .prepare("SELECT id, source, source_ref, ask_text, owner, created_at FROM open_asks WHERE status = 'open' ORDER BY updated_at DESC LIMIT 80")
    .all<{ id: string; source: string; source_ref: string | null; ask_text?: string | null; owner: string | null; created_at: string }>();
  let marked = 0;
  const now = new Date().toISOString();
  const extractKeywords = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !["that", "this", "with", "from", "have", "will", "just", "please", "confirm", "check", "update", "about", "there", "their", "would", "could", "should"].includes(w)),
    );
  for (const ask of openRows.results) {
    const askOwner = (ask.owner || "").trim().toLowerCase();
    const ownerFirst = askOwner.split(/[\s.@]/)[0] || "";
    const askIdTail = ask.id.includes(":") ? ask.id.slice(ask.id.indexOf(":") + 1) : ask.id;
    const isChannel = Boolean(ask.source_ref && ask.source_ref.startsWith("#"));
    const askKeywords = extractKeywords(ask.ask_text || "");
    const match = recentMessages.find((m) => {
      if (m.source !== ask.source) return false;
      if (!m.ref || !ask.source_ref || m.ref !== ask.source_ref) return false;
      if (m.ts <= ask.created_at) return false;
      const replyAuthor = (m.author || "").trim().toLowerCase();
      const differentPersonReplied = Boolean(askOwner && replyAuthor && replyAuthor !== askOwner);
      const sameThread = Boolean(m.threadRootId && m.threadRootId === askIdTail);
      if (sameThread && (differentPersonReplied || detectResolutionText(m.text))) return true;
      // In a DM, any later reply from the other person clears the ask
      if (!isChannel && differentPersonReplied) return true;
      // In a multi-person channel, require either mentioning the asker or keyword overlap alongside resolution text
      const lowerReply = m.text.toLowerCase();
      const mentionsAsker = Boolean(ownerFirst && ownerFirst.length >= 3 && lowerReply.includes(ownerFirst));
      if (mentionsAsker && (differentPersonReplied || detectResolutionText(m.text))) return true;
      if (detectResolutionText(m.text) && askKeywords.size > 0) {
        for (const kw of askKeywords) {
          if (lowerReply.includes(kw)) return true;
        }
      }
      return false;
    });
    if (match) {
      const replyEvidence = match.id ? `reply:${match.source}:${match.id} by ${match.author || "user"}` : null;
      await db
        .prepare(
          "UPDATE open_asks SET status = 'answered', updated_at = ?1, cleared_at = ?2, evidence_url = COALESCE(evidence_url, ?3) WHERE id = ?4 AND status = 'open'",
        )
        .bind(now, match.ts, replyEvidence, ask.id)
        .run();
      marked++;
    }
  }
  return marked;
}
