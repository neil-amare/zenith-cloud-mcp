import { describe, expect, it } from "vitest";
import { decryptJson, encryptJson, generateTotp, hmacSign, hmacVerify, pkceChallenge, verifyTotp } from "../src/shared/crypto.js";
import { extractLinks, isSecretKey, redactUrlCredentials, scrubSecrets } from "../src/shared/redaction.js";
import { ALL_SCOPES, hasScope } from "../src/shared/scopes.js";
import { mergeSetCookies } from "../src/shared/cookies.js";
import { assertSameOriginPath } from "../src/shared/urlGuard.js";
import {
  autoDetectClearedAsks,
  clampWatermarkIso,
  detectResolutionText,
  diffCheckoutState,
  diffWordPressPages,
  extractAskCandidates,
  isActiveManilaHours,
  isCampaignActiveAt,
  isDraftInWindowAt,
  isSuspectRoundCount,
  listAllSyncStates,
  maxIsoTimestamp,
  normalizeIsoUtc,
  parseGoogleDocOrSheetUrl,
  resolvePumbleMentions,
  safeJsonParse,
  sanitizeFtsQuery,
  shortStableHash,
  updateSyncState,
} from "../src/shared/intelligence.js";
import { MondayConnector, stripHtmlTags } from "../src/connectors/monday.js";
import { ComposioConnector } from "../src/connectors/composio.js";
import { KlaviyoConnector } from "../src/connectors/klaviyo.js";
import { acquireD1Lock, releaseD1Lock } from "../src/shared/locks.js";
import { attachPhTimestamps, formatPhDateStamp, formatPhTime, formatRelativeAge, manilaDayStartIso } from "../src/shared/timePh.js";
import { hashPassword, isAllowedEmail, verifyPassword, WORKSPACE_USER_ID } from "../src/shared/users.js";
import { putCredential, resolveCredentialForActor } from "../src/shared/vault.js";
import { logAudit } from "../src/shared/vault.js";
import {
  runSyncSources,
  selectScheduledTiers,
  syncAmareSource,
  syncCmsSource,
  syncDriveSource,
  syncGmailSource,
  syncPumbleSource,
  syncWordPressSource,
  withSourceLease,
  type SyncEngineDeps,
} from "../src/shared/syncEngine.js";

// Minimal in-memory fake D1 + KV for syncEngine tests
function createFakeDb() {
  const syncState = new Map<string, { status: string; last_sync_at: string; cursor_meta_json: string; summary_json: string; last_error: string | null }>();
  const changeFeed: Array<Record<string, unknown>> = [];
  const openAsks = new Map<string, Record<string, unknown>>();
  const driveFiles = new Map<string, Record<string, unknown>>();
  const snapshots = new Map<string, { payload_json: string; updated_at: string }>();
  const ftsDeleted: string[] = [];
  const locks = new Map<string, { holder: string; expires_at_ms: number }>();
  const auditRows: Array<{ detail_json: string }> = [];
  const userCreds = new Map<string, Record<string, unknown>>();

  const execStmt = (sql: string, args: unknown[]) => {
    const q = sql.replace(/\s+/g, " ").trim();
    if (q.startsWith("SELECT cursor_meta_json, summary_json FROM sync_state")) {
      const r = syncState.get(String(args[0]));
      return { first: r ? { cursor_meta_json: r.cursor_meta_json, summary_json: r.summary_json } : null };
    }
    if (q.startsWith("SELECT cursor_meta_json FROM sync_state")) {
      const m = q.match(/source = '(\w+)'/);
      const key = m ? m[1] : String(args[0]);
      const r = syncState.get(key);
      return { first: r ? { cursor_meta_json: r.cursor_meta_json } : null };
    }
    if (q.startsWith("INSERT INTO sync_state")) {
      syncState.set(String(args[0]), {
        status: String(args[1]),
        last_sync_at: String(args[2]),
        cursor_meta_json: String(args[3]),
        summary_json: String(args[4]),
        last_error: args[5] === null ? null : String(args[5]),
      });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("SELECT source, status, last_sync_at, cursor_meta_json, summary_json, last_error FROM sync_state")) {
      const rows = [...syncState.entries()].map(([source, v]) => ({ source, ...v }));
      return { results: rows };
    }
    if (q.startsWith("SELECT payload_json, updated_at FROM source_snapshots")) {
      const s = snapshots.get(String(args[0]));
      return { first: s ?? null };
    }
    if (q.startsWith("SELECT holder, expires_at_ms FROM distributed_locks")) {
      const l = locks.get(String(args[0]));
      return { first: l ?? null };
    }
    if (q.startsWith("INSERT OR IGNORE INTO change_feed") || q.startsWith("INSERT INTO change_feed")) {
      const hasOwner = q.includes("owner_user_id");
      const dedupeKey = String(hasOwner ? args[10] : args[9]);
      const titleVal = hasOwner ? args[7] : args[6];
      const summaryVal = hasOwner ? args[8] : args[7];
      const existingIdx = changeFeed.findIndex((e) => e.dedupe_key === dedupeKey);
      if (existingIdx < 0) {
        changeFeed.push({
          ts: args[0],
          owner_user_id: hasOwner ? args[1] : "__workspace__",
          source: hasOwner ? args[2] : args[1],
          kind: hasOwner ? args[3] : args[2],
          ref_id: hasOwner ? args[4] : args[3],
          container: hasOwner ? args[5] : args[4],
          actor: hasOwner ? args[6] : args[5],
          title: titleVal,
          summary: summaryVal,
          link: hasOwner ? args[9] : args[8],
          dedupe_key: dedupeKey,
        });
        return { meta: { changes: 1 } };
      }
      if (q.includes("ON CONFLICT(dedupe_key) DO UPDATE")) {
        const prev = changeFeed[existingIdx];
        if (prev.summary !== summaryVal || prev.title !== titleVal) {
          prev.title = titleVal;
          prev.summary = summaryVal;
          return { meta: { changes: 1 } };
        }
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith("INSERT INTO open_asks")) {
      const id = String(args[0]);
      const hasOwner = q.includes("owner_user_id");
      const prev = openAsks.get(id);
      const statusArg = hasOwner ? args[7] : args[6];
      const nextStatus =
        prev && ["cleared", "answered", "likely_cleared"].includes(String(prev.status)) && statusArg === "open"
          ? prev.status
          : statusArg;
      openAsks.set(id, {
        id,
        owner_user_id: hasOwner ? args[1] : "__workspace__",
        source: hasOwner ? args[2] : args[1],
        source_ref: hasOwner ? args[3] : args[2],
        ask_text: hasOwner ? args[4] : args[3],
        owner: hasOwner ? args[5] : args[4],
        status: nextStatus,
        evidence_url: (hasOwner ? args[8] : args[7]) || prev?.evidence_url || null,
        created_at: prev?.created_at || (hasOwner ? args[9] : args[8]),
        updated_at: hasOwner ? args[10] : args[9],
      });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("SELECT id, source, source_ref,") && q.includes("FROM open_asks")) {
      const rows = [...openAsks.values()].filter((a) => a.status === "open");
      return { results: rows };
    }
    if (q.startsWith("UPDATE open_asks SET status = ?1")) {
      const row = openAsks.get(String(args[5]));
      if (row && row.status === "open") {
        row.status = String(args[0]);
        row.updated_at = args[1];
        row.cleared_at = args[2];
        row.cleared_reason = args[3];
        row.evidence_url = row.evidence_url || args[4];
      }
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("INSERT INTO drive_files")) {
      const id = String(args[0]);
      const hasOwner = q.includes("owner_user_id");
      const isRemoveInsert = q.includes(", '', NULL, ?4, NULL, 1,") || q.includes(", '', NULL, ?5, NULL, 1,");
      if (isRemoveInsert) {
        const prev = driveFiles.get(id);
        driveFiles.set(id, {
          id,
          owner_user_id: hasOwner ? args[1] : "__workspace__",
          account_email: hasOwner ? args[2] : args[1],
          name: prev?.name || (hasOwner ? args[3] : args[2]),
          modified_at: hasOwner ? args[4] : args[3],
          trashed: 1,
        });
      } else {
        driveFiles.set(id, {
          id,
          owner_user_id: hasOwner ? args[1] : "__workspace__",
          account_email: hasOwner ? args[2] : args[1],
          name: hasOwner ? args[3] : args[2],
          mime_type: hasOwner ? args[4] : args[3],
          drive_id: hasOwner ? args[5] : args[4],
          modified_at: hasOwner ? args[6] : args[5],
          web_view_link: hasOwner ? args[7] : args[6],
          trashed: hasOwner ? args[8] : args[7],
        });
      }
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("DELETE FROM search_fts WHERE doc_key")) {
      ftsDeleted.push(String(args[0]));
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("INSERT INTO source_snapshots")) {
      snapshots.set(String(args[0]), { payload_json: String(args[1]), updated_at: String(args[2]) });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("INSERT INTO distributed_locks")) {
      const key = String(args[0]);
      const holder = String(args[1]);
      const exp = Number(args[2]);
      const nowMs = Number(args[4]);
      const existing = locks.get(key);
      if (!existing || existing.expires_at_ms <= nowMs) {
        locks.set(key, { holder, expires_at_ms: exp });
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith("DELETE FROM distributed_locks")) {
      const key = String(args[0]);
      const holder = String(args[1]);
      const existing = locks.get(key);
      if (existing && existing.holder === holder) {
        locks.delete(key);
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith("INSERT INTO audit_log")) {
      auditRows.push({ detail_json: String(args[6]) });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("INSERT INTO user_credentials")) {
      const k = `${args[0]}:${args[1]}`;
      userCreds.set(k, {
        user_id: args[0],
        service: args[1],
        kind: args[2],
        ciphertext: args[3],
        iv: args[4],
        meta_json: args[5],
        expires_at: args[6],
        updated_at: args[7],
      });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("SELECT user_id, service, kind, ciphertext, iv, meta_json, expires_at, updated_at FROM user_credentials")) {
      const k = `${args[0]}:${args[1]}`;
      return { first: userCreds.get(k) ?? null };
    }
    return { results: [], first: null, meta: { changes: 0 } };
  };

  const db = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...vals: unknown[]) {
          bound = vals;
          return stmt;
        },
        async first() {
          return execStmt(sql, bound).first ?? null;
        },
        async all() {
          return { results: execStmt(sql, bound).results ?? [] };
        },
        async run() {
          return execStmt(sql, bound);
        },
        _exec: () => execStmt(sql, bound),
      };
      return stmt;
    },
    async batch(stmts: Array<{ _exec?: () => { meta?: { changes: number } } }>) {
      return stmts.map((s) => (s._exec ? s._exec() : { meta: { changes: 0 } }));
    },
  } as unknown as D1Database;

  return { db, syncState, changeFeed, openAsks, driveFiles, snapshots, ftsDeleted, locks, auditRows, userCreds };
}

