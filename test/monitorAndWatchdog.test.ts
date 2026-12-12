import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("cloudflare:workers", () => ({ WorkerEntrypoint: class {} }));
vi.mock("@cloudflare/workers-oauth-provider", () => ({
  OAuthAuthorizationServer: class { getOAuthApi() { return {}; } },
}));
import { liveSources } from "../src/auth/html.js";
import AuthServer from "../src/auth/index.js";
import { buildMonitorSnapshot, classifyMondayStatus } from "../src/auth/monitorData.js";
import { verifyAndLinkPersonalMonday, verifyAndLinkPersonalPumble } from "../src/shared/identityLinks.js";
import { upsertOpenAsks } from "../src/shared/intelligence.js";
import { skippedSharedSyncs } from "../src/shared/syncScope.js";
import { putCredential } from "../src/shared/vault.js";
import { PumbleConnector } from "../src/connectors/pumble.js";
import { runSyncSources, syncPumbleSource, type SyncEngineDeps } from "../src/shared/syncEngine.js";
import { CheckoutConnector } from "../src/connectors/checkout.js";
import { buildSafeSharedRecap, buildTopicGroups, isWithinQuietHoursPh, parseNaturalMonitorQuery } from "../src/shared/monitorWorkflows.js";
import { recordAdoptionMilestone, runInPortalNotificationTick } from "../src/shared/portalInbox.js";
import { extractCheckoutLinks } from "../src/watchdog/probe.js";
import { buildSiteHealthSummary, evaluateMigrationPair, syncInventoryFromSyncDb, type WatchdogEnv } from "../src/watchdog/index.js";
import { WORKSPACE_USER_ID } from "../src/shared/users.js";