function createFakeKv() {
  const store = new Map<string, string>();
  return {
    store,
    kv: {
      async get(k: string) { return store.get(k) ?? null; },
      async put(k: string, v: string) { store.set(k, v); },
      async delete(k: string) { store.delete(k); },
    } as unknown as KVNamespace,
  };
}

describe("crypto primitives", () => {
  it("encrypts and decrypts JSON payloads with AES-256-GCM", async () => {
    const payload = { token: "abc", nested: { count: 42 }, cookies: [{ name: "sid", value: "xyz" }] };
    const enc = await encryptJson("test-master-vault-key-32-chars!!", payload);
    expect(enc.ciphertext).not.toContain("abc");
    const dec = await decryptJson<typeof payload>("test-master-vault-key-32-chars!!", enc.ciphertext, enc.iv);
    expect(dec).toEqual(payload);
  });

  it("generates and verifies RFC 6238 TOTP codes with skew window", async () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const now = 1_796_990_000_000;
    const code = await generateTotp(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(await verifyTotp(secret, code, now)).toBe(true);
    expect(await verifyTotp(secret, code, now + 25_000)).toBe(true);
    expect(await verifyTotp(secret, "000000", now)).toBe(false);
  });

  it("signs and verifies HMAC cookies and PKCE S256 challenges", async () => {
    const sig = await hmacSign("secret", "neil.9999999999");
    expect(await hmacVerify("secret", "neil.9999999999", sig)).toBe(true);
    expect(await hmacVerify("secret", "other.9999999999", sig)).toBe(false);
    const ch = await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
    expect(ch).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
});

describe("redaction boundary", () => {
  it("scrubs real secret keys without dropping harmless column ids", () => {
    expect(isSecretKey("access_token")).toBe(true);
    expect(isSecretKey("Sso-Token")).toBe(true);
    expect(isSecretKey("sso_token")).toBe(true);
    expect(isSecretKey("primary_key")).toBe(false);
    expect(isSecretKey("session_count")).toBe(false);
    const cleaned = scrubSecrets({
      primary_key: "row_1",
      session_count: 5,
      access_token: "secret123",
      note: "check https://example.com/a?token=leak&ok=1.",
    });
    expect(cleaned).toEqual({
      primary_key: "row_1",
      session_count: 5,
      note: "check https://example.com/a?token=%5BREDACTED%5D&ok=1.",
    });
  });

  it("extracts and redacts links from text", () => {
    const links = extractLinks("See https://promo.tryzenith.ph/lp?code=xyz&tab=1, and https://lp.tryzenith.ph/demo.");
    expect(links).toEqual([
      "https://promo.tryzenith.ph/lp?code=%5BREDACTED%5D&tab=1",
      "https://lp.tryzenith.ph/demo",
    ]);
    expect(redactUrlCredentials("https://user:pass@example.com/x")).toBe("https://example.com/x");
  });
});

describe("scopes", () => {
  it("enforces read-only vs full scopes for multi-user OAuth tokens", () => {
    expect(ALL_SCOPES).toContain("mcp:full");
    expect(hasScope(["mcp:full"], "wordpress:write")).toBe(true);
    expect(hasScope(["mcp:read"], "pumble:read")).toBe(true);
    expect(hasScope(["mcp:read"], "pumble:write")).toBe(false);
    expect(hasScope(["pumble:write"], "pumble:write")).toBe(true);
    expect(hasScope(["pumble:write"], "monday:write")).toBe(false);
  });
});

describe("urlGuard SSRF & path pinning", () => {
  it("allows valid same-origin paths and rejects traversal / cross-origin / @-authority tricks", () => {
    expect(assertSameOriginPath("https://api-ga.pumble.com", "/info")).toBe("https://api-ga.pumble.com/info");
    expect(assertSameOriginPath("https://work.amaregroup.ph", "/api/me", "/api/")).toBe("https://work.amaregroup.ph/api/me");
    expect(() => assertSameOriginPath("https://api-ga.pumble.com", "@evil.example.com/x")).toThrow();
    expect(() => assertSameOriginPath("https://tryzenith.monday.com", "//evil.example.com/x")).toThrow();
    expect(() => assertSameOriginPath("https://work.amaregroup.ph", "/api/../admin", "/api/")).toThrow();
    expect(() => assertSameOriginPath("https://work.amaregroup.ph", "/api/%2e%2e/logout", "/api/")).toThrow();
    expect(() => assertSameOriginPath("https://work.amaregroup.ph", "/api/%252e%252e/admin", "/api/")).toThrow();
    expect(() => assertSameOriginPath("https://work.amaregroup.ph", "/other", "/api/")).toThrow();
  });
});

describe("rolling Set-Cookie merger", () => {
  it("updates changed cookies, deletes cleared/Max-Age=0 cookies, and reports unchanged when identical", () => {
    const a = mergeSetCookies("sid=old; keep=1", ["sid=new; Path=/; HttpOnly", "extra=2; Secure"]);
    expect(a.changed).toBe(true);
    expect(a.header).toContain("sid=new");
    expect(a.header).toContain("keep=1");
    expect(a.header).toContain("extra=2");
    const b = mergeSetCookies(a.header, ["sid=new; Path=/"]);
    expect(b.changed).toBe(false);
    const c = mergeSetCookies(a.header, ["sid=; Path=/; Max-Age=0"]);
    expect(c.changed).toBe(true);
    expect(c.header).not.toContain("sid=");
    expect(c.header).toContain("keep=1");
  });
});

describe("intelligence helpers", () => {
  it("resolves Pumble mention tags to human names", () => {
    const map = new Map([["6a59cc963130c767070f466a", "Czekinah Tolentino"]]);
    expect(resolvePumbleMentions("hi <<@6a59cc963130c767070f466a>> check this", map)).toBe("hi @Czekinah Tolentino check this");
  });

  it("computes checkout split-test deltas and WordPress diffs", () => {
    const diff = diffCheckoutState(
      { splitTests: [{ "Test↕": "Night Cream", "Status↕": "Leaning", Leading: "ctrl", "Day↕": "Day 3", "Visitors↕": "1,000", "Orders↕": "200" }] },
      { pages: [], offers: [], splitTests: [{ "Test↕": "Night Cream", "Status↕": "Leaning", Leading: "variant · 91%", "Day↕": "Day 4", "Visitors↕": "1,590", "Orders↕": "308" }] },
    );
    expect(diff.splitDeltas[0].visitorsDelta).toBe(590);
    expect(diff.splitDeltas[0].ordersDelta).toBe(108);
    expect(diff.splitDeltas[0].leaderChanged).toBe(true);

    const wp = diffWordPressPages(
      [{ id: 1, slug: "lp-1", title: "Old", modified: "2026-12-10" }],
      [{ id: 1, slug: "lp-1", title: "New", modified: "2026-12-11" }, { id: 2, slug: "lp-2", title: "Added", modified: "2026-12-11" }],
    );
    expect(wp.added).toHaveLength(1);
    expect(wp.modified).toHaveLength(1);
  });

  it("parses Google Docs/Sheets links, sanitizes FTS queries, and detects asks", () => {
    expect(parseGoogleDocOrSheetUrl("https://docs.google.com/document/d/15e0kIl8I3QVsYG26qLue3gxvZhuTtpHCLTAjaYwIisM/edit")).toEqual({
      kind: "doc",
      id: "15e0kIl8I3QVsYG26qLue3gxvZhuTtpHCLTAjaYwIisM",
    });
    expect(parseGoogleDocOrSheetUrl("https://docs.google.com/spreadsheets/d/1IjpZ8KF7EJ1wAh56glRGdG6Pxe_7RzCgQ9MOwZyxNW8/edit")).toEqual({
      kind: "sheet",
      id: "1IjpZ8KF7EJ1wAh56glRGdG6Pxe_7RzCgQ9MOwZyxNW8",
    });
    expect(sanitizeFtsQuery("lp-1 timer?")).toBe('"lp-1"* AND "timer"*');
    expect(sanitizeFtsQuery("#1135 @neil A/B")).toBe('"1135"* AND "neil"* AND "A"* AND "B"*');
    const asks = extractAskCandidates([
      { id: "m1", source: "pumble", ref: "#funnels", author: "Kinah", text: "Can you confirm the Dec 16 move window?", ts: "2026-12-11T15:00:00Z" },
      { id: "m2", source: "pumble", ref: "#funnels", author: "Neil", text: "ok", ts: "2026-12-11T15:01:00Z" },
    ]);
    expect(asks).toHaveLength(1);
  });

  it("evaluates Manila active work hours (9 AM to 2 AM PHT) and detects resolution replies", () => {
    // 01:00 UTC = 09:00 PHT (active), 17:30 UTC = 01:30 PHT (active), 18:30 UTC = 02:30 PHT (overnight), 00:30 UTC = 08:30 PHT (overnight)
    expect(isActiveManilaHours(new Date("2026-12-12T01:00:00Z"))).toBe(true);
    expect(isActiveManilaHours(new Date("2026-12-12T17:30:00Z"))).toBe(true);
    expect(isActiveManilaHours(new Date("2026-12-12T18:30:00Z"))).toBe(false);
    expect(isActiveManilaHours(new Date("2026-12-12T00:30:00Z"))).toBe(false);
    expect(detectResolutionText("fixed and pushed to prod!")).toBe(true);
    expect(detectResolutionText("still checking this")).toBe(false);
  });
});

describe("accuracy & completeness fixes", () => {
  it("fixes Monday stripHtmlTags so the letter 's' is never stripped", () => {
    expect(stripHtmlTags("<p>Please check the   process &amp; assets</p>")).toBe("Please check the process &amp; assets");
    expect(stripHtmlTags("<div>success   status</div>")).toBe("success status");
  });

  it("normalizes all timestamp formats to UTC ISO with Z", () => {
    // WordPress naive PH local time (+08:00)
    expect(normalizeIsoUtc("2026-12-11T19:30:00", 8)).toBe("2026-12-11T11:30:00.000Z");
    // Klaviyo +00:00 with microseconds
    expect(normalizeIsoUtc("2026-12-11T10:15:30.123456+00:00")).toBe("2026-12-11T10:15:30.123Z");
    // Pumble epoch ms
    expect(normalizeIsoUtc(1796990296000)).toBe(new Date(1796990296000).toISOString());
    expect(normalizeIsoUtc("")).toBeNull();
  });

  it("flags suspect round counts only when unconfirmed by expected totals", () => {
    expect(isSuspectRoundCount(20, null)).toBe(true);
    expect(isSuspectRoundCount(100, null)).toBe(true);
    expect(isSuspectRoundCount(100, 100)).toBe(false);
    expect(isSuspectRoundCount(20, 282)).toBe(true);
    expect(isSuspectRoundCount(96, 96)).toBe(false);
  });

  it("evaluates CMS campaign active window and draft-in-window accurately", () => {
    const nowMs = Date.parse("2026-12-12T02:00:00Z");
    // Ended Christmas campaign still status=published must NOT be active
    expect(
      isCampaignActiveAt({ status: "published", startAt: "2026-12-01T00:00:00Z", endAt: "2026-12-07T14:30:00Z" }, nowMs),
    ).toBe(false);
    // Running published campaign IS active
    expect(
      isCampaignActiveAt({ status: "published", startAt: "2026-12-10T00:00:00Z", endAt: "2026-12-20T00:00:00Z" }, nowMs),
    ).toBe(true);
    // Draft inside its window is NOT active, but IS flagged as draft-in-window
    const draftCamp = { status: "draft", startAt: "2026-12-11T00:00:00Z", endAt: "2026-12-15T00:00:00Z" };
    expect(isCampaignActiveAt(draftCamp, nowMs)).toBe(false);
    expect(isDraftInWindowAt(draftCamp, nowMs)).toBe(true);
    const expired = { timing: "running", endAt: new Date(nowMs).toISOString() };
    expect(isCampaignActiveAt({ ...expired, status: "published" }, nowMs)).toBe(false);
    expect(isDraftInWindowAt({ ...expired, status: "draft" }, nowMs)).toBe(false);
  });

  it("paginates Klaviyo across page boundaries (0, N, N+1) via links.next", async () => {
    const makeKlaviyo = (pages: Array<{ data: Array<{ id: string }>; next: string | null }>) => {
      const k = new KlaviyoConnector({} as D1Database, "key");
      let call = 0;
      k.api = async () => {
        const p = pages[call++] || { data: [], next: null };
        return { data: p.data, links: { next: p.next } };
      };
      return k;
    };

    // 0 items
    const r0 = await makeKlaviyo([{ data: [], next: null }]).paginateAll("/api/lists/");
    expect(r0).toMatchObject({ items: [], pagesFetched: 1, complete: true });

    // Exactly N items on 1 page
    const rN = await makeKlaviyo([{ data: [{ id: "1" }, { id: "2" }], next: null }]).paginateAll("/api/lists/");
    expect(rN.items).toHaveLength(2);
    expect(rN.complete).toBe(true);

    // N+1 items across 2 pages
    const rN1 = await makeKlaviyo([
      { data: [{ id: "1" }, { id: "2" }], next: "https://a.klaviyo.com/api/lists/?page%5Bcursor%5D=c2" },
      { data: [{ id: "3" }], next: null },
    ]).paginateAll("/api/lists/");
    expect(rN1.items).toHaveLength(3);
    expect(rN1.pagesFetched).toBe(2);
    expect(rN1.complete).toBe(true);
  });

  it("marks CMS failure as blocked/partial and never complete, and increments consecutiveFailures on partial", async () => {
    const fake = createFakeDb();
    const deps = {
      db: fake.db,
      cms: {
        async syncSummary() {
          return {
            connected: false,
            complete: false,
            pagesFetched: 0,
            expectedCount: 0,
            fetchedCount: 0,
            errors: ["HTTP 502"],
            campaignsCount: 0,
            activeCampaigns: [],
            draftCampaignsInWindow: [],
            landingPagesCount: 0,
            publishedLandingPages: 0,
            draftLandingPages: 0,
            pendingDraftsCount: 0,
            collections: {},
            recentPages: [],
            campaignProblems: null,
            newestAt: null,
          };
        },
      },
    } as unknown as SyncEngineDeps;

    const res = await syncCmsSource(deps);
    expect(res.status).toBe("blocked");
    const st1 = fake.syncState.get("cms");
    expect(st1?.status).toBe("blocked");
    expect(JSON.parse(st1!.cursor_meta_json).consecutiveFailures).toBe(1);

    // Partial status must also increment consecutiveFailures
    const r2 = await updateSyncState(fake.db, "cms", { status: "partial", lastError: "truncated" });
    expect(r2.consecutiveFailures).toBe(2);
  });

  it("records thrown connector errors in sync_state and increments consecutiveFailures", async () => {
    const fake = createFakeDb();
    const deps = {
      db: fake.db,
      klaviyo: {
        async syncSummary() {
          throw new Error("Klaviyo 500 boom");
        },
      },
    } as unknown as SyncEngineDeps;

    const res = await runSyncSources(deps, ["klaviyo"]);
    expect(res.klaviyo.status).toBe("error");
    expect(res.klaviyo.consecutiveFailures).toBe(1);
    expect(fake.syncState.get("klaviyo")?.status).toBe("error");
    expect(fake.syncState.get("klaviyo")?.last_error).toContain("Klaviyo 500 boom");
  });

  it("tombstones Drive removed changes even when change.file is omitted", async () => {
    const fake = createFakeDb();
    await updateSyncState(fake.db, "drive", { status: "complete", cursorMeta: { changeTokens: { acct1: "tok1" } } });
    const deps = {
      db: fake.db,
      composio: {
        async listConnectedAccounts() {
          return { accounts: [{ id: "acct1", userId: "neil@amare", status: "ACTIVE", toolkit: "googledrive" }] };
        },
        async proxyExecute() {
          return {
            data: {
              newStartPageToken: "tok2",
              changes: [
                { fileId: "file-del-1", removed: true },
                { fileId: "file-keep-1", removed: false, file: { id: "file-keep-1", name: "Body Lotion brief", mimeType: "application/vnd.google-apps.document", modifiedTime: "2026-12-12T01:00:00Z" } },
              ],
            },
          };
        },
      },
    } as unknown as SyncEngineDeps;

    const res = await syncDriveSource(deps);
    expect(res.status).toBe("complete");
    expect(res.removedCount).toBe(1);
    expect(res.totalFiles).toBe(1);
    expect(fake.driveFiles.get("file-del-1")?.trashed).toBe(1);
    expect(fake.driveFiles.get("file-keep-1")?.name).toBe("Body Lotion brief");
    expect(fake.ftsDeleted).toContain("drive:file-del-1");
    expect(fake.changeFeed.some((e) => e.kind === "file_removed" && e.ref_id === "file-del-1")).toBe(true);
  });

  it("ingests Pumble bursts > 50 messages without slicing off older events", async () => {
    const fake = createFakeDb();
    const baseTs = Date.parse("2026-12-12T01:00:00Z");
    const burst = Array.from({ length: 75 }, (_, i) => ({
      id: `m-${i}`,
      channel_id: "ch1",
      channel_name: "#funnels",
      author_name: "Kinah",
      text: `Update number ${i} on campaign rollout`,
      ts: baseTs + i * 1000,
      thread_root_id: null,
    }));
    const deps = {
      db: fake.db,
      pumble: {
        async syncLive() {
          return { complete: true, newestTs: baseTs + 74_000, remoteNewestTs: baseTs + 74_000, pagesFetched: 2, channelErrors: [] };
        },
        async status() {
          return { store: { channels: 14, people: 30, messages: 2000, newestTs: baseTs + 74_000, newestAt: new Date(baseTs + 74_000).toISOString() }, summary: {} };
        },
        async messagesSince() {
          return burst;
        },
      },
    } as unknown as SyncEngineDeps;

    const res = await syncPumbleSource(deps, true);
    expect(res.status).toBe("complete");
    expect(res.feedInserted).toBe(75);
    expect(fake.changeFeed).toHaveLength(75);
  });

  it("auto-clears an open ask when the other person replies with Yesss! or Keep it, thanks Neil!", async () => {
    const fake = createFakeDb();
    fake.openAsks.set("pumble:ask1", {
      id: "pumble:ask1",
      source: "pumble",
      source_ref: "DM: Neriza",
      owner: "Neil D.",
      status: "open",
      created_at: "2026-12-11T10:00:00.000Z",
      updated_at: "2026-12-11T10:00:00.000Z",
      evidence_url: null,
    });
    fake.openAsks.set("pumble:ask2", {
      id: "pumble:ask2",
      source: "pumble",
      source_ref: "#funnels",
      ask_text: "Should we keep the banner on lp-1?",
      owner: "Neil D.",
      status: "open",
      created_at: "2026-12-11T11:00:00.000Z",
      updated_at: "2026-12-11T11:00:00.000Z",
      evidence_url: null,
    });
    fake.openAsks.set("pumble:ask3", {
      id: "pumble:ask3",
      source: "pumble",
      source_ref: "#funnels",
      ask_text: "Please check the checkout timer on lp-3",
      owner: "Ralph",
      status: "open",
      created_at: "2026-12-11T11:00:00.000Z",
      updated_at: "2026-12-11T11:00:00.000Z",
      evidence_url: null,
    });

    const cleared = await autoDetectClearedAsks(fake.db, [
      { id: "r1", source: "pumble", ref: "DM: Neriza", author: "Neriza", text: "Yesss!", ts: "2026-12-11T10:04:00.000Z" },
      { id: "r2", source: "pumble", ref: "#funnels", author: "Kinah", text: "Keep it, thanks Neil!", ts: "2026-12-11T11:05:00.000Z" },
    ]);
    expect(cleared).toBe(2);
    expect(fake.openAsks.get("pumble:ask1")?.status).toBe("answered");
    expect(String(fake.openAsks.get("pumble:ask1")?.cleared_reason || "")).toContain("Neriza");
    expect(fake.openAsks.get("pumble:ask2")?.status).toBe("answered");
    expect(String(fake.openAsks.get("pumble:ask2")?.cleared_reason || "")).toContain("Kinah");
    // Unrelated ask in the same channel must NOT be cleared (AW-52)
    expect(fake.openAsks.get("pumble:ask3")?.status).toBe("open");
  });

  it("prevents overlapping cron runs on the same source via KV lease", async () => {
    const { kv } = createFakeKv();
    let releaseFirst!: () => void;
    const firstStarted = new Promise<void>((res) => {
      releaseFirst = res;
    });
    let holdGate!: () => void;
    const gate = new Promise<void>((res) => {
      holdGate = res;
    });

    const p1 = withSourceLease(kv, "pumble", 120, async () => {
      releaseFirst();
      await gate;
      return "first-done";
    });
    await firstStarted;
    const p2 = await withSourceLease(kv, "pumble", 120, async () => "second-should-skip");
    expect(p2.skipped).toBe(true);
    holdGate();
    const r1 = await p1;
    expect(r1).toEqual({ skipped: false, value: "first-done" });
    // After release, a new run succeeds
    const r3 = await withSourceLease(kv, "pumble", 120, async () => "third-ok");
    expect(r3).toEqual({ skipped: false, value: "third-ok" });
  });

  it("acquires atomic D1 lock exclusively and releases only for the lock holder", async () => {
    const fake = createFakeDb();
    const h1 = await acquireD1Lock(fake.db, "lock:refresh:amare_work_oauth", 30_000);
    expect(h1).toBeTruthy();
    const h2 = await acquireD1Lock(fake.db, "lock:refresh:amare_work_oauth", 30_000);
    expect(h2).toBeNull();
    // Wrong holder cannot release
    await releaseD1Lock(fake.db, "lock:refresh:amare_work_oauth", "wrong-holder");
    expect(await acquireD1Lock(fake.db, "lock:refresh:amare_work_oauth", 30_000)).toBeNull();
    // Real holder releases cleanly
    await releaseD1Lock(fake.db, "lock:refresh:amare_work_oauth", h1!);
    expect(await acquireD1Lock(fake.db, "lock:refresh:amare_work_oauth", 30_000)).toBeTruthy();
  });

  it("scrubs secrets before writing audit_log detail_json", async () => {
    const fake = createFakeDb();
    await logAudit(fake.db, "owner", "auth", "test", true, 5, {
      access_token: "super-secret-value",
      safeCount: 42,
      url: "https://example.com/x?token=leak123&ok=1",
    });
    expect(fake.auditRows).toHaveLength(1);
    const saved = JSON.parse(fake.auditRows[0].detail_json);
    expect(saved.access_token).toBeUndefined();
    expect(saved.safeCount).toBe(42);
    expect(saved.url).toContain("token=%5BREDACTED%5D");
  });

  it("throws on Composio HTTP 200 responses with successful:false or upstream 4xx/5xx", async () => {
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ successful: false, error: "Token expired" }), { status: 200 })) as typeof fetch;
      const c = new ComposioConnector("test-key");
      await expect(c.executeTool({ toolSlug: "GMAIL_FETCH_EMAILS" })).rejects.toThrow("Token expired");

      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ status: 403, data: { error: { message: "Forbidden" } } }), { status: 200 })) as typeof fetch;
      await expect(c.proxyExecute({ connectedAccountId: "a1", endpoint: "https://www.googleapis.com/drive/v3/changes" })).rejects.toThrow("upstream HTTP 403");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("throws when Monday GraphQL returns errors on HTTP 200", async () => {
    const m = new MondayConnector({} as D1Database, "key", "https://tryzenith.monday.com");
    m.webRequest = async () => ({ status: 200, data: { errors: [{ message: "Complexity budget exhausted" }] } });
    await expect(m.graphql("query { boards { id } }")).rejects.toThrow("Complexity budget exhausted");
  });

  it("retries Klaviyo 429 responses respecting Retry-After", async () => {
    const origFetch = globalThis.fetch;
    const fake = createFakeDb();
    let attempts = 0;
    try {
      const k = new KlaviyoConnector(fake.db, "test-master-vault-key-32-chars!!");
      // Seed encrypted klaviyo_amare credential via fake db override
      const enc = await encryptJson("test-master-vault-key-32-chars!!", { apiKey: "pk_test_123" });
      const origPrep = fake.db.prepare.bind(fake.db);
      (fake.db as unknown as { prepare: (s: string) => unknown }).prepare = (sql: string) => {
        if (sql.includes("FROM user_credentials")) {
          return {
            bind() { return this; },
            async first() {
              return { user_id: WORKSPACE_USER_ID, service: "klaviyo_amare", kind: "api_key", ciphertext: enc.ciphertext, iv: enc.iv, meta_json: "{}", expires_at: null, updated_at: new Date().toISOString() };
            },
          };
        }
        return origPrep(sql);
      };
      globalThis.fetch = (async () => {
        attempts++;
        if (attempts === 1) {
          return new Response("rate limited", { status: 429, headers: { "Retry-After": "0.01" } });
        }
        return new Response(JSON.stringify({ data: [{ id: "list1" }] }), { status: 200 });
      }) as typeof fetch;
      const res = await k.api("/api/lists/");
      expect(attempts).toBe(2);
      expect(res.data).toHaveLength(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("marks Pumble snapshot_only as blocked instead of complete (P-22)", async () => {
    const fake = createFakeDb();
    const deps = {
      db: fake.db,
      pumble: {
        async syncLive() {
          return { mode: "snapshot_only", complete: false, message: "No live Pumble token in vault yet" };
        },
        async status() {
          return { store: { channels: 14, people: 22, messages: 2760, newestTs: 1797003338000, newestAt: "2026-12-11T15:35:38.000Z" }, summary: {} };
        },
        async messagesSince() {
          return [];
        },
      },
    } as unknown as SyncEngineDeps;
    const res = await syncPumbleSource(deps, true);
    expect(res.status).toBe("blocked");
    expect(fake.syncState.get("pumble")?.status).toBe("blocked");
    expect(fake.syncState.get("pumble")?.last_error).toContain("No live Pumble token");
  });

  it("does not mark Amare Work blocked or overwrite sync_state when refreshLive is false (AW-29, AW-53)", async () => {
    const fake = createFakeDb();
    await updateSyncState(fake.db, "amare", {
      status: "complete",
      cursorMeta: { fullSignInBy: "2027-01-10T00:00:00.000Z", daysUntilFullSignIn: 29 },
    });
    const deps = {
      db: fake.db,
      amare: {
        async postsSince() {
          return [{ id: "p1", conv_name: "#ops", author_name: "Neil", body: "Updated copy live", created_at: "2026-12-12T01:00:00.000Z" }];
        },
      },
    } as unknown as SyncEngineDeps;
    const res = await syncAmareSource(deps, false);
    expect(res.status).toBe("complete");
    const savedCursor = JSON.parse(fake.syncState.get("amare")!.cursor_meta_json);
    expect(savedCursor.fullSignInBy).toBe("2027-01-10T00:00:00.000Z");
  });

  it("updates change_feed summary when an edited post re-arrives with the same dedupe_key (AW-39)", async () => {
    const fake = createFakeDb();
    const { recordChangeFeed } = await import("../src/shared/intelligence.js");
    await recordChangeFeed(fake.db, [
      { ts: "2026-12-12T01:00:00.000Z", source: "amare", kind: "post", refId: "p99", container: "#ops", actor: "Neil", title: "#ops", summary: "Price is 500", dedupeKey: "amare:p99" },
    ]);
    expect(fake.changeFeed[0].summary).toBe("Price is 500");
    await recordChangeFeed(fake.db, [
      { ts: "2026-12-12T01:00:00.000Z", source: "amare", kind: "post", refId: "p99", container: "#ops", actor: "Neil", title: "#ops", summary: "Price is 450", dedupeKey: "amare:p99" },
    ]);
    expect(fake.changeFeed).toHaveLength(1);
    expect(fake.changeFeed[0].summary).toBe("Price is 450");
  });

  it("parses epoch strings and RFC 2822 dates safely and clamps future-skew watermarks (SE-02, SE-12, SE-13)", () => {
    // Bare epoch ms and seconds strings must never throw RangeError
    expect(normalizeIsoUtc("1796990296000")).toBe(new Date(1796990296000).toISOString());
    expect(normalizeIsoUtc("1796990296")).toBe(new Date(1796990296000).toISOString());
    // RFC 2822 Gmail date
    expect(normalizeIsoUtc("Wed, 10 Dec 2026 09:00:00 +0800")).toBe("2026-12-10T01:00:00.000Z");
    // Future clock skew clamped to now
    const nowMs = Date.parse("2026-12-12T04:00:00.000Z");
    expect(clampWatermarkIso("2028-01-01T00:00:00.000Z", nowMs)).toBe("2026-12-12T04:00:00.000Z");
    // Numeric max comparison across mixed formats
    expect(maxIsoTimestamp("Wed, 10 Dec 2026 09:00:00 +0800", "2026-12-11T10:00:00Z", nowMs)).toBe("2026-12-11T10:00:00.000Z");
  });

  it("handles corrupt cursor_meta_json in listAllSyncStates and updateSyncState without crashing (SE-09)", async () => {
    const fake = createFakeDb();
    fake.syncState.set("gmail", {
      status: "complete",
      last_sync_at: "2026-12-12T01:00:00.000Z",
      cursor_meta_json: "{truncated-bad-json",
      summary_json: "{also-bad",
      last_error: null,
    });
    const states = await listAllSyncStates(fake.db);
    expect(states).toHaveLength(1);
    expect(states[0].source).toBe("gmail");
    expect(states[0].corruptMeta).toBe(true);
    expect(safeJsonParse("{bad", { ok: false }).corrupt).toBe(true);
    const upd = await updateSyncState(fake.db, "gmail", { status: "complete", newestAt: "2026-12-12T02:00:00.000Z" });
    expect(upd.consecutiveFailures).toBe(0);
  });

  it("persists Gmail backlog resume token and withholds watermark advance until drained (SE-01, SE-02)", async () => {
    const fake = createFakeDb();
    // Seed a poisoned epoch-string cursor to prove SE-02 never throws RangeError
    fake.syncState.set("gmail", {
      status: "complete",
      last_sync_at: "2026-12-12T01:00:00.000Z",
      cursor_meta_json: JSON.stringify({ newestAt: "1796990296000" }),
      summary_json: "{}",
      last_error: null,
    });
    const seenPageTokens: Array<string | undefined> = [];
    let runCall = 0;
    const deps = {
      db: fake.db,
      composio: {
        async listConnectedAccounts() {
          return { accounts: [{ id: "g1", userId: "neil@amare", status: "ACTIVE", toolkit: "gmail" }] };
        },
        async executeTool(args: { toolSlug: string; arguments?: Record<string, unknown> }) {
          if (args.toolSlug === "GMAIL_GET_PROFILE") {
            return { data: { response_data: { emailAddress: "neil@amaregroup.ph", historyId: "12345" } } };
          }
          seenPageTokens.push(args.arguments?.page_token as string | undefined);
          runCall++;
          if (runCall === 1) {
            return {
              data: {
                messages: [{ messageId: "m1", threadId: "t1", sender: "a@b.com", subject: "Page 1", preview: { body: "hello" }, messageTimestamp: "2026-12-12T02:00:00Z", labelIds: ["INBOX"] }],
                nextPageToken: "tok-page-2",
              },
            };
          }
          return {
            data: {
              messages: [{ messageId: "m2", threadId: "t2", sender: "a@b.com", subject: "Page 2", preview: { body: "older" }, messageTimestamp: "2026-12-11T23:00:00Z", labelIds: ["INBOX"] }],
            },
          };
        },
      },
    } as unknown as SyncEngineDeps;

    // Run 1 capped at 1 page: must report partial, save pendingPageTokens, and NOT advance watermark to m1 yet
    const r1 = await syncGmailSource(deps, "zenith", 1, true);
    expect(r1.status).toBe("partial");
    const meta1 = JSON.parse(fake.syncState.get("gmail")!.cursor_meta_json);
    expect(meta1.pendingPageTokens["neil@amaregroup.ph"]?.token).toBe("tok-page-2");
    expect(meta1.perAccountNewest["neil@amaregroup.ph"]).toBeUndefined();

    // Run 2 resumes from tok-page-2, drains cleanly, clears pending token, and marks complete
    const r2 = await syncGmailSource(deps, "zenith", 1, true);
    expect(r2.status).toBe("complete");
    expect(seenPageTokens).toEqual([undefined, "tok-page-2"]);
    const meta2 = JSON.parse(fake.syncState.get("gmail")!.cursor_meta_json);
    expect(meta2.pendingPageTokens["neil@amaregroup.ph"]).toBeUndefined();
  });

  it("writes change_feed before advancing WordPress baseline snapshot (SE-05, SE-25)", async () => {
    const fake = createFakeDb();
    fake.snapshots.set("wordpress_pages", { payload_json: JSON.stringify([{ id: 1, slug: "lp-1", title: "Old", modified: "2026-12-10T00:00:00.000Z", status: "publish" }]), updated_at: "2026-12-10T00:00:00.000Z" });
    // Force batch failure during recordChangeFeed so snapshot must NOT overwrite baseline
    const origBatch = fake.db.batch.bind(fake.db);
    (fake.db as unknown as { batch: () => Promise<unknown> }).batch = async () => {
      throw new Error("D1 feed write boom");
    };
    const deps = {
      db: fake.db,
      wp: {
        async status() { return { baseUrl: "https://lp.tryzenith.ph", authVerified: true }; },
        async listContent() {
          return { total: 1, totalPages: 1, items: [{ id: 1, slug: "lp-1", title: "New", modified: "2026-12-11T08:00:00.000Z", status: "publish" }] };
        },
      },
    } as unknown as SyncEngineDeps;
    await expect(syncWordPressSource(deps)).rejects.toThrow("D1 feed write boom");
    // Baseline snapshot must still hold "Old" so next run retries the diff
    const saved = JSON.parse(fake.snapshots.get("wordpress_pages")!.payload_json);
    expect(saved[0].title).toBe("Old");
    (fake.db as unknown as { batch: typeof origBatch }).batch = origBatch;
  });

  it("counts checkout diffs before slicing and generates unique split dedupe hashes (SE-24, SE-26)", () => {
    const prevOffers = Array.from({ length: 20 }, (_, i) => ({ Name: `Offer ${i}`, Price: "100" }));
    const curOffers = Array.from({ length: 20 }, (_, i) => ({ Name: `Offer ${i}`, Price: "200" }));
    const diff = diffCheckoutState({ pages: [], offers: prevOffers, splitTests: [] }, { pages: [], offers: curOffers, splitTests: [] });
    expect(diff.changedOffersCount).toBe(20);
    expect(diff.changedOffers).toHaveLength(15);
    expect(diff.removedOffersCount).toBe(20);
    const h1 = shortStableHash("Very Long Split Test Name That Shares First Forty Chars A|Day 4|100|ctrl");
    const h2 = shortStableHash("Very Long Split Test Name That Shares First Forty Chars B|Day 4|100|ctrl");
    expect(h1).not.toBe(h2);
  });

  it("selects scheduled tiers cleanly and staggers checkout and daily off 00:00 UTC (SE-27, SE-34)", () => {
    // 01:00 UTC = 09:00 PHT (active window): chat + hourly, NOT checkout/daily
    const tActive = selectScheduledTiers(new Date("2026-12-12T01:00:00Z"));
    expect(tActive.activeWindow).toBe(true);
    expect(tActive.runChat).toBe(true);
    expect(tActive.runHourly).toBe(true);
    expect(tActive.runCheckout).toBe(false);
    expect(tActive.runDaily).toBe(false);

    // 00:00 UTC = 08:00 PHT (overnight): chat + hourly only (no pile-up with checkout or daily)
    const tMidnight = selectScheduledTiers(new Date("2026-12-12T00:00:00Z"));
    expect(tMidnight.runChat).toBe(true);
    expect(tMidnight.runHourly).toBe(true);
    expect(tMidnight.runCheckout).toBe(false);
    expect(tMidnight.runDaily).toBe(false);

    // 00:10 UTC: checkout only
    const tCheckout = selectScheduledTiers(new Date("2026-12-12T00:10:00Z"));
    expect(tCheckout.runCheckout).toBe(true);
    expect(tCheckout.runDaily).toBe(false);

    // 00:15 UTC: daily retention & reconcile + overnight 15m chat
    const tDaily = selectScheduledTiers(new Date("2026-12-12T00:15:00Z"));
    expect(tDaily.runDaily).toBe(true);
    expect(tDaily.runCheckout).toBe(false);
  });

  it("formats Philippine time (Asia/Manila, GMT+8) across midnight boundaries and attaches *PH siblings (R6)", () => {
    // 19:44 UTC on Dec 11 crosses midnight into 3:44 AM PHT on Dec 12
    const utcCross = "2026-12-11T19:44:00.000Z";
    expect(formatPhTime(utcCross)).toBe("Dec 12, 2026 3:44 AM PHT (GMT+8)");
    expect(formatPhDateStamp(utcCross)).toBe("2026-12-12");
    // Start of Manila day for Dec 12 PHT is Dec 11 16:00:00Z
    expect(manilaDayStartIso(Date.parse(utcCross))).toBe("2026-12-11T16:00:00.000Z");

    // Relative age
    const nowMs = Date.parse("2026-12-11T19:56:00.000Z");
    expect(formatRelativeAge(utcCross, nowMs)).toBe("12 min ago");
    expect(formatRelativeAge("2026-12-15T19:56:00.000Z", nowMs)).toBe("in 4 days");

    // Recursive attachPhTimestamps preserves raw UTC & epoch ms and adds *PH / *_ph and age siblings
    const payload = {
      lastSyncAt: utcCross,
      store: { newestTs: Date.parse(utcCross) },
      items: [{ id: "1", updated_at: utcCross, text: "hello" }],
    };
    const out = attachPhTimestamps(payload, nowMs) as Record<string, unknown>;
    expect(out.lastSyncAt).toBe(utcCross);
    expect(out.lastSyncAtPH).toBe("Dec 12, 2026 3:44 AM PHT (GMT+8)");
    expect(out.lastSyncAtAge).toBe("12 min ago");
    expect((out.store as Record<string, unknown>).newestTsPH).toBe("Dec 12, 2026 3:44 AM PHT (GMT+8)");
    const first = (out.items as Array<Record<string, unknown>>)[0];
    expect(first.updated_at).toBe(utcCross);
    expect(first.updated_at_ph).toBe("Dec 12, 2026 3:44 AM PHT (GMT+8)");
    expect(first.updated_at_age).toBe("12 min ago");
  });

  it("enforces two-layer credential isolation: shared reads, personal-only writes, no cross-user leakage", async () => {
    const fake = createFakeDb();
    const key = "test-master-vault-key-32-chars!!";
    // Seed shared workspace WordPress read account + Alice's personal WordPress account + Alice's private Amare Work session
    await putCredential(fake.db, key, "wordpress", "basic_auth", { username: "shared-bot", password: "pw1" }, {}, null, WORKSPACE_USER_ID);
    await putCredential(fake.db, key, "wordpress", "basic_auth", { username: "alice", password: "pw2" }, {}, null, "usr_alice");
    await putCredential(fake.db, key, "amare_work_web", "session_cookie", { cookieHeader: "sid=alice" }, {}, null, "usr_alice");
    await putCredential(fake.db, key, "klaviyo_amare", "api_key", { apiKey: "pk_shared" }, {}, null, WORKSPACE_USER_ID);

    // Bob (no personal WP key) can READ WordPress via __workspace__, but CANNOT WRITE until he connects his own WP login
    const bobRead = await resolveCredentialForActor<{ username: string }>(fake.db, key, "wordpress", "usr_bob", "read");
    expect(bobRead?.data.username).toBe("shared-bot");
    const bobWrite = await resolveCredentialForActor<{ username: string }>(fake.db, key, "wordpress", "usr_bob", "write");
    expect(bobWrite).toBeNull();

    // Alice gets her OWN credential for both read and write
    const aliceWrite = await resolveCredentialForActor<{ username: string }>(fake.db, key, "wordpress", "usr_alice", "write");
    expect(aliceWrite?.data.username).toBe("alice");

    // Bob can NEVER read Alice's private Amare Work session
    const bobAmare = await resolveCredentialForActor(fake.db, key, "amare_work_web", "usr_bob", "read");
    expect(bobAmare).toBeNull();

    // Klaviyo shared write is off by default, and works only when admin opts in
    expect(await resolveCredentialForActor(fake.db, key, "klaviyo_amare", "usr_bob", "write", false)).toBeNull();
    const klavOptIn = await resolveCredentialForActor<{ apiKey: string }>(fake.db, key, "klaviyo_amare", "usr_bob", "write", true);
    expect(klavOptIn?.data.apiKey).toBe("pk_shared");
  });

  it("hashes passwords with PBKDF2-SHA256 and enforces company email domain allowlist", async () => {
    const { hash, salt } = await hashPassword("MyStrongTeamPass123!");
    expect(await verifyPassword("MyStrongTeamPass123!", salt, hash)).toBe(true);
    expect(await verifyPassword("WrongPassword", salt, hash)).toBe(false);
    expect(isAllowedEmail("kinah@amaregroup.ph", "amaregroup.ph")).toBe(true);
    expect(isAllowedEmail("random@gmail.com", "amaregroup.ph")).toBe(false);
  });

  it("stamps owner_user_id on private change_feed and open_asks rows so teammates stay isolated", async () => {
    const fake = createFakeDb();
    const { recordChangeFeed, upsertOpenAsks } = await import("../src/shared/intelligence.js");
    await recordChangeFeed(fake.db, [
      { ts: "2026-12-12T01:00:00Z", ownerUserId: "usr_alice", source: "amare", kind: "post", refId: "a1", container: "DM", title: "DM", summary: "Alice private DM", dedupeKey: "amare:alice:a1" },
      { ts: "2026-12-12T01:01:00Z", source: "wordpress", kind: "page_modified", refId: "w1", container: "lp", title: "lp-1", summary: "Shared WP edit", dedupeKey: "wp:w1" },
    ]);
    expect(fake.changeFeed.find((r) => r.ref_id === "a1")?.owner_user_id).toBe("usr_alice");
    expect(fake.changeFeed.find((r) => r.ref_id === "w1")?.owner_user_id).toBe(WORKSPACE_USER_ID);

    await upsertOpenAsks(fake.db, [
      { id: "manual:alice1", ownerUserId: "usr_alice", source: "manual", askText: "Alice personal task" },
    ]);
    expect(fake.openAsks.get("manual:alice1")?.owner_user_id).toBe("usr_alice");
  });

  it("renders hosted universal installer script covering Claude Desktop, T3 Code, and legacy cleanup flags", async () => {
    const { renderInstallerScript } = await import("../src/auth/installerScript.js");
    const script = renderInstallerScript("https://mcp.tryzenith.ph/mcp", "https://auth.tryzenith.ph");
    expect(script).toContain("https://mcp.tryzenith.ph/mcp");
    expect(script).toContain("Claude Desktop");
    expect(script).toContain("T3 Code");
    expect(script).toContain("--detect-only");
    expect(script).toContain("--cleanup-legacy-folders");
    // Ensure generated ES module parses cleanly and executes --detect-only
    const { execFileSync } = await import("node:child_process");
    const { writeFileSync, unlinkSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const tmp = join(tmpdir(), `zenith-installer-syntax-${Date.now()}.mjs`);
    writeFileSync(tmp, script, "utf8");
    try {
      execFileSync(process.execPath, ["--check", tmp], { stdio: "pipe" });
      const out = execFileSync(process.execPath, [tmp, "--detect-only"], { encoding: "utf8" });
      const parsed = JSON.parse(out);
      expect(parsed.mode).toBe("detect-only");
      expect(Array.isArray(parsed.clients)).toBe(true);
    } finally {
      try { unlinkSync(tmp); } catch {}
    }
  });

  it("handles zero-copy JSON-RPC initialize, tools/list, prompts/list, prompts/get, and enforces 50-item batch cap", async () => {
    const { handleMcpRequest, resetMcpHandlerCaches } = await import("../src/mcp/handler.js");
    resetMcpHandlerCaches();
    const fake = createFakeDb();
    const env = {
      AUTH_SERVER_URL: "https://zenith-auth.zeian.cc",
      MCP_SERVER_URL: "https://zenith-mcp.zeian.cc/mcp",
      WORDPRESS_BASE_URL: "https://lp.tryzenith.ph",
      ZENITH_CMS_URL: "https://promo.tryzenith.ph/_emdash/api/mcp",
      AMARE_WORK_BASE_URL: "https://work.amaregroup.ph",
      AMARE_CHECKOUT_URL: "https://app.amaregroup.ph",
      AMARE_CHECKOUT_BRAND: "zenith",
      MONDAY_BASE_URL: "https://tryzenith.monday.com",
      PUMBLE_API_BASE_URL: "https://api-ga.pumble.com",
      DB: fake.db,
      ARTIFACTS: { list: async () => ({ objects: [], truncated: false }), get: async () => null, put: async () => null } as unknown as R2Bucket,
      VAULT_KEY: "test-master-vault-key-32-chars!!",
    };
    const actor = { userId: "usr_alice", actor: "alice@amaregroup.ph", email: "alice@amaregroup.ph", role: "member" as const };

    const initRes = await handleMcpRequest(
      new Request("https://zenith-mcp.zeian.cc/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }),
      }),
      env,
      actor,
    );
    expect(initRes.status).toBe(200);
    const initBody = (await initRes.json()) as { result: { serverInfo: { name: string }; capabilities: { prompts: unknown } } };
    expect(initBody.result.serverInfo.name).toBe("zenith-cloud-mcp");
    expect(initBody.result.capabilities.prompts).toBeTruthy();

    const listRes = await handleMcpRequest(
      new Request("https://zenith-mcp.zeian.cc/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
      }),
      env,
      actor,
    );
    const listBody = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listBody.result.tools.length).toBeGreaterThan(50);
    expect(listBody.result.tools.some((t) => t.name === "zenith_onboarding_guide")).toBe(true);

    const promptsRes = await handleMcpRequest(
      new Request("https://zenith-mcp.zeian.cc/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "prompts/get", params: { name: "setup_my_zenith_workspace" } }),
      }),
      env,
      actor,
    );
    const promptsBody = (await promptsRes.json()) as { result: { messages: Array<{ content: { text: string } }> } };
    expect(promptsBody.result.messages[0].content.text).toContain("zenith_onboarding_guide");

    const oversized = Array.from({ length: 51 }, (_, i) => ({ jsonrpc: "2.0", id: i + 1, method: "ping" }));
    const capRes = await handleMcpRequest(
      new Request("https://zenith-mcp.zeian.cc/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(oversized),
      }),
      env,
      actor,
    );
    expect(capRes.status).toBe(400);
  });

  it("preserves copy-on-write identity on objects without timestamps and enforces per-user L1 vault cache invalidation", async () => {
    const { attachPhTimestamps } = await import("../src/shared/timePh.js");
    const plain = { ok: true, count: 42, nested: { label: "zenith" } };
    expect(attachPhTimestamps(plain)).toBe(plain);

    const fake = createFakeDb();
    const key = "test-master-vault-key-32-chars!!";
    await putCredential(fake.db, key, "wordpress", "basic_auth", { username: "v1", password: "p1" }, {}, null, "usr_alice");
    const first = await resolveCredentialForActor<{ username: string }>(fake.db, key, "wordpress", "usr_alice", "read");
    expect(first?.data.username).toBe("v1");
    // Updating credential immediately invalidates L1 cache for that user+service
    await putCredential(fake.db, key, "wordpress", "basic_auth", { username: "v2", password: "p2" }, {}, null, "usr_alice");
    const second = await resolveCredentialForActor<{ username: string }>(fake.db, key, "wordpress", "usr_alice", "read");
    expect(second?.data.username).toBe("v2");
  });

  it("enforces read-only OAuth scopes on write tools and blocks cross-user private R2 artifact reads", async () => {
    const { handleMcpRequest, resetMcpHandlerCaches } = await import("../src/mcp/handler.js");
    resetMcpHandlerCaches();
    const fake = createFakeDb();
    const env = {
      AUTH_SERVER_URL: "https://zenith-auth.zeian.cc",
      MCP_SERVER_URL: "https://zenith-mcp.zeian.cc/mcp",
      WORDPRESS_BASE_URL: "https://lp.tryzenith.ph",
      ZENITH_CMS_URL: "https://promo.tryzenith.ph/_emdash/api/mcp",
      AMARE_WORK_BASE_URL: "https://work.amaregroup.ph",
      AMARE_CHECKOUT_URL: "https://app.amaregroup.ph",
      AMARE_CHECKOUT_BRAND: "zenith",
      MONDAY_BASE_URL: "https://tryzenith.monday.com",
      PUMBLE_API_BASE_URL: "https://api-ga.pumble.com",
      DB: fake.db,
      ARTIFACTS: {
        list: async () => ({ objects: [], truncated: false }),
        get: async (k: string) => ({ size: 12, text: async () => `secret:${k}` }),
        put: async () => null,
      } as unknown as R2Bucket,
      VAULT_KEY: "test-master-vault-key-32-chars!!",
    };
    const readOnlyActor = {
      userId: "usr_bob",
      actor: "bob@amaregroup.ph",
      email: "bob@amaregroup.ph",
      role: "member" as const,
      scopes: ["mcp:read"],
    };
    // Write tool must be blocked for read-only OAuth grant
    const writeRes = await handleMcpRequest(
      new Request("https://zenith-mcp.zeian.cc/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "zenith_sync_run", arguments: {} } }),
      }),
      env,
      readOnlyActor,
    );
    const writeBody = (await writeRes.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(writeBody.result.isError).toBe(true);
    expect(writeBody.result.content[0].text).toContain("read-only");

    // Cross-user private artifact read must be blocked
    const artRes = await handleMcpRequest(
      new Request("https://zenith-mcp.zeian.cc/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "gateway_artifact_get", arguments: { key: "users/usr_alice/digests/private.json" } },
        }),
      }),
      env,
      readOnlyActor,
    );
    const artBody = (await artRes.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    expect(artBody.result.isError).toBe(true);
    expect(artBody.result.content[0].text).toContain("Forbidden");
  });

  it("renders syntactically valid Pumble and Monday bookmarklet scripts with distinct codes and zero em dashes", async () => {
    const { renderConnectionsPage } = await import("../src/auth/html.js");
    const res = renderConnectionsPage({
      brand: "Zenith",
      issuer: "https://zenith-auth.zeian.cc",
      mcpUrl: "https://zenith-mcp.zeian.cc/mcp",
      wpUrl: "https://lp.tryzenith.ph",
      cmsUrl: "https://promo.tryzenith.ph",
      awUrl: "https://work.amaregroup.ph",
      checkoutUrl: "https://app.amaregroup.ph",
      user: { id: "usr_test", email: "neil.d@amaregroup.ph", name: "Neil", role: "admin", status: "active", sessionVersion: 1, createdAt: "2026-12-12T00:00:00Z", lastLoginAt: null },
      activeTab: "personal",
      editingScope: "personal",
      vault: [],
      tokens: [],
      googleOAuthReady: false,
      pumbleImportCode: "pum_code_123",
      mondayImportCode: "mon_code_456",
    });
    const html = await res.text();
    expect(html).not.toMatch(/[\u2014\u2013]/);
    expect(html).not.toContain("__workspace__");
    const hrefs = [...html.matchAll(/href="(javascript:[^"]+)"/g)].map((m) => decodeURIComponent(m[1].slice("javascript:".length)));
    expect(hrefs.length).toBe(2);
    for (const js of hrefs) {
      expect(() => new Function(js)).not.toThrow();
    }
    expect(hrefs.some((s) => s.includes("pum_code_123"))).toBe(true);
    expect(hrefs.some((s) => s.includes("mon_code_456"))).toBe(true);
  });
  it("renders the public benchmarks page with a live 9-source strip that hides per-teammate rows and error text", async () => {
    const { renderBenchmarksPage } = await import("../src/auth/html.js");
    const nowMs = Date.parse("2026-12-12T09:19:00Z");
    const res = renderBenchmarksPage({
      brand: "Zenith",
      issuer: "https://zenith-auth.zeian.cc",
      mcpUrl: "https://zenith-mcp.zeian.cc/mcp",
      user: null,
      nowMs,
      syncStates: [
        { source: "pumble", status: "complete", lastSyncAt: "2026-12-12T09:15:18Z", newestAt: null, fetchedCount: 1280, expectedCount: 1280 },
        { source: "checkout", status: "partial", lastSyncAt: "2026-12-12T08:10:51Z", newestAt: null, fetchedCount: 400, expectedCount: 426 },
        { source: "gmail", status: "complete", lastSyncAt: "2026-12-11T21:49:30Z", newestAt: null, fetchedCount: 55, expectedCount: null },
        { source: "gmail:usr_secret_neil", status: "complete", lastSyncAt: "2026-12-12T09:00:00Z", newestAt: null, fetchedCount: 627, expectedCount: null },
      ],
    });
    const html = await res.text();
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(html).not.toMatch(/[\u2014\u2013]/);
    expect(html).not.toContain("usr_secret_neil");
    const json = html.match(/<script id="zenith-portal-data" type="application\/json">([\s\S]*?)<\/script>/)?.[1] || "";
    const data = JSON.parse(json);
    expect(data.page).toBe("benchmarks");
    expect(data.user).toBeNull();
    expect(data.sources.map((s: { source: string }) => s.source)).toEqual(["pumble", "monday", "cms", "wordpress", "checkout", "klaviyo", "amare", "gmail", "drive"]);
    const by = Object.fromEntries(data.sources.map((s: { source: string }) => [s.source, s]));
    expect(by.pumble).toMatchObject({ status: "complete", fetched: 1280, expected: 1280 });
    expect(by.checkout.status).toBe("partial");
    expect(by.monday).toMatchObject({ status: "missing", lastSync: null });
    expect(by.gmail).toMatchObject({ status: "complete", fetched: null, expected: null, perTeammate: true });
    expect(by.gmail.lastSync.ph).toContain("5:00 PM");
    expect(data.renderedPh).toContain("5:19 PM");
  });

  it("categorizes monitor items cleanly and rejects negative replies in ask auto-clear", async () => {
    const { categorizeItem } = await import("../src/auth/monitorData.js");
    const { classifyAskSeverity, detectResolutionText } = await import("../src/shared/intelligence.js");
    expect(categorizeItem("12.12 payday sale switch on lp-1", "cms", "zenith_cms")).toBe("campaigns");
    expect(categorizeItem("Fix checkout split test pricing arm", "checkout", "split_tests")).toBe("checkout");
    expect(categorizeItem("Deploy Cloudflare D1 migration PR #42", "pumble", "#engr-amr-lp")).toBe("engineering");
    expect(categorizeItem("Update lp-1-8 hero section copy", "wordpress", "lp.tryzenith.ph")).toBe("landing_pages");
    expect(detectResolutionText("Done and pushed live!")).toBe(true);
    expect(detectResolutionText("No idea, still checking on that")).toBe(false);
    expect(detectResolutionText("Not yet, waiting on Mark")).toBe(false);
    expect(classifyAskSeverity("✅ Checkout -> Shopify E2E · Zenith 27/27 scenarios passed · staging", "Amare Staging Check", "engr-notifs-stg")).toBeNull();
    expect(classifyAskSeverity("yeah just need to retire our old infra then we can start", "Neil Daquioag", "Reinart")).toBeNull();
    expect(classifyAskSeverity("**lp scope and pause:** noted, only /lp-1/. I'll give Kinah a heads-up", "Neil Daquioag", "engr-amr-lp")).toBeNull();
    expect(classifyAskSeverity("One more PR #51. CI green. Ok to merge #51 with the others?", "Neil Daquioag", "engr-amr-lp")).toBe("high");
    expect(classifyAskSeverity("❌ Checkout -> Shopify E2E failed 3/27 scenarios on prod", "Amare Staging Check", "engr-notifs-stg")).toBe("critical");
    // Audit behavioral regression cases: English, Taglish, short alerts, and clause-level negation
    expect(classifyAskSeverity("Checkout down", "Ana", "Marketing")).toBe("critical");
    expect(classifyAskSeverity("Approved?", "Ana", "Marketing")).toBe("high");
    expect(classifyAskSeverity("Paki-check po ang presyo bago mag-live", "Ana", "Marketing")).toBe("high");
    expect(classifyAskSeverity("Pwede pa-check po ng presyo?", "Ana", "Marketing")).toBe("high");
    expect(classifyAskSeverity("No outage today. The page is fine.", "Ana", "Marketing")).toBeNull();
    expect(classifyAskSeverity("The price is down to 500 pesos.", "Ana", "Marketing")).toBeNull();
    expect(classifyAskSeverity("Price is 500 pesos.", "Ana", "Marketing")).toBeNull();
    expect(classifyAskSeverity("The page is fine, but checkout is down", "Ana", "Marketing")).toBe("critical");
    expect(detectResolutionText("Price is not approved.")).toBe(false);
    expect(detectResolutionText("Hindi approved ang price.")).toBe(false);
    expect(detectResolutionText("Hindi pa po tapos.")).toBe(false);
    expect(detectResolutionText("Thanks!")).toBe(false);
    expect(detectResolutionText("Approved?")).toBe(false);
    expect(detectResolutionText("Lunch is here.")).toBe(false);
  });

  it("keeps approval asks open when Ben sends questions, denials, or generic thanks", async () => {
    const fake = createFakeDb();
    fake.openAsks.set("amare:ask_price", {
      id: "amare:ask_price",
      source: "amare",
      source_ref: "Marketing",
      ask_text: "Can you approve the new price today?",
      owner: "Ana",
      status: "open",
      created_at: "2026-12-12T08:00:00.000Z",
      updated_at: "2026-12-12T08:00:00.000Z",
      evidence_url: null,
    });
    const cleared = await autoDetectClearedAsks(fake.db, [
      { id: "m1", source: "amare", ref: "Marketing", author: "Ben", text: "Lunch is here.", ts: "2026-12-12T08:05:00.000Z" },
      { id: "m2", source: "amare", ref: "Marketing", author: "Ben", text: "Hindi pa po tapos.", ts: "2026-12-12T08:06:00.000Z" },
      { id: "m3", source: "amare", ref: "Marketing", author: "Ben", text: "Price is not approved.", ts: "2026-12-12T08:07:00.000Z" },
      { id: "m4", source: "amare", ref: "Marketing", author: "Ben", text: "Hindi approved ang price.", ts: "2026-12-12T08:08:00.000Z" },
      { id: "m5", source: "amare", ref: "Marketing", author: "Ben", text: "Thanks!", ts: "2026-12-12T08:09:00.000Z" },
      { id: "m6", source: "amare", ref: "Marketing", author: "Ben", text: "Approved?", ts: "2026-12-12T08:10:00.000Z" },
    ]);
    expect(cleared).toBe(0);
    expect(fake.openAsks.get("amare:ask_price")?.status).toBe("open");
  });

  it("flags partial checkout link mismatches, expired campaign markers, and missing real tracking scripts", async () => {
    const { inspectHtmlSignals } = await import("../src/watchdog/probe.js");
    const html = `<!doctype html><html><head><meta name="zs-campaign-state" content="expired"></head><body>
      <a href="https://ck.tryzenith.ph/checkout-cream1-300off">Buy 1</a>
      <a href="https://ck.tryzenith.ph/checkout-unknown-broken">Buy 2</a>
    </body></html>`;
    const sig = inspectHtmlSignals(html, "cms", "https://promo.tryzenith.ph/lp-1/", new Set(["ck.tryzenith.ph"]));
    expect(sig.checkoutLinks.length).toBe(2);
    expect(sig.expiredStateMarker).toBe(true);
    expect(sig.tracking.gtm || sig.tracking.metaPixel || sig.tracking.plausible || sig.tracking.zenithTrack).toBe(false);
  });
});