function makeSqliteD1(dir: string): { sqlite: DatabaseSync; db: D1Database } {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(`${dir}/${file}`, "utf8"));
  }
  const makeStmt = (sql: string) => {
    const rewritten = sql.replace(/\?(\d+)/g, (_, idx) => `?${idx}`);
    const statement = sqlite.prepare(rewritten.replace(/\?\d+/g, "?"));
    const paramOrder = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]) - 1);
    let rawArgs: SQLInputValue[] = [];
    const ordered = () => (paramOrder.length > 0 ? paramOrder.map((i) => rawArgs[i] ?? null) : rawArgs);
    return {
      bind(...values: SQLInputValue[]) { rawArgs = values; return this; },
      async all() { return { results: statement.all(...ordered()) }; },
      async first() { return statement.get(...ordered()) ?? null; },
      async run() {
        if (statement.columns().length) return this.all();
        return { meta: statement.run(...ordered()) };
      },
    };
  };
  const db = {
    prepare(sql: string) { return makeStmt(sql); },
    async batch(stmts: Array<{ run(): Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
  return { sqlite, db: db as unknown as D1Database };
}

describe("Watchdog parity, HTML decoding, retirement, and incident totals", () => {
  const openDbs: DatabaseSync[] = [];
  afterEach(() => {
    while (openDbs.length) openDbs.pop()?.close();
  });

  it("keeps earlier Manila day counts scoped and the window boundary inclusive", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const nowMs = Date.parse("2026-12-12T13:00:00+08:00");
    const insert = sqlite.prepare("INSERT INTO change_feed(ts,owner_user_id,source,kind,ref_id,dedupe_key) VALUES (?,?,?,'update','id',?)");
    insert.run("2026-12-10T15:59:59.999Z", WORKSPACE_USER_ID, "cms", "a");
    insert.run("2026-12-10T16:00:00.000Z", WORKSPACE_USER_ID, "cms", "b");
    insert.run("2026-12-10T16:00:00.000Z", "other", "gmail", "c");
    insert.run("2026-12-11T05:00:00.000Z", WORKSPACE_USER_ID, "cms", "d");
    insert.run("2026-12-10T16:00:00.000Z", "me", "gmail", "e");
    const shared = await buildMonitorSnapshot(db, "me", { nowMs });
    expect(shared.activityByDay.slice(-3).map(day => day.count)).toEqual([1, 2, 0]);
    expect(shared.events).toHaveLength(1);
    const personal = await buildMonitorSnapshot(db, "me", { nowMs, scope: "personal" });
    expect(personal.activityByDay.slice(-3).map(day => day.count)).toEqual([1, 3, 0]);
    const week = await buildMonitorSnapshot(db, "me", { nowMs, hours: 168 });
    expect(week.activityByDay).toEqual(shared.activityByDay);
    expect(week.events).toHaveLength(3);
  });

  it("decodes HTML entities in checkout URLs before normalizing", () => {
    const html = `
      <a href="https://ck.tryzenith.ph/offer-a?qty=1&amp;tier=starter&amp;utm_source=fb&amp;utm_id=12345">Buy 1</a>
      <a href="https://ck.tryzenith.ph/offer-a?qty=2&#38;tier=bundle">Buy 2</a>
      <a href="https://ck.tryzenith.ph/offer-a?qty=1&tier=starter">Dup 1</a>
    `;
    const links = extractCheckoutLinks(html, "https://promo.tryzenith.ph/lp-1/", new Set(["ck.tryzenith.ph"]));
    expect(links).toHaveLength(2);
    expect(links).toContain("https://ck.tryzenith.ph/offer-a?qty=1&tier=starter");
    expect(links).toContain("https://ck.tryzenith.ph/offer-a?qty=2&tier=bundle");
  });

  it("rejects false migration readiness for redirects, stale intervals, unknown cache, and checkout mismatches", () => {
    const now = Date.parse("2026-12-12T12:00:00.000Z");
    const fresh = now - 60_000;

    // Redirected WordPress source
    const wpRedir = evaluateMigrationPair({
      wpUrl: "https://lp.tryzenith.ph/lp-1/",
      cmsUrl: "https://promo.tryzenith.ph/lp-1/",
      currentStage: "mapped",
      nowMs: now,
      wpIntervalS: 300,
      cmsIntervalS: 300,
      wp: { verdict: "pass", ttfb_ms: 400, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 1, finalUrl: "https://lp.tryzenith.ph/other/", checkoutLinks: ["https://ck.tryzenith.ph/a"] },
      cms: { verdict: "pass", ttfb_ms: 80, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 1, finalUrl: "https://promo.tryzenith.ph/lp-1/", checkoutLinks: ["https://ck.tryzenith.ph/a"] },
    });
    expect(wpRedir.stage).toBe("parity_failed");
    expect(wpRedir.speedComparable).toBe(false);

    // Equal checkout counts with different destinations
    const diffDest = evaluateMigrationPair({
      wpUrl: "https://lp.tryzenith.ph/lp-1-8/",
      cmsUrl: "https://promo.tryzenith.ph/lp-1-8/",
      currentStage: "mapped",
      nowMs: now,
      wp: { verdict: "pass", ttfb_ms: 400, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 1, finalUrl: "https://lp.tryzenith.ph/lp-1-8/", checkoutLinks: ["https://ck.tryzenith.ph/old"] },
      cms: { verdict: "pass", ttfb_ms: 80, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 1, finalUrl: "https://promo.tryzenith.ph/lp-1-8/", checkoutLinks: ["https://ck.tryzenith.ph/new"] },
    });
    expect(diffDest.checkoutState).toBe("mismatch");
    expect(diffDest.stage).toBe("parity_failed");

    // lp-1: 1 WP link vs 4 CMS query-param links on same base path
    const lp1 = evaluateMigrationPair({
      wpUrl: "https://lp.tryzenith.ph/lp-1/",
      cmsUrl: "https://promo.tryzenith.ph/lp-1/",
      currentStage: "mapped",
      nowMs: now,
      wp: { verdict: "pass", ttfb_ms: 400, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 1, finalUrl: "https://lp.tryzenith.ph/lp-1/", checkoutLinks: ["https://ck.tryzenith.ph/cream"] },
      cms: { verdict: "pass", ttfb_ms: 80, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 4, finalUrl: "https://promo.tryzenith.ph/lp-1/", checkoutLinks: ["https://ck.tryzenith.ph/cream", "https://ck.tryzenith.ph/cream?qty=2", "https://ck.tryzenith.ph/cream?qty=3", "https://ck.tryzenith.ph/cream?qty=4"] },
    });
    expect(lp1.checkoutState).toBe("mismatch");
    expect(lp1.stage).toBe("parity_failed");

    // 3-hour-old check on 300s target is stale and never speedComparable
    const stale3h = evaluateMigrationPair({
      wpUrl: "https://lp.tryzenith.ph/lp-2/",
      cmsUrl: "https://promo.tryzenith.ph/lp-2/",
      currentStage: "mapped",
      nowMs: now,
      wpIntervalS: 300,
      cmsIntervalS: 300,
      wp: { verdict: "pass", ttfb_ms: 400, checked_ms: now - 3 * 3600_000, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 1, finalUrl: "https://lp.tryzenith.ph/lp-2/", checkoutLinks: ["https://ck.tryzenith.ph/a"] },
      cms: { verdict: "pass", ttfb_ms: 80, checked_ms: now - 3 * 3600_000, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 1, finalUrl: "https://promo.tryzenith.ph/lp-2/", checkoutLinks: ["https://ck.tryzenith.ph/a"] },
    });
    expect(stale3h.checkoutState).toBe("unverified");
    expect(stale3h.speedComparable).toBe(false);
    expect(stale3h.stage).toBe("mapped");

    // Unknown cache on both sides is never speedComparable
    const unknownCache = evaluateMigrationPair({
      wpUrl: "https://lp.tryzenith.ph/lp-3/",
      cmsUrl: "https://promo.tryzenith.ph/lp-3/",
      currentStage: "mapped",
      nowMs: now,
      wp: { verdict: "pass", ttfb_ms: 400, checked_ms: fresh, cache_status: "", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 1, finalUrl: "https://lp.tryzenith.ph/lp-3/", checkoutLinks: ["https://ck.tryzenith.ph/a"] },
      cms: { verdict: "pass", ttfb_ms: 80, checked_ms: fresh, cache_status: "", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 1, finalUrl: "https://promo.tryzenith.ph/lp-3/", checkoutLinks: ["https://ck.tryzenith.ph/a"] },
    });
    expect(unknownCache.speedComparable).toBe(false);
    // URL + tag match alone stays a review candidate (mapped), not auto-ready
    expect(unknownCache.stage).toBe("mapped");

    // Zero checkout links on both sides -> not_applicable, never ready
    const qrPair = evaluateMigrationPair({
      wpUrl: "https://lp.tryzenith.ph/qr-1/",
      cmsUrl: "https://promo.tryzenith.ph/qr-1/",
      currentStage: "mapped",
      nowMs: now,
      wp: { verdict: "pass", ttfb_ms: 300, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 0, finalUrl: "https://lp.tryzenith.ph/qr-1/", checkoutLinks: [] },
      cms: { verdict: "pass", ttfb_ms: 100, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 0, finalUrl: "https://promo.tryzenith.ph/qr-1/", checkoutLinks: [] },
    });
    expect(qrPair.checkoutState).toBe("not_applicable");
    expect(qrPair.stage).toBe("mapped");
  });

  it("counts all 61 open incidents, keeps failed CMS-only pairs out of pairedCount, and gates retirement on authoritative completeness", async () => {
    const sync = makeSqliteD1("migrations");
    const health = makeSqliteD1("migrations-watchdog");
    openDbs.push(sync.sqlite, health.sqlite);
    const env = { SYNC_DB: sync.db, HEALTH_DB: health.db } as unknown as WatchdogEnv;

    // Seed authoritative complete CMS + WP inventories
    const cmsList = [
      { id: "1", slug: "lp-1", title: "LP 1" },
      { id: "2", slug: "lp-2", title: "LP 2" },
      { id: "3", slug: "cms-only-fail", title: "CMS Only" },
    ];
    const wpList = [
      { id: 10, slug: "home", title: "Home", status: "publish", link: "https://lp.tryzenith.ph/" },
      { id: 11, slug: "lp-1", title: "LP 1", status: "publish", link: "https://lp.tryzenith.ph/lp-1/" },
      { id: 12, slug: "lp-2", title: "LP 2", status: "publish", link: "https://lp.tryzenith.ph/lp-2/" },
    ];
    sync.sqlite.prepare("INSERT INTO source_snapshots (kind, payload_json, updated_at) VALUES ('cms_summary', ?, ?)").run(
      JSON.stringify({ complete: true, publishedLandingPages: 3, publishedPagesList: cmsList, activeCampaigns: [] }),
      new Date().toISOString(),
    );
    sync.sqlite.prepare("INSERT INTO source_snapshots (kind, payload_json, updated_at) VALUES ('wordpress_pages', ?, ?)").run(
      JSON.stringify(wpList),
      new Date().toISOString(),
    );
    sync.sqlite.prepare("INSERT INTO sync_state (source, status, cursor_meta_json) VALUES ('cms', 'complete', ?), ('wordpress', 'complete', ?)").run(
      JSON.stringify({ expectedCount: 3, fetchedCount: 3 }),
      JSON.stringify({ expectedCount: 3, fetchedCount: 3 }),
    );

    const first = await syncInventoryFromSyncDb(env);
    expect(first.retiredTargets).toBe(0);
    const wpHome = health.sqlite.prepare("SELECT url FROM targets WHERE target_id = 'wp:home'").get() as { url: string };
    expect(wpHome.url).toBe("https://lp.tryzenith.ph/");

    // Upgraded interval must clamp an old far-future next_due_ms
    const farFuture = Date.now() + 7000 * 1000;
    health.sqlite.prepare("UPDATE targets SET next_due_ms = ? WHERE target_id = 'wp:lp-1'").run(farFuture);
    await syncInventoryFromSyncDb(env);
    const clamped = health.sqlite.prepare("SELECT next_due_ms, interval_s FROM targets WHERE target_id = 'wp:lp-1'").get() as { next_due_ms: number; interval_s: number };
    expect(clamped.next_due_ms).toBeLessThan(farFuture);
    expect(clamped.next_due_ms).toBeLessThanOrEqual(Date.now() + clamped.interval_s * 1000 + 5000);

    // Partial snapshot must NOT retire targets or drop WP mappings
    sync.sqlite.prepare("UPDATE source_snapshots SET payload_json = ? WHERE kind = 'cms_summary'").run(
      JSON.stringify({ complete: false, publishedLandingPages: 3, publishedPagesList: [cmsList[0]], activeCampaigns: [] }),
    );
    sync.sqlite.prepare("UPDATE sync_state SET status = 'partial', cursor_meta_json = ? WHERE source = 'wordpress'").run(
      JSON.stringify({ expectedCount: 3, fetchedCount: 1 }),
    );
    sync.sqlite.prepare("UPDATE source_snapshots SET payload_json = ? WHERE kind = 'wordpress_pages'").run(
      JSON.stringify([wpList[0]]),
    );
    const partialRun = await syncInventoryFromSyncDb(env);
    expect(partialRun.retiredTargets).toBe(0);

    // Authoritative complete removal DOES retire removed target and pair
    sync.sqlite.prepare("UPDATE source_snapshots SET payload_json = ? WHERE kind = 'cms_summary'").run(
      JSON.stringify({ complete: true, publishedLandingPages: 2, publishedPagesList: [cmsList[0], cmsList[2]], activeCampaigns: [] }),
    );
    sync.sqlite.prepare("UPDATE sync_state SET status = 'complete', cursor_meta_json = ? WHERE source = 'cms'").run(
      JSON.stringify({ expectedCount: 2, fetchedCount: 2 }),
    );
    sync.sqlite.prepare("UPDATE source_snapshots SET payload_json = ? WHERE kind = 'wordpress_pages'").run(
      JSON.stringify([wpList[0], wpList[1]]),
    );
    sync.sqlite.prepare("UPDATE sync_state SET status = 'complete', cursor_meta_json = ? WHERE source = 'wordpress'").run(
      JSON.stringify({ expectedCount: 2, fetchedCount: 2 }),
    );
    const retireRun = await syncInventoryFromSyncDb(env);
    expect(retireRun.retiredTargets).toBe(2);

    // Insert 61 open incidents (5 critical + 56 warning) and fail cms-only target
    const now = Date.now();
    health.sqlite.prepare("INSERT INTO target_health (target_id, checked_ms, verdict, http_status, ttfb_ms, cache_status, checkout_links_count, broken_checkout_count, tracking_ok, summary_json) VALUES ('cms:cms-only-fail', ?, 'fail', 500, 120, 'MISS', 0, 0, 0, '{}')").run(now);
    const insInc = health.sqlite.prepare("INSERT INTO incidents (incident_id, brand_id, target_id, url, check_code, severity, status, title, detail, fingerprint, opened_ms, last_seen_ms) VALUES (?, 'zenith', 'cms:lp-1', 'https://promo.tryzenith.ph/lp-1/', 'http_error', ?, 'open', 'Err', 'Detail', ?, ?, ?)");
    for (let i = 0; i < 61; i++) {
      insInc.run(`inc_${i}`, i < 5 ? "critical" : "warning", `fp_${i}`, now - i * 1000, now - i * 1000);
    }
    const summary = await buildSiteHealthSummary(env);
    expect(summary.counts.openIncidents).toBe(61);
    expect(summary.counts.criticalIncidents).toBe(5);
    expect(summary.counts.incidentsShown).toBe(50);
    // Failed CMS-only pair must NOT inflate pairedCount
    expect(summary.migrations.pairedCount).toBe(1);
    expect(summary.migrations.cmsOnlyCount).toBe(2);
  });
});

describe("Monitor shared-scope privacy, verified identity isolation, Monday statuses, and benchmarks freshness", () => {
  const openDbs: DatabaseSync[] = [];
  afterEach(() => {
    while (openDbs.length) openDbs.pop()?.close();
  });

  it("keeps shared payload free of personal saved views, private counts, and personal sync errors", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = new Date("2026-12-12T12:00:00.000Z");
    const nowIso = now.toISOString();

    sqlite.prepare("INSERT INTO users (id, email, name, password_hash, password_salt, role, created_at) VALUES (?, ?, ?, 'h', 's', ?, ?)").run("usr_alex", "alex.r@example.test", "Alex Rivera", "member", nowIso);
    sqlite.prepare("INSERT INTO users (id, email, name, password_hash, password_salt, role, created_at) VALUES (?, ?, ?, 'h', 's', ?, ?)").run("usr_sam", "sam.k@example.test", "Sam Kim", "member", nowIso);
    sqlite.prepare("INSERT INTO sync_state (source, status, last_sync_at, last_error) VALUES ('pumble', 'complete', ?, NULL), ('gmail:usr_alex', 'error', ?, 'Secret Gmail OAuth error for Alex')").run(nowIso, nowIso);
    sqlite.prepare("INSERT INTO open_asks (id, owner_user_id, source, source_ref, ask_text, owner, status, created_at, updated_at) VALUES ('ask_priv', 'usr_alex', 'amare', 'DM', 'Urgent: approve personal wire?', 'Alex Rivera', 'open', ?, ?)").run(nowIso, nowIso);
    sqlite.prepare("INSERT INTO monitor_saved_views (id, user_id, label, query_json, created_at) VALUES ('sv_1', 'usr_alex', 'Secret salary query', '{\"q\":\"payroll\"}', ?)").run(nowIso);

    const shared = await buildMonitorSnapshot(db, "usr_alex", { scope: "shared", nowMs: now.getTime() });
    expect(shared.openAsks).toEqual([]);
    expect(shared.savedViews).toEqual([]);
    expect(shared.counts.privateHiddenCount).toBe(0);
    expect(shared.sources).toHaveLength(shared.counts.totalSources);
    expect(shared.sources.every((s) => !s.perTeammate)).toBe(true);
    expect(JSON.stringify(shared)).not.toContain("Secret Gmail OAuth error");
    expect(JSON.stringify(shared)).not.toContain("Secret salary query");

    const samShared = await buildMonitorSnapshot(db, "usr_sam", { scope: "shared", nowMs: now.getTime() });
    expect(JSON.stringify(samShared)).not.toContain("Secret Gmail OAuth error");

    const alexPersonal = await buildMonitorSnapshot(db, "usr_alex", { scope: "personal", nowMs: now.getTime() });
    expect(alexPersonal.openAsks).toHaveLength(1);
    expect(alexPersonal.savedViews).toHaveLength(1);
    expect(alexPersonal.sources.find((s) => s.source === "gmail")?.lastError).toBe("Secret Gmail OAuth error for Alex");
  });

  it("isolates My work by verified Monday ID, rejects duplicate full-name ambiguity and cross-workspace links, and separates Monday statuses", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = Date.parse("2026-12-12T12:00:00.000Z");
    const nowIso = new Date(now).toISOString();

    // Two different users with the exact same full name "Alex Rivera"
    sqlite.prepare("INSERT INTO users (id, email, name, password_hash, password_salt, role, created_at) VALUES (?, ?, ?, 'h', 's', 'member', ?)").run("usr_a1", "alex1@example.test", "Alex Rivera", nowIso);
    sqlite.prepare("INSERT INTO users (id, email, name, password_hash, password_salt, role, created_at) VALUES (?, ?, ?, 'h', 's', 'member', ?)").run("usr_a2", "alex2@example.test", "Alex Rivera", nowIso);
    sqlite.prepare("INSERT INTO user_identity_links (user_id, service, workspace_ref, external_id, external_email, display_name, verified_by, status, updated_at) VALUES ('usr_a1', 'monday', 'ws_1', '111', 'alex1@example.test', 'Alex Rivera', 'provider_api', 'confirmed', ?)").run(nowIso);
    sqlite.prepare("INSERT INTO user_identity_links (user_id, service, workspace_ref, external_id, external_email, display_name, verified_by, status, updated_at) VALUES ('usr_a2', 'monday', 'ws_1', '222', 'alex2@example.test', 'Alex Rivera', 'provider_api', 'confirmed', ?)").run(nowIso);

    const boardCols = JSON.stringify([
      { id: "status", title: "Status", type: "status" },
      { id: "owner", title: "Owner", type: "people" },
      { id: "reviewer", title: "Reviewer", type: "people" },
      { id: "due", title: "Due Date", type: "date" },
    ]);
    sqlite.prepare("INSERT INTO monday_boards (id, name, state, kind, workspace_id, columns_json, captured_at) VALUES ('b1', 'Board 1', 'active', 'public', 'ws_1', ?, ?)").run(boardCols, nowIso);
    sqlite.prepare("INSERT INTO monday_boards (id, name, state, kind, workspace_id, columns_json, captured_at) VALUES ('b2', 'Other WS', 'active', 'public', 'ws_other', ?, ?)").run(boardCols, nowIso);

    const insItem = sqlite.prepare("INSERT INTO monday_items (id, board_id, name, group_title, updated_at, columns_json, captured_at) VALUES (?, ?, ?, 'Sprint', ?, ?, ?)");
    // Assigned explicitly to 111
    insItem.run("t_111", "b1", "Alex 111 task", nowIso, JSON.stringify({ status: "In Progress", owner: "Alex Rivera", due: "2026-12-10", __peopleByCol: { owner: ["111"] }, __assigneeIds: ["111"] }), nowIso);
    // Reviewer-only for 111 (owner is 222)
    insItem.run("t_rev", "b1", "Alex 222 task reviewed by 111", nowIso, JSON.stringify({ status: "In Progress", owner: "Alex Rivera", reviewer: "Alex Rivera", due: "2026-12-10", __peopleByCol: { owner: ["222"], reviewer: ["111"] }, __assigneeIds: ["222", "111"] }), nowIso);
    // Legacy row without __peopleByCol / __assigneeIds on duplicate full name -> must NOT leak to either ambiguous user
    insItem.run("t_legacy_dup", "b1", "Legacy ambiguous Alex task", nowIso, JSON.stringify({ status: "In Progress", owner: "Alex Rivera", due: "2026-12-10" }), nowIso);
    // Different workspace with same numeric ID 111 -> must NOT match usr_a1 whose link is ws_1
    insItem.run("t_other_ws", "b2", "Other workspace task", nowIso, JSON.stringify({ status: "In Progress", owner: "Alex Rivera", due: "2026-12-10", __peopleByCol: { owner: ["111"] }, __assigneeIds: ["111"] }), nowIso);
    // Completed & excluded statuses should not count as active or overdue
    insItem.run("t_done", "b1", "Done task", nowIso, JSON.stringify({ status: "Done", owner: "Alex Rivera", due: "2026-12-01", __peopleByCol: { owner: ["111"] } }), nowIso);
    insItem.run("t_pub", "b1", "Published website task", nowIso, JSON.stringify({ status: "Published Website", owner: "Alex Rivera", due: "2026-12-01", __peopleByCol: { owner: ["111"] } }), nowIso);
    insItem.run("t_scrap", "b1", "Scrap task", nowIso, JSON.stringify({ status: "Scrap", owner: "Alex Rivera", due: "2026-12-01", __peopleByCol: { owner: ["111"] } }), nowIso);
    insItem.run("t_parked", "b1", "Parked task", nowIso, JSON.stringify({ status: "Parked", owner: "Alex Rivera", due: "2026-12-01", __peopleByCol: { owner: ["111"] } }), nowIso);

    expect(classifyMondayStatus("Done")).toBe("completed");
    expect(classifyMondayStatus("Published Website")).toBe("completed");
    expect(classifyMondayStatus("Scrap")).toBe("excluded");
    expect(classifyMondayStatus("Excluded")).toBe("excluded");
    expect(classifyMondayStatus("Parked")).toBe("excluded");

    const a1Snap = await buildMonitorSnapshot(db, "usr_a1", { scope: "personal", nowMs: now });
    expect(a1Snap.tasks.map((t) => t.id)).toEqual(["t_111"]);
    expect(a1Snap.counts.activeTasks).toBe(1);
    expect(a1Snap.counts.completedTasks).toBe(2);
    expect(a1Snap.counts.excludedTasks).toBe(2);
    expect(a1Snap.counts.overdueItems).toBe(1);

    const a2Snap = await buildMonitorSnapshot(db, "usr_a2", { scope: "personal", nowMs: now });
    expect(a2Snap.tasks.map((t) => t.id)).toEqual(["t_rev"]);

    // No-match query produces 0 category counts and 0 overdue items
    const emptyQuery = await buildMonitorSnapshot(db, "usr_a1", { scope: "shared", query: "zzz-no-match-zzz", nowMs: now });
    expect(Object.values(emptyQuery.categoryCounts).reduce((a, b) => a + b, 0)).toBe(0);
    expect(emptyQuery.counts.overdueItems).toBe(0);
  });

  it("paginates past 2,100 tasks using offset without losing items", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = Date.parse("2026-12-12T12:00:00.000Z");
    const nowIso = new Date(now).toISOString();
    const cols = JSON.stringify([{ id: "status", title: "Status", type: "status" }]);
    sqlite.prepare("INSERT INTO monday_boards (id, name, state, kind, columns_json, captured_at) VALUES ('b_many', 'Many', 'active', 'public', ?, ?)").run(cols, nowIso);
    const ins = sqlite.prepare("INSERT INTO monday_items (id, board_id, name, group_title, updated_at, columns_json, captured_at) VALUES (?, 'b_many', ?, 'G', ?, ?, ?)");
    for (let i = 0; i < 2105; i++) {
      ins.run(`m_${i}`, `Task ${i}`, nowIso, JSON.stringify({ status: "In Progress" }), nowIso);
    }
    const p1 = await buildMonitorSnapshot(db, WORKSPACE_USER_ID, { scope: "shared", tasksLimit: 500, tasksOffset: 0, nowMs: now });
    expect(p1.tasks).toHaveLength(500);
    expect(p1.tasksHasMore).toBe(true);
    const p2 = await buildMonitorSnapshot(db, WORKSPACE_USER_ID, { scope: "shared", tasksLimit: 500, tasksOffset: 2000, nowMs: now });
    expect(p2.tasks).toHaveLength(105);
    expect(p2.tasksHasMore).toBe(false);
  });

  it("supports natural-language/Taglish query filters, cross-source topic grouping with split override, preferences, and meeting-safe recap", async () => {
    const parsed = parseNaturalMonitorQuery("source:monday owner:Mika overdue walang date lp-1");
    expect(parsed.source).toBe("monday");
    expect(parsed.owner).toBe("mika");
    expect(parsed.onlyOverdue).toBe(true);
    expect(parsed.onlyNoDate).toBe(true);
    expect(parsed.text).toBe("lp-1");

    const quoted = parseNaturalMonitorQuery('owner:"Mika Santos" status:"In Progress" overdue');
    expect(quoted.owner).toBe("mika santos");
    expect(quoted.status).toBe("in progress");
    expect(quoted.onlyOverdue).toBe(true);
    expect(quoted.text).toBe("");

    const grouped = buildTopicGroups([
      { itemKey: "ask:1", kind: "ask", source: "pumble", title: "Can we publish lp-1 today?", container: "#campaigns", owner: "Ana", status: "open", atPh: "", link: null, isPrivate: false },
      { itemKey: "camp:1", kind: "campaign", source: "cms", title: "Campaign lp-1", explicitSlug: "lp-1", owner: "CMS", status: "Running", atPh: "", link: "https://promo.tryzenith.ph/lp-1/", isPrivate: false },
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].hasConflict).toBe(true);
    const afterSplit = buildTopicGroups(
      [
        { itemKey: "ask:1", kind: "ask", source: "pumble", title: "Can we publish lp-1 today?", container: "#campaigns", owner: "Ana", status: "open", atPh: "", link: null, isPrivate: false },
        { itemKey: "camp:1", kind: "campaign", source: "cms", title: "Campaign lp-1", explicitSlug: "lp-1", owner: "CMS", status: "Running", atPh: "", link: "https://promo.tryzenith.ph/lp-1/", isPrivate: false },
      ],
      new Map([["ask:1", { topicId: "slug:lp-1", splitFlag: true }]]),
    );
    expect(afterSplit).toHaveLength(0);

    const recap = buildSafeSharedRecap({
      generatedAtPh: "Dec 12, 2026 8:30 PM PHT",
      todaySummary: "4 campaigns are live.",
      openAsks: [
        { owner: "Ana", container: "#general", text: "Shared approval needed", isPrivate: false, assigneeEmail: "mika@example.test" },
        { owner: "Alex", container: "DM", text: "Private salary message", isPrivate: true },
      ],
      overdueTasks: [],
      activeCampaigns: [],
    });
    expect(recap.includedPrivateCount).toBe(0);
    expect(recap.text).toContain("Shared approval needed");
    expect(recap.text).not.toContain("Private salary message");

    // 10:30 PM PH (14:30 UTC) is inside 21:00..08:00 quiet hours; 10:30 AM PH (02:30 UTC) is outside
    expect(isWithinQuietHoursPh(Date.parse("2026-12-12T14:30:00.000Z"), "21:00", "08:00")).toBe(true);
    expect(isWithinQuietHoursPh(Date.parse("2026-12-12T02:30:00.000Z"), "21:00", "08:00")).toBe(false);

    // End-to-end snapshot check with Filipino prefs and ask workflow metadata
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = Date.parse("2026-12-12T14:30:00.000Z");
    const nowIso = new Date(now).toISOString();
    sqlite.prepare("INSERT INTO users (id, email, name, password_hash, password_salt, role, created_at) VALUES ('u1', 'u1@example.test', 'Test User', 'h', 's', 'member', ?)").run(nowIso);
    sqlite.prepare("INSERT INTO pumble_channels (id,name,captured_at) VALUES ('ch','campaigns',?)").run(nowIso);
    sqlite.prepare("INSERT INTO pumble_messages (id,channel_id,text,ts,captured_at) VALUES ('pumble','ch','Urgent: approve lp-1 price?',?,?)").run(now, nowIso);
    sqlite.prepare("INSERT INTO monitor_user_prefs (user_id, role_view, lang, digest_opt_in, digest_channel, quiet_start_ph, quiet_end_ph, updated_at) VALUES ('u1', 'marketing', 'tl', 1, 'portal_preview', '21:00', '08:00', ?)").run(nowIso);
    sqlite.prepare("INSERT INTO open_asks (id, owner_user_id, source, source_ref, ask_text, owner, status, created_at, updated_at) VALUES ('pumble:pumble', '__workspace__', 'pumble', '#campaigns', 'Urgent: approve lp-1 price?', 'Ana', 'open', ?, ?)").run(nowIso, nowIso);
    sqlite.prepare("INSERT INTO ask_workflow_meta (ask_id, assignee_email, backup_email, handoff_note, updated_by, updated_at) VALUES ('pumble:pumble', 'u1@example.test', 'backup@example.test', 'Confirm before 9pm', 'u1@example.test', ?)").run(nowIso);
    expect((await buildMonitorSnapshot(db, "u1", { scope: "personal", nowMs: now })).openAsks).toHaveLength(0);
    sqlite.exec("UPDATE pumble_messages SET text='u1@example.test can you approve lp-1 today?' WHERE id='pumble'");
    const snap = await buildMonitorSnapshot(db, "u1", { scope: "personal", nowMs: now });
    expect(snap.prefs.lang).toBe("tl");
    expect(snap.quietHoursActive).toBe(true);
    expect(snap.todaySummary).toContain("mahalagang tanong");
    expect(snap.openAsks[0]?.relation).toBe("mentioned");
    expect(snap.openAsks[0]).not.toHaveProperty("backupEmail");
    // Shared view stays strictly default English and never leaks personal prefs
    const sharedSnap = await buildMonitorSnapshot(db, "u1", { scope: "shared", nowMs: now });
    expect(sharedSnap.prefs.lang).toBe("en");
    expect(sharedSnap.prefs.digestOptIn).toBe(false);
    expect(sharedSnap.identityStatus.note).toBeNull();

    // Unknown Monday ID on a task must NOT match by name when user has no confirmed Monday link; report as unconfirmed instead
    const cols = JSON.stringify([{ id: "status", title: "Status", type: "status" }, { id: "owner", title: "Owner", type: "people" }, { id: "due", title: "Due Date", type: "date" }]);
    sqlite.prepare("INSERT INTO monday_boards (id, name, state, kind, columns_json, captured_at) VALUES ('b_u', 'Board U', 'active', 'public', ?, ?)").run(cols, nowIso);
    sqlite.prepare("INSERT INTO monday_items (id, board_id, name, group_title, updated_at, columns_json, captured_at) VALUES ('t_unconf', 'b_u', 'Needs confirm', 'G', ?, ?, ?)").run(
      nowIso,
      JSON.stringify({ status: "In Progress", owner: "Test User", due: "2026-12-10", __peopleByCol: { owner: ["99999"] } }),
      nowIso,
    );
    const unconfSnap = await buildMonitorSnapshot(db, "u1", { scope: "personal", nowMs: now });
    expect(unconfSnap.tasks).toHaveLength(0);
    expect(unconfSnap.identityStatus.mondayLinked).toBe(false);
    expect(unconfSnap.identityStatus.unconfirmedTasksCount).toBe(1);
    expect(unconfSnap.identityStatus.note).toContain("unconfirmed Monday ID");

    const feed = sqlite.prepare("INSERT INTO change_feed (ts,source,kind,ref_id,dedupe_key,owner_user_id,summary) VALUES (?,?, 'update',?,?,'__workspace__',?)");
    for (const source of ["monday", "cms", "pumble", "gmail"]) {
      feed.run(nowIso,source,source,source,"lp-1 price");
    }
    const bySource = await buildMonitorSnapshot(db, "u1", { scope: "shared", query: "source:cms lp-1", nowMs: now });
    expect(bySource.counts.eventsInWindow).toBe(1);
    expect(bySource.events.map(e=>e.source)).toEqual(["cms"]);
    expect(bySource.activityByDay.reduce((n,day)=>n+day.count,0)).toBe(1);
    const scoped = await buildMonitorSnapshot(db, "u1", { scope: "shared", eventsLimit: 1, eventsOffset: 1, nowMs: now });
    expect(scoped.counts.eventsInWindow).toBe(3);
    expect(scoped.events.map(e=>e.source)).toEqual(["cms"]);
    expect(scoped.eventsHasMore).toBe(true);
    expect(scoped.topicGroups.flatMap(g=>g.items).filter(i=>i.kind==="event")).toHaveLength(3);

    // Quoted status + overdue filter works on tasks and recap
    const filtered = await buildMonitorSnapshot(db, WORKSPACE_USER_ID, { scope: "shared", query: 'status:"In Progress" overdue', nowMs: now });
    expect(filtered.tasks.map((t) => t.id)).toEqual(["t_unconf"]);
    expect(filtered.safeRecap.text).toContain("Needs confirm");
    expect(filtered.counts.eventsInWindow).toBe(0);
  });

  it("enforces opt-in, PH quiet hours, dedupe, private-ask isolation, and adoption milestones for in-portal notifications", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const quietNow = Date.parse("2026-12-12T14:30:00.000Z"); // 10:30 PM PH
    const activeNow = Date.parse("2026-12-12T02:30:00.000Z"); // 10:30 AM PH
    const pastIso = new Date(activeNow - 3600_000).toISOString();
    sqlite.prepare("INSERT INTO users (id, email, name, password_hash, password_salt, role, created_at) VALUES ('u1', 'u1@example.test', 'User One', 'h', 's', 'member', ?), ('u2', 'u2@example.test', 'User Two', 'h', 's', 'member', ?)").run(pastIso, pastIso);
    sqlite.prepare("INSERT INTO monitor_user_prefs (user_id, role_view, lang, digest_opt_in, digest_channel, quiet_start_ph, quiet_end_ph, updated_at) VALUES ('u1', 'all', 'en', 1, 'portal_preview', '21:00', '08:00', ?), ('u2', 'all', 'en', 0, 'none', '21:00', '08:00', ?)").run(pastIso, pastIso);
    sqlite.prepare("INSERT INTO open_asks (id, owner_user_id, source, source_ref, ask_text, owner, status, created_at, updated_at) VALUES ('a_shared', '__workspace__', 'pumble', '#ops', 'Urgent: approve shared change?', 'Ana', 'open', ?, ?), ('a_priv', 'u1', 'amare', 'DM', 'Urgent: private ask for u1', 'User One', 'open', ?, ?)").run(pastIso, pastIso, pastIso, pastIso);
    sqlite.prepare("INSERT INTO ask_workflow_meta (ask_id, assignee_email, backup_email, reminder_at, escalate_at, updated_by, updated_at) VALUES ('a_shared', 'u1@example.test', 'u2@example.test', ?, ?, 'u1@example.test', ?), ('a_priv', 'u1@example.test', 'u2@example.test', ?, ?, 'u1@example.test', ?)").run(pastIso, pastIso, pastIso, pastIso, pastIso, pastIso);

    // Quiet hours suppresses u1's digest and reminders
    const qTick = await runInPortalNotificationTick(db, quietNow);
    expect(qTick.digestsCreated).toBe(0);
    expect(qTick.skippedQuietHours).toBeGreaterThanOrEqual(1);

    // Active PH daytime creates 1 digest for opt-in u1 (0 for opt-out u2), reminders, and ONLY shared escalation for u2
    const aTick = await runInPortalNotificationTick(db, activeNow);
    expect(aTick.digestsCreated).toBe(1);
    expect(aTick.remindersCreated).toBe(2);
    expect(aTick.escalationsCreated).toBe(1); // a_priv never escalated to u2

    // Running again deduplicates cleanly
    const dupTick = await runInPortalNotificationTick(db, activeNow);
    expect(dupTick.digestsCreated).toBe(0);
    expect(dupTick.remindersCreated).toBe(0);
    expect(dupTick.escalationsCreated).toBe(0);

    // Shared snapshot never leaks u1's notifications; personal snapshot includes them
    const sharedSnap = await buildMonitorSnapshot(db, "u1", { scope: "shared", nowMs: activeNow });
    expect(sharedSnap.notifications).toEqual([]);
    const personalSnap = await buildMonitorSnapshot(db, "u1", { scope: "personal", nowMs: activeNow });
    expect(personalSnap.notifications.length).toBeGreaterThanOrEqual(3);

    // Adoption milestones preserve first connection and first brief separately
    await recordAdoptionMilestone(db, "u1", { kind: "connection", service: "monday" }, "2026-12-10T01:00:00.000Z");
    await recordAdoptionMilestone(db, "u1", { kind: "connection", service: "google_workspace" }, "2026-12-12T01:00:00.000Z");
    await recordAdoptionMilestone(db, "u1", { kind: "brief" }, "2026-12-12T02:00:00.000Z");
    const ms = sqlite.prepare("SELECT first_connection_at, first_connection_service, first_brief_at FROM user_adoption_milestones WHERE user_id = 'u1'").get() as { first_connection_at: string; first_connection_service: string; first_brief_at: string };
    expect(ms.first_connection_at).toBe("2026-12-10T01:00:00.000Z");
    expect(ms.first_connection_service).toBe("monday");
    expect(ms.first_brief_at).toBe("2026-12-12T02:00:00.000Z");
  });

  it("fills a week of approved Pumble messages behind the cursor once, even over 300 rows", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = Date.now();
    const stamp = new Date(now).toISOString();
    sqlite.prepare("INSERT INTO sync_state (source,status,cursor_meta_json) VALUES ('pumble','complete',?)")
      .run(JSON.stringify({ newestTs: now }));
    const channel = sqlite.prepare("INSERT INTO pumble_channels (id,name,kind,is_private,captured_at) VALUES (?,?,'private',1,?)");
    channel.run("team", "team", stamp);
    channel.run("hidden", "hidden", stamp);
    sqlite.prepare("INSERT INTO shared_channel_policies (source,channel_id,allowed,updated_at) VALUES ('pumble','team',1,?)").run(stamp);
    const add = sqlite.prepare("INSERT INTO pumble_messages (id,channel_id,text,ts,captured_at) VALUES (?,?,?, ?,?)");
    for (let i = 0; i < 305; i++) add.run(String(i), "team", "Published", now - 86400000 + i, stamp);
    add.run("blocked", "hidden", "Private", now - 86400000, stamp);
    const pumble = new PumbleConnector(db, "test", "https://api-ga.pumble.com");
    const deps = { db, pumble } as SyncEngineDeps;
    await syncPumbleSource(deps, false);
    await syncPumbleSource(deps, false);
    const snap = await buildMonitorSnapshot(db, WORKSPACE_USER_ID, { scope: "shared", hours: 168, eventsLimit: 500 });
    expect(snap.events).toHaveLength(305);
    expect(snap.events.every(e => e.container === "team")).toBe(true);
    expect(sqlite.prepare("SELECT count(*) AS n FROM change_feed").get()).toEqual({ n: 305 });
  });

  it("keeps shared requests automatic and restores questions cut off in old Pumble previews", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = new Date().toISOString();
    const intro = "A long description of the page. ".repeat(10);
    sqlite.prepare("INSERT INTO pumble_channels (id,name,kind,is_private,captured_at) VALUES ('ch','funnels','private',1,?)").run(now);
    sqlite.prepare("INSERT INTO pumble_messages (id,channel_id,text,ts,captured_at) VALUES ('msg','ch',?,?,?)").run(intro + "Can we publish lp-1 today?", Date.now(), now);
    const old = { id: "pumble:msg", source: "pumble", askText: intro.slice(0, 260) };
    await upsertOpenAsks(db, [old]);
    expect(await upsertOpenAsks(db, [{ ...old, askText: "New text", ownerUserId: "u1" }])).toBe(0);
    expect((await buildMonitorSnapshot(db, "u1")).openAsks).toHaveLength(0);
    sqlite.prepare("INSERT INTO shared_channel_policies (source,channel_id,allowed,updated_at) VALUES ('pumble','ch',1,?)").run(now);
    const allowed = await buildMonitorSnapshot(db, "u1");
    expect(allowed.openAsks[0].text).toContain("Can we publish");
    sqlite.exec("UPDATE pumble_channels SET kind='direct'");
    expect((await buildMonitorSnapshot(db, "u1")).openAsks).toHaveLength(0);
  });

  it("rejects old status buttons even when a browser still has the previous portal loaded", async () => {
    const server = Object.create(AuthServer.prototype) as AuthServer;
    Object.assign(server, { env: { ISSUER: "https://auth.example.test", MCP_SERVER_URL: "https://mcp.example.test" } });
    for (const path of ["/my-work/asks/update", "/my-work/asks/meta", "/my-work/item-state",
      "/my-work/notifications/read", "/monitor/asks/update", "/monitor/incidents/ack"]) {
      const response = await server.fetch(new Request("https://auth.example.test" + path, { method: "POST" }));
      expect(response.status).toBe(405);
    }
  });

  it("uses a reply once, in its own thread, and reopens on corrections and deletions", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = Date.now() - 10000;
    const pumble = new PumbleConnector(db, "test", "https://example.test");
    const sync = () => syncPumbleSource({ db, pumble } as SyncEngineDeps, false);
    const read = () => buildMonitorSnapshot(db, "u1");
    const question = "Can we approve the launch banner?";
    const messages = [
      { id: "a", threadRootId: null, authorId: "1", text: question },
      { id: "b", threadRootId: null, authorId: "1", text: question },
      { id: "child", threadRootId: "a", authorId: "1", text: question },
      { id: "self", threadRootId: "b", authorId: "1", text: "Approved" },
      { id: "elsewhere", threadRootId: "other", authorId: "2", text: "Launch banner done" },
      { id: "reply", threadRootId: "a", authorId: "2", text: "Approved" },
    ].map((m, i) => ({ ...m, channelId: "c", authorName: "Name " + m.authorId, ts: now + i }));
    await pumble.ingestSnapshot({ channels: [{ id: "c", name: "launch" }], messages });
    await sync();
    sqlite.exec("UPDATE open_asks SET status='answered', cleared_reason='Reply from wrong thread' WHERE id='pumble:b'");
    await sync();
    expect((await read()).answeredAsks.map(a => a.id)).toEqual(["pumble:child"]);
    expect((await read()).openAsks).toHaveLength(2);
    expect((await sync()).autoClearedAsks).toBe(0);
    const reply = messages[5];
    await pumble.ingestSnapshot({ messages: [{ ...reply, text: "Not approved" }] });
    await sync();
    expect((await read()).answeredAsks).toHaveLength(0);
    await pumble.ingestSnapshot({ messages: [reply, { ...reply, id: "correction", text: "Not yet", ts: now + 6 }] });
    await sync();
    expect((await read()).answeredAsks).toHaveLength(0);
    sqlite.exec("UPDATE pumble_messages SET deleted=1 WHERE id='correction'");
    await sync();
    expect((await read()).answeredAsks).toHaveLength(1);
    sqlite.exec("UPDATE pumble_messages SET deleted=1 WHERE id='reply'");
    await sync();
    expect((await read()).answeredAsks).toHaveLength(0);
  });

  it("retries missing replies when Pumble reports the same channel and thread timestamps", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    await putCredential(db, "test-key", "pumble", "api_token", {
      workspaceId: "w", selfUserId: "user", apiKey: "test",
    }, {}, null);
    const pumble = new PumbleConnector(db, "test-key", "https://example.test");
    const ts = Date.now() - 60000;
    let replies = 0;
    let count = 1;
    let isPrivate = false;
    vi.spyOn(pumble, "apiRequest").mockImplementation(async path => {
      if (path.endsWith("/workspaceUsers")) return { status: 200, data: [] };
      if (path.endsWith("/repliesV1")) {
        replies++;
        return { status: 200, data: replies === 1 ? [] : [{ id: "r", author: "2", timestampMilli: ts + 1, text: "Approved" }] };
      }
      if (path.includes("/messages?")) return { status: 200, data: [{
        id: "m", author: "1", timestampMilli: ts, text: "Can we approve the launch banner?",
        threadRootInfo: { repliesCount: count, lastReplyTimestampMilli: count ? ts + 1 : 0 },
      }] };
      return { status: 200, data: [{ id: "c", name: "launch", isPrivate, lastMessageTimestampMilli: ts }] };
    });
    const sync = () => syncPumbleSource({ db, pumble } as SyncEngineDeps);
    expect((await sync()).status).toBe("partial");
    expect((await sync()).status).toBe("complete");
    expect((await buildMonitorSnapshot(db, "u1")).answeredAsks.map(a => a.id)).toEqual(["pumble:m"]);
    await sync();
    expect(replies).toBe(2);
    count = 0;
    await sync();
    expect((await buildMonitorSnapshot(db, "u1")).openAsks.map(a => a.id)).toEqual(["pumble:m"]);
    expect(sqlite.prepare("SELECT deleted FROM pumble_messages WHERE id='r'").get()).toEqual({ deleted: 1 });
    isPrivate = true;
    expect((await sync()).status).toBe("partial");
    expect((await buildMonitorSnapshot(db, "u1")).openAsks).toHaveLength(0);
  });

  it("keeps skipped shared runs pending until a new checkpoint arrives", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const nowMs = Date.parse("2026-12-12T20:00:00+08:00");
    const before = new Date(nowMs - 60000).toISOString();
    const skipped = new Date(nowMs - 1000).toISOString();
    sqlite.prepare("INSERT INTO sync_state(source,status,last_sync_at) VALUES ('pumble','complete',?)").run(before);
    sqlite.prepare("INSERT INTO sync_run_history(source,status,started_at,finished_at) VALUES ('pumble','skipped',?,?)").run(before, skipped);
    const health = async () => (await buildMonitorSnapshot(db, "u1", { nowMs })).sources.find(s => s.source === "pumble");
    expect((await health())?.status).toBe("stale");
    expect(await skippedSharedSyncs(db)).toEqual(new Set(["pumble"]));
    sqlite.prepare("UPDATE sync_state SET last_sync_at=?").run(new Date(nowMs).toISOString());
    expect((await health())?.status).toBe("complete");
    expect((await skippedSharedSyncs(db)).size).toBe(0);
  });

  it("leaves Checkout freshness and the last real run intact during cached reads", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const checkout = new CheckoutConnector(db, "test", undefined, "https://example.test", "test");
    const deps = { db, checkout } as SyncEngineDeps;
    const last = new Date(Date.now() - 300 * 60000).toISOString();
    sqlite.prepare("INSERT INTO sync_state(source,status,last_sync_at) VALUES ('checkout','complete',?)").run(last);
    const cached = await runSyncSources(deps, ["checkout"], { refreshLive: false });
    expect(cached.checkout.mode).toBe("cache_only");
    vi.spyOn(checkout, "overview").mockRejectedValueOnce(new Error("Unreadable cache"));
    const result = await runSyncSources(deps, ["checkout"], { refreshLive: false });
    expect(result.checkout.status).toBe("error");
    expect(sqlite.prepare("SELECT last_sync_at, status FROM sync_state WHERE source='checkout'").get())
      .toEqual({ last_sync_at: last, status: "complete" });
    expect(sqlite.prepare("SELECT count(*) n FROM sync_run_history").get()).toEqual({ n: 0 });
  });

  it("expires campaigns at the end of the window and rejects stale or malformed CMS snapshots", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const nowMs = Date.parse("2026-12-12T20:00:00+08:00");
    const stamp = new Date(nowMs).toISOString();
    sqlite.prepare("INSERT INTO sync_state(source,status,last_sync_at) VALUES ('cms','complete',?)").run(stamp);
    const put = sqlite.prepare("INSERT OR REPLACE INTO source_snapshots(kind,payload_json,updated_at) VALUES ('cms_summary',?,?)");
    const read = () => buildMonitorSnapshot(db, "u1", { nowMs });
    for (const bad of ["invalid", '{"activeCampaigns":"oops"}']) {
      put.run(bad, stamp);
      expect((await read()).sources.find(s => s.source === "cms")?.status).toBe("partial");
    }
    const payload = JSON.stringify({
      activeCampaigns: [{ slug: "expired", endAt: stamp }, { slug: "current" }],
      draftCampaignsInWindow: [{ slug: "past", endAt: stamp }],
    });
    put.run(payload, new Date(nowMs - 33 * 60000).toISOString());
    const stale = await read();
    expect(stale.sources.find(s => s.source === "cms")?.status).toBe("stale");
    expect(stale.todaySummary).not.toContain("is live");
    expect(stale.safeRecap.text).not.toContain("Running");
    put.run(payload, stamp);
    const fresh = await read();
    expect(fresh.campaigns.map(c => c.slug)).toEqual(["current"]);
    expect(fresh.todaySummary).toContain("1 campaign is live");
  });

  it("keeps missing, late and incomplete shared syncs out of the live count", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = Date.parse("2026-12-12T20:00:00+08:00");
    const insert = sqlite.prepare("INSERT INTO sync_state (source, status, last_sync_at, cursor_meta_json) VALUES (?, 'complete', ?, ?)");
    insert.run("pumble", new Date(now - 21 * 60000).toISOString(), "{}");
    insert.run("monday", new Date(now).toISOString(), JSON.stringify({ fetchedCount: 9, expectedCount: 12 }));
    const checkoutAt = new Date(now - 90 * 60000).toISOString();
    insert.run("checkout", checkoutAt, "{}");
    insert.run("cms", null, "{}");
    const missing = await buildMonitorSnapshot(db, "u1", { nowMs: now });
    expect(missing.counts.healthySources).toBe(0);
    expect(missing.todaySummary).toContain("delayed or incomplete");
    sqlite.prepare("INSERT INTO source_snapshots(kind,payload_json,updated_at) VALUES ('checkout_diff', '{\"splitDeltas\":[]}', ?)").run(checkoutAt);
    const snapshot = await buildMonitorSnapshot(db, "u1", { nowMs: now });
    expect(snapshot.counts.healthySources).toBe(1);
    expect(snapshot.counts.totalSources).toBe(6);
    expect(snapshot.sources.find(s => s.source === "pumble")?.status).toBe("stale");
    expect(snapshot.sources.find(s => s.source === "monday")?.status).toBe("partial");
    expect(snapshot.alerts.filter(a => a.level !== "info")).toHaveLength(5);
  });

  it("keeps inactive groups, nested children and reference material out of open and overdue work", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = new Date().toISOString();
    const board = sqlite.prepare("INSERT INTO monday_boards (id, name, state, kind, columns_json, captured_at) VALUES (?, ?, 'active', 'share', ?, ?)");
    const columns = JSON.stringify([{ id: "status", title: "Status" }, { id: "due", title: "Due date" }]);
    board.run("tasks", "Campaigns", columns, now);
    board.run("subs", "Subitems of Campaigns", columns, now);
    const insert = sqlite.prepare("INSERT INTO monday_items (id, board_id, name, group_title, parent_id, updated_at, columns_json, captured_at) VALUES (?, ?, 'Page', ?, ?, ?, ?, ?)");
    const fields = JSON.stringify({ status: "Working", due: "2020-01-01" });
    insert.run("open", "tasks", "New Pages", null, now, fields, now);
    insert.run("old", "tasks", "Archived", null, now, fields, now);
    insert.run("child", "subs", "Subitems", "old", now, fields, now);
    insert.run("nested", "subs", "Subitems", "child", now, fields, now);
    insert.run("paused", "tasks", "Parked / On Hold", null, now, fields, now);
    insert.run("done", "subs", "Subitems", "paused", now, JSON.stringify({ status: "Done" }), now);
    insert.run("orphan", "subs", "Subitems", null, now, fields, now);
    insert.run("links", "tasks", "Reference Library", null, now, fields, now);
    insert.run("link", "subs", "Subitems", "links", now, fields, now);
    insert.run("sheets", "tasks", "Trackers and Sheets", null, now, fields, now);
    const snapshot = await buildMonitorSnapshot(db, "u1", { scope: "shared" });
    expect(snapshot.counts).toMatchObject({ activeTasks: 1, overdueTasks: 1, completedTasks: 1, excludedTasks: 5, referenceItems: 3 });
    expect(snapshot.tasks.map(t => t.id)).toEqual(["open"]);
  });

  it("uses board completion labels, separates reference rows and filters tasks before pagination", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = new Date().toISOString();
    const board = sqlite.prepare("INSERT INTO monday_boards (id, name, state, kind, columns_json, captured_at) VALUES (?, 'Board', 'active', 'share', ?, ?)");
    board.run("links", JSON.stringify([{ id: "link", title: "Link", type: "link" }]), now);
    board.run("tasks", JSON.stringify([{ id: "status", title: "Status", type: "status", doneLabels: ["Updated"] }]), now);
    const add = sqlite.prepare("INSERT INTO monday_items (id, board_id, name, updated_at, columns_json, captured_at) VALUES (?, ?, 'Page', ?, ?, ?)");
    add.run("link", "links", now, "{}", now);
    for (const status of ["Updated", "Ideation", "For Review", "Docs", "Unknown"]) {
      add.run(status, "tasks", now, JSON.stringify({ status }), now);
    }
    const snap = await buildMonitorSnapshot(db, "u1", { taskFilter: "ready", tasksLimit: 1 });
    expect(snap.counts).toMatchObject({ referenceItems: 1, completedTasks: 1, activeTasks: 4, inProgressTasks: 2, readyTasks: 1, unknownStatusTasks: 1, tasksMatched: 1 });
    expect(snap.tasks.map(t => t.status)).toEqual(["For Review"]);
    expect(snap.tasksHasMore).toBe(false);
    const review = await buildMonitorSnapshot(db, "u1", { taskFilter: "unknown" });
    expect(review.tasks.map(t => t.status)).toEqual(["Unknown"]);
  });

  it("separates ready, active workflow (in_progress), and needs status review (unknown) so ready + inProgress + unknown === active", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = Date.parse("2026-12-12T12:00:00.000Z");
    const nowIso = new Date(now).toISOString();
    const cols = JSON.stringify([{ id: "status", title: "Status", type: "status" }, { id: "owner", title: "Owner", type: "people" }]);
    sqlite.prepare("INSERT INTO monday_boards (id, name, state, kind, columns_json, captured_at) VALUES ('b_stat', 'Status Board', 'active', 'public', ?, ?)").run(cols, nowIso);
    const ins = sqlite.prepare("INSERT INTO monday_items (id, board_id, name, group_title, updated_at, columns_json, captured_at) VALUES (?, 'b_stat', ?, 'G', ?, ?, ?)");
    ins.run("s1", "Ready task", nowIso, JSON.stringify({ status: "Ready", owner: "Mika Santos" }), nowIso);
    ins.run("s2", "In progress task", nowIso, JSON.stringify({ status: "In Progress", owner: "Mika Santos" }), nowIso);
    ins.run("s3", "Stuck task", nowIso, JSON.stringify({ status: "Stuck", owner: "Mika Santos" }), nowIso);
    ins.run("s4", "Unknown status task", nowIso, JSON.stringify({ status: "Unmapped stage", owner: "Mika Santos" }), nowIso);
    ins.run("s5", "Blank status unassigned", nowIso, JSON.stringify({ status: "", owner: "" }), nowIso);
    ins.run("s6", "Done task", nowIso, JSON.stringify({ status: "Done", owner: "Mika Santos" }), nowIso);
    ins.run("s7", "Scrap task", nowIso, JSON.stringify({ status: "Scrap", owner: "Mika Santos" }), nowIso);

    const snap = await buildMonitorSnapshot(db, WORKSPACE_USER_ID, { scope: "shared", nowMs: now });
    expect(snap.counts.readyTasks).toBe(1);
    expect(snap.counts.inProgressTasks).toBe(2);
    expect(snap.counts.unknownStatusTasks).toBe(2);
    expect(snap.counts.activeTasks).toBe(5);
    expect(snap.counts.readyTasks + snap.counts.inProgressTasks + snap.counts.unknownStatusTasks).toBe(snap.counts.activeTasks);
    const mika = snap.ownerWorkload.find((o) => o.owner === "Mika Santos");
    expect(mika).toMatchObject({ tasks: 4, ready: 1, inProgress: 2, unknown: 1 });
    const unass = snap.ownerWorkload.find((o) => o.owner === "Unassigned");
    expect(unass).toMatchObject({ tasks: 1, ready: 0, inProgress: 0, unknown: 1 });
  });

  it("verifies personal Monday (apiToken vs cookie endpoint) and Pumble identities with strict email match and fail-closed checks", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const seenUrls: string[] = [];
    const fakeFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      seenUrls.push(u);
      if (u.includes("api.monday.com/v2")) {
        return new Response(JSON.stringify({ data: { me: { id: "98765", name: "Neil D", email: "neil.d@amaregroup.ph" } } }), { status: 200 });
      }
      if (u.includes("tryzenith.monday.com/v2")) {
        return new Response(JSON.stringify({ data: { me: { id: "55555", name: "Other", email: "other@amaregroup.ph" } } }), { status: 200 });
      }
      if (u.endsWith("/info")) {
        return new Response(JSON.stringify({ workspaceUser: { workspaceId: "ws_abc", id: "pum_123", name: "Neil D", email: "neil.d@amaregroup.ph" } }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    // apiToken hits api.monday.com/v2 and links on exact email match
    const okMon = await verifyAndLinkPersonalMonday(db, {
      userId: "usr_neil",
      expectedEmail: "neil.d@amaregroup.ph",
      baseUrl: "https://tryzenith.monday.com",
      cred: { apiToken: "tok_abc" },
      fetchImpl: fakeFetch,
    });
    expect(okMon.ok).toBe(true);
    expect(okMon.linked).toBe(true);
    expect(seenUrls[0]).toBe("https://api.monday.com/v2");

    // Cookie hits subdomain /v2 and fails closed on email mismatch without echoing personal emails
    const badMon = await verifyAndLinkPersonalMonday(db, {
      userId: "usr_neil",
      expectedEmail: "neil.d@amaregroup.ph",
      baseUrl: "https://tryzenith.monday.com",
      cred: { cookieHeader: "session=x" },
      fetchImpl: fakeFetch,
    });
    expect(badMon.ok).toBe(false);
    expect(badMon.linked).toBe(false);
    expect(badMon.error).not.toContain("other@amaregroup.ph");
    expect(badMon.error).not.toContain("neil.d@amaregroup.ph");

    const okPum = await verifyAndLinkPersonalPumble(db, {
      userId: "usr_neil",
      expectedEmail: "neil.d@amaregroup.ph",
      cred: { workspaceId: "ws_abc", authToken: "ptok" },
      fetchImpl: fakeFetch,
    });
    expect(okPum.ok).toBe(true);
    expect(okPum.linked).toBe(true);

    const rows = sqlite.prepare("SELECT service, workspace_ref, external_id, verified_by FROM user_identity_links WHERE user_id = 'usr_neil' ORDER BY service").all() as Array<{ service: string; workspace_ref: string; external_id: string; verified_by: string }>;
    expect(rows).toEqual([
      { service: "monday", workspace_ref: "", external_id: "98765", verified_by: "provider_api" },
      { service: "pumble", workspace_ref: "ws_abc", external_id: "pum_123", verified_by: "provider_api" },
    ]);
  });

  it("requires an approved alias, the live provider ID, email, user and workspace on every login", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const add = sqlite.prepare("INSERT INTO user_identity_links (user_id,service,workspace_ref,external_id,external_email,verified_by,updated_at) VALUES ('user',?,?,?,?,?,?)");
    const email = "alias@example.org";
    add.run("monday", "", "42", email, "admin_confirmed", new Date().toISOString());
    add.run("pumble", "ws", "p1", email, "user_confirmed", new Date().toISOString());
    const base = { userId: "user", expectedEmail: "primary@example.org" };
    const checkMonday = (id: string, address: string, userId = "user") => verifyAndLinkPersonalMonday(db, {
      ...base, userId, baseUrl: "https://tryzenith.monday.com", cred: { apiToken: "fixture" },
      fetchImpl: async () => Response.json({ data: { me: { id, email: address } } }),
    });
    const checkPumble = (workspaceId: string, id: string, returnedWorkspace = workspaceId) => verifyAndLinkPersonalPumble(db, {
      ...base, cred: { workspaceId, authToken: "fixture" },
      fetchImpl: async () => Response.json({ workspaceUser: { id, email, workspaceId: returnedWorkspace } }),
    });
    expect((await checkMonday("42", email, "other")).ok).toBe(false);
    expect((await checkMonday("43", email)).ok).toBe(false);
    expect((await checkMonday("42", "other@example.org")).ok).toBe(false);
    expect((await checkMonday("42", email.toUpperCase())).ok).toBe(true);
    expect((await checkMonday("42", email)).ok).toBe(true);
    const cookieLogin = await verifyAndLinkPersonalMonday(db, {
      ...base, baseUrl: "https://tryzenith.monday.com", cred: { cookieHeader: "session=fixture" },
      fetchImpl: async (url, options) => {
        if (String(url).endsWith("/")) return new Response('<meta name="csrf-token" content="test-csrf">');
        const headers = new Headers(options?.headers);
        if (headers.get("x-csrf-token") !== "test-csrf") return new Response(null, { status: 401 });
        return Response.json({ data: { me: { id: "42", email } } });
      },
    });
    expect(cookieLogin.linked).toBe(true);
    expect((await checkPumble("ws", "p1")).ok).toBe(false);
    sqlite.exec("UPDATE user_identity_links SET verified_by='admin_confirmed' WHERE service='pumble'");
    expect((await checkPumble("another", "p1")).ok).toBe(false);
    expect((await checkPumble("ws", "p1", "other-workspace")).ok).toBe(false);
    expect((await checkPumble("ws", "other")).ok).toBe(false);
    expect((await checkPumble("ws", "p1")).ok).toBe(true);
    sqlite.exec("UPDATE user_identity_links SET status='revoked'");
    expect((await checkMonday("42", email)).ok).toBe(false);
    expect((await checkPumble("ws", "p1")).ok).toBe(false);
  });

  it("marks 14-hour-old Gmail and Drive checkpoints as partial on /benchmarks instead of live", () => {
    const now = Date.parse("2026-12-12T12:00:00.000Z");
    const stale14h = new Date(now - 14 * 3600_000).toISOString();
    const fresh5m = new Date(now - 5 * 60_000).toISOString();
    const rows = liveSources([
      { source: "pumble", status: "complete", lastSyncAt: fresh5m, newestAt: fresh5m, fetchedCount: 100, expectedCount: 100 },
      { source: "gmail", status: "complete", lastSyncAt: stale14h, newestAt: stale14h, fetchedCount: 10, expectedCount: 10 },
      { source: "drive", status: "complete", lastSyncAt: stale14h, newestAt: stale14h, fetchedCount: 10, expectedCount: 10 },
    ], now);
    expect(rows.find((r) => r.source === "pumble")?.status).toBe("complete");
    expect(rows.find((r) => r.source === "gmail")?.status).toBe("partial");
    expect(rows.find((r) => r.source === "drive")?.status).toBe("partial");
  });
});
