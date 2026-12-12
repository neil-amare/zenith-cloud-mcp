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
import { duePersonalSyncs, sharedSyncRetries, skippedSharedSyncs, syncIsCurrent } from "../src/shared/syncScope.js";
import { putCredential } from "../src/shared/vault.js";
import { PumbleConnector } from "../src/connectors/pumble.js";
import { AmareWorkConnector } from "../src/connectors/amareWork.js";
import { GoogleDirectConnector } from "../src/connectors/googleDirect.js";
import { runSyncSources, syncAmareSource, syncDriveSource, syncGmailSource, syncPumbleSource, type SyncEngineDeps } from "../src/shared/syncEngine.js";
import { CheckoutConnector } from "../src/connectors/checkout.js";
import { ZenithCmsConnector } from "../src/connectors/zenithCms.js";
import { buildSafeSharedRecap, buildTopicGroups, isWithinQuietHoursPh, parseNaturalMonitorQuery } from "../src/shared/monitorWorkflows.js";
import { recordAdoptionMilestone, runInPortalNotificationTick } from "../src/shared/portalInbox.js";
import { extractCheckoutLinks, parseProbeTelemetry, runHttpProbe } from "../src/watchdog/probe.js";
import { incidentPage } from "../src/watchdog/evidence.js";
import WatchdogWorker, { buildSiteHealthSummary, evaluateMigrationPair, parseLiveCheckoutInventory, syncInventoryFromSyncDb, type WatchdogEnv } from "../src/watchdog/index.js";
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
    vi.restoreAllMocks();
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

  it("requires positive health evidence and detects stale or empty page responses", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const probe = (kind: string) => runHttpProbe({
      url: "https://example.test", source: "cms", kind, checkoutHosts: new Set(), knownCheckoutPaths: new Set(),
    });
    for (const body of ["<html>Sign in</html>", "{}", '{"ok":false}', '{"status":"degraded"}']) {
      fetch.mockResolvedValueOnce(new Response(body));
      expect((await probe("health_endpoint")).verdict).toBe("fail");
    }
    fetch.mockResolvedValueOnce(Response.json({ ok: true }));
    expect((await probe("health_endpoint")).verdict).toBe("pass");
    fetch.mockResolvedValueOnce(Response.json({ error: "Unavailable" }));
    expect((await probe("landing_page")).verdict).toBe("fail");
    fetch.mockResolvedValueOnce(new Response('<html><script src="/zenith-track.js"></script></html>', {
      headers: { "content-type": "text/html", "cf-cache-status": "STALE" },
    }));
    expect((await probe("landing_page")).verdict).toBe("warn");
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

  it("expires passing checks after one scheduler tick and rejects future checks even inside cached summaries", async () => {
    const health = makeSqliteD1("migrations-watchdog");
    openDbs.push(health.sqlite);
    const worker = Object.create(WatchdogWorker.prototype) as WatchdogWorker;
    Object.assign(worker, { env: { HEALTH_DB: health.db } });
    const clock = vi.spyOn(Date, "now");
    const now = Date.parse("2026-12-12T22:00:00+08:00");
    clock.mockReturnValue(now);
    for (const [id, age] of [["recent", 419000], ["old", 421000], ["future", -60000]] as const) {
      health.sqlite.prepare("INSERT INTO targets(target_id,source,url,interval_s,updated_ms) VALUES (?,'cms',?,300,?)").run(id, "https://example.test/" + id, now);
      health.sqlite.prepare("INSERT INTO target_health(target_id,checked_ms,verdict,ttfb_ms,cache_status) VALUES (?,?,'pass',100,'HIT')").run(id, now - age);
    }
    const summary = await worker.getSiteHealth();
    expect(summary.counts).toMatchObject({ passing: 1, staleTargets: 2 });
    clock.mockReturnValue(now + 2000);
    const later = await worker.getSiteHealth();
    expect(later.counts.passing).toBe(0);
    expect(later.performance.cmsMedianTtfbMs).toBeNull();
    expect(later.performance.cacheHitRatePct).toBeNull();
  });

  it("keeps scheduled probes on cadence and waits for fresh inventory to resolve checkout incidents", async () => {
    const health = makeSqliteD1("migrations-watchdog");
    const sync = makeSqliteD1("migrations");
    openDbs.push(health.sqlite, sync.sqlite);
    const worker = Object.create(WatchdogWorker.prototype) as WatchdogWorker;
    Object.assign(worker, { env: { HEALTH_DB: health.db, SYNC_DB: sync.db } });
    const tick = Date.parse("2026-12-12T22:02:00+08:00");
    const clock = vi.spyOn(Date, "now").mockReturnValue(tick + 3000);
    health.sqlite.prepare("INSERT INTO targets(target_id,source,url,kind,interval_s,updated_ms) VALUES ('one','cms','https://example.test','landing_page',1800,?)").run(tick);
    const inventory = (time: number, slug: string) => {
      const stamp = new Date(time).toISOString();
      sync.sqlite.prepare("INSERT OR REPLACE INTO sync_state(source,status,last_sync_at) VALUES ('checkout','complete',?)").run(stamp);
      sync.sqlite.prepare("INSERT OR REPLACE INTO source_snapshots(kind,payload_json,updated_at) VALUES ('checkout_state',?,?)")
        .run(JSON.stringify({ pages: [{ slug }], offers: [] }), stamp);
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(
      '<script src="/zenith-track.js"></script><a href="https://ck.tryzenith.ph/summer">Buy</a>',
      { headers: { "content-type": "text/html" } },
    ));
    const probe = async (queuedMs: number) => {
      clock.mockReturnValue(queuedMs + 3000);
      const ack = vi.fn();
      await worker.queue({ messages: [{ body: { targetId: "one", queuedMs }, ack, retry: vi.fn() }] } as unknown as Parameters<typeof worker.queue>[0]);
      expect(ack).toHaveBeenCalledOnce();
      return health.sqlite.prepare("SELECT count(*) AS n FROM incidents WHERE resolved_ms IS NULL").get()?.n;
    };
    inventory(tick, "winter");
    expect(await probe(tick)).toBe(1);
    expect(health.sqlite.prepare("SELECT next_due_ms FROM targets").get()?.next_due_ms).toBe(tick + 1800000);
    inventory(tick - 5 * 3600000, "summer");
    expect(await probe(tick + 1800000)).toBe(1);
    inventory(tick + 3600000, "summer");
    expect(await probe(tick + 3600000)).toBe(0);
  });

  it("keeps a completed probe schedule when the queue consumer finishes before dispatch returns", async () => {
    const health = makeSqliteD1("migrations-watchdog");
    openDbs.push(health.sqlite);
    const worker = Object.create(WatchdogWorker.prototype) as WatchdogWorker;
    const now = Date.parse("2026-12-12T22:02:00+08:00");
    health.sqlite.prepare("INSERT INTO targets(target_id,source,url,interval_s,updated_ms) VALUES ('one','cms','https://example.test',1800,?)").run(now);
    const due = () => health.sqlite.prepare("SELECT next_due_ms FROM targets WHERE target_id='one'").get()?.next_due_ms;
    const sendBatch = vi.fn(async () => {
      health.sqlite.prepare("UPDATE targets SET next_due_ms=? WHERE target_id='one'").run(now + 1800000);
    });
    Object.assign(worker, { env: { HEALTH_DB: health.db, WATCH_HTTP: { sendBatch } } });
    await worker.scheduled({ scheduledTime: now } as ScheduledController);
    expect(sendBatch).toHaveBeenCalledOnce();
    expect(due()).toBe(now + 1800000);
    health.sqlite.exec("UPDATE targets SET next_due_ms=0");
    sendBatch.mockRejectedValueOnce(new Error("Queue unavailable"));
    await expect(worker.scheduled({ scheduledTime: now } as ScheduledController)).rejects.toThrow("Queue unavailable");
    expect(Number(due())).toBeLessThanOrEqual(now);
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
    const old = new Date(Date.now() - 5 * 3600000).toISOString();
    sync.sqlite.prepare("UPDATE source_snapshots SET updated_at=?").run(old);
    expect((await syncInventoryFromSyncDb(env)).retiredTargets).toBe(0);
    sync.sqlite.prepare("UPDATE source_snapshots SET updated_at=?").run(new Date().toISOString());
    sync.sqlite.prepare("UPDATE sync_state SET last_sync_at=?").run(new Date().toISOString());
    const retireRun = await syncInventoryFromSyncDb(env);
    expect(retireRun.retiredTargets).toBe(2);

    // Insert 61 open incidents (5 critical + 56 warning) and fail cms-only target
    const now = Date.now();
    health.sqlite.prepare("INSERT INTO target_health (target_id, checked_ms, verdict, http_status, ttfb_ms, cache_status, checkout_links_count, broken_checkout_count, tracking_ok, summary_json) VALUES ('cms:cms-only-fail', ?, 'fail', 500, 120, 'MISS', 0, 0, 0, '{}')").run(now);
    const insInc = health.sqlite.prepare("INSERT INTO incidents (incident_id, brand_id, target_id, url, check_code, severity, status, title, detail, fingerprint, opened_ms, last_seen_ms) VALUES (?, 'zenith', 'cms:lp-1', 'https://promo.tryzenith.ph/lp-1/', 'http_error', ?, 'open', 'Err', 'Detail', ?, ?, ?)");
    for (let i = 0; i < 61; i++) {
      insInc.run(`inc_${i}`, i < 5 ? "critical" : "warning", `fp_${i}`, now - i * 1000, now - i * 1000);
    }
    health.sqlite.exec("UPDATE incidents SET status='acknowledged', ack_by='old owner' WHERE incident_id='inc_0'");
    const summary = await buildSiteHealthSummary(env);
    expect(summary.incidents[0]).toMatchObject({ status: "open", ackBy: null });
    expect((await incidentPage(health.db, false, 0)).incidents[0]).toMatchObject({ status: "open", ackBy: null });
    expect(summary.counts.openIncidents).toBe(61);
    expect(summary.counts.criticalIncidents).toBe(5);
    expect(summary.counts.incidentsShown).toBe(50);
    // Failed CMS-only pair must NOT inflate pairedCount
    expect(summary.migrations.pairedCount).toBe(1);
    // Only cms-only-fail remains CMS-only now that ghost lp-1-8 is not hardcoded
    expect(summary.migrations.cmsOnlyCount).toBe(1);
  });

  it("classifies EXPIRED cache as different cache state, excludes redirects from medians, tracks stale age, and parses live checkout inventory", async () => {
    const now = Date.parse("2026-12-12T12:00:00.000Z");
    const fresh = now - 60_000;
    const expiredPair = evaluateMigrationPair({
      wpUrl: "https://lp.tryzenith.ph/adv13/",
      cmsUrl: "https://promo.tryzenith.ph/adv13/",
      currentStage: "mapped",
      nowMs: now,
      wp: { verdict: "pass", ttfb_ms: 551, checked_ms: fresh, cache_status: "EXPIRED", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 0, finalUrl: "https://lp.tryzenith.ph/adv13/", checkoutLinks: [] },
      cms: { verdict: "pass", ttfb_ms: 215, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 0, finalUrl: "https://promo.tryzenith.ph/adv13/", checkoutLinks: [] },
    });
    expect(expiredPair.speedComparable).toBe(false);
    expect(expiredPair.speedNote).toContain("different cache states");

    const cmsOnlyPair = evaluateMigrationPair({
      wpUrl: "",
      cmsUrl: "https://promo.tryzenith.ph/only/",
      currentStage: "cms_only",
      nowMs: now,
      cms: { verdict: "pass", ttfb_ms: 150, checked_ms: fresh, cache_status: "HIT", tracking_ok: 1, broken_checkout_count: 0, checkout_links_count: 2, finalUrl: "https://promo.tryzenith.ph/only/", checkoutLinks: ["https://ck.tryzenith.ph/checkout-cream1"] },
    });
    expect(cmsOnlyPair.checkoutState).toBe("not_applicable");

    const tel = parseProbeTelemetry(new Headers({
      "cf-placement": "remote-HKG",
      "cf-ray": "a68d9f7afab853ce-CGY",
      "cf-apo-via": "tcache",
      "x-zs-cache": "miss",
      "age": "3200",
      "cache-control": "public, max-age=60, must-revalidate",
      "server-timing": "cfCacheStatus;desc=\"HIT\", cfEdge;dur=117,cfOrigin;dur=0",
    }), 0);
    expect(tel).toMatchObject({
      cfPlacement: "remote-HKG",
      cfRayColo: "CGY",
      cfApoVia: "tcache",
      zsCache: "miss",
      cacheAgeSec: 3200,
      cacheMaxAgeSec: 60,
      cfEdgeMs: 117,
      cfOriginMs: 0,
      redirectHops: 0,
    });

    const inv = parseLiveCheckoutInventory({
      pages: [
        { "Page↕": "Night Cream /checkout-cream1-300off-ctrl · /checkout-cream1-300off", "Stage↕": "In a split test", "Orders · 7d↕": "862", _href: "http://app.amaregroup.ph/admin/brand/zenith/pages/workspace/314" },
        { "Page↕": "Old Ended /checkout-old-ended", "Stage↕": "Switched off", "Orders · 7d↕": "0" },
        { "Page↕": "Draft Deal /checkout-draft-deal", "Stage↕": "Draft", "Orders · 7d↕": "0" },
      ],
    });
    expect(inv.livePaths.has("/checkout-cream1-300off")).toBe(true);
    expect(inv.livePaths.has("/checkout-old-ended")).toBe(false);
    expect(inv.livePaths.has("/checkout-draft-deal")).toBe(false);
    expect(inv.livePaths.has("314")).toBe(false);
    expect(inv.liveItems.map((i) => i.slug)).toEqual(["checkout-cream1-300off", "checkout-cream1-300off-ctrl"]);

    const sync = makeSqliteD1("migrations");
    const health = makeSqliteD1("migrations-watchdog");
    openDbs.push(sync.sqlite, health.sqlite);
    const env = { SYNC_DB: sync.db, HEALTH_DB: health.db } as unknown as WatchdogEnv;
    const liveNow = Date.now();
    const liveFresh = liveNow - 60_000;
    health.sqlite.prepare("INSERT INTO targets(target_id,slug,source,url,kind,interval_s,updated_ms) VALUES('cms:a','a','cms','https://promo.tryzenith.ph/a/','landing_page',1800,?1),('cms:redir','redir','cms','https://promo.tryzenith.ph/redir/','landing_page',1800,?1),('ck:checkout-cream1','checkout-cream1','checkout','https://ck.tryzenith.ph/checkout-cream1','checkout_page',900,?1)").run(liveNow);
    health.sqlite.prepare("INSERT INTO target_health(target_id,checked_ms,verdict,http_status,ttfb_ms,cache_status,summary_json) VALUES('cms:a',?1,'pass',200,150,'HIT',?2),('cms:redir',?1,'pass',200,999,'HIT',?3),('ck:checkout-cream1',?1,'pass',200,45,'',?4)").run(
      liveFresh,
      JSON.stringify({ finalUrl: "https://promo.tryzenith.ph/a/", telemetry: { cacheAgeSec: 3000, cacheMaxAgeSec: 60 } }),
      JSON.stringify({ finalUrl: "https://promo.tryzenith.ph/a/" }),
      JSON.stringify({ finalUrl: "https://ck.tryzenith.ph/checkout-cream1", telemetry: { checkoutApiStatus: 200, checkoutApiTtfbMs: 185 } }),
    );
    const sum = await buildSiteHealthSummary(env);
    expect(sum.performance.cmsMedianTtfbMs).toBe(150);
    expect(sum.performance.redirectedCount).toBe(1);
    expect(sum.performance.cacheStaleCount).toBe(1);
    expect(sum.performance.checkoutMedianShellTtfbMs).toBe(45);
    expect(sum.performance.checkoutMedianApiTtfbMs).toBe(185);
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

    // Quiet hours suppress the digest.
    const qTick = await runInPortalNotificationTick(db, quietNow);
    expect(qTick.digestsCreated).toBe(0);
    expect(qTick.skippedQuietHours).toBeGreaterThanOrEqual(1);

    // Old manual assignments cannot trigger reminders or escalations.
    const aTick = await runInPortalNotificationTick(db, activeNow);
    expect(aTick.digestsCreated).toBe(1);
    expect(sqlite.prepare("SELECT user_id,kind FROM portal_notifications").all()).toEqual([{ user_id: "u1", kind: "digest" }]);

    // Running again deduplicates cleanly
    const dupTick = await runInPortalNotificationTick(db, activeNow);
    expect(dupTick.digestsCreated).toBe(0);

    // Shared snapshot never leaks u1's notifications; personal snapshot includes them
    const sharedSnap = await buildMonitorSnapshot(db, "u1", { scope: "shared", nowMs: activeNow });
    expect(sharedSnap.notifications).toEqual([]);
    const personalSnap = await buildMonitorSnapshot(db, "u1", { scope: "personal", nowMs: activeNow });
    expect(personalSnap.notifications.map(n => n.kind)).toEqual(["digest"]);
    expect(personalSnap.notifications[0].body).toContain("0 shared open asks");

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

  it("keeps a capped Pumble channel partial until the tail and new activity both arrive", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    await putCredential(db, "test-key", "pumble", "api_token", {
      workspaceId: "w", selfUserId: "user", apiKey: "test",
    }, {}, null);
    const pumble = new PumbleConnector(db, "test-key", "https://example.test");
    const ts = Date.now() - 120000;
    let remote = ts;
    const cursors: Array<string | null> = [];
    vi.spyOn(pumble, "apiRequest").mockImplementation(async path => {
      if (path.endsWith("/workspaceUsers")) return { status: 200, data: [] };
      if (path.includes("/messages?")) {
        const cursor = new URL(path, "https://example.test").searchParams.get("cursor");
        cursors.push(cursor);
        const i = cursor ? Number(cursor.slice(1)) + 1 : remote === ts ? 0 : -1;
        return { status: 200, data: {
          messages: [{ id: "m" + i, author: "1", timestampMilli: ts - i * 60000, text: "Hello" }],
          hasMoreBefore: i >= 0 && i < 6,
        } };
      }
      return { status: 200, data: [{ id: "c", name: "launch", lastMessageTimestampMilli: remote }] };
    });
    const sync = () => syncPumbleSource({ db, pumble } as SyncEngineDeps);
    expect((await sync()).status).toBe("partial");
    remote += 60000;
    expect((await sync()).status).toBe("partial");
    expect((await sync()).status).toBe("complete");
    expect(cursors).toEqual([null, "m0", "m1", "m2", "m3", "m4", "m5", null]);
    expect((await buildMonitorSnapshot(db, "u1")).events).toHaveLength(8);
  });

  it("repairs older Pumble threads in batches even when the first thread fails", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    await putCredential(db, "test-key", "pumble", "api_token", {
      workspaceId: "w", selfUserId: "user", apiKey: "test",
    }, {}, null);
    const pumble = new PumbleConnector(db, "test-key", "https://example.test");
    const ts = Date.now() - 10 * 86400_000;
    const now = Date.now() - 60000;
    const askText = "Can we approve the launch banner?";
    const roots = Array.from({ length: 7 }, (_, i) => "m" + i);
    for (const id of roots) {
      sqlite.prepare(`INSERT INTO pumble_messages(id,channel_id,author_id,text,ts,reply_count,last_reply_at,captured_at)
        VALUES (?,'c','1',?,?,1,?,?)`).run(id, askText, ts, ts + 1, new Date(ts).toISOString());
    }
    await upsertOpenAsks(db, roots.map(id => ({ id: "pumble:" + id, source: "pumble", askText, ts: new Date(ts).toISOString() })));
    const attempted: string[] = [];
    vi.spyOn(pumble, "apiRequest").mockImplementation(async path => {
      if (path.endsWith("/workspaceUsers")) return { status: 200, data: [] };
      if (path.endsWith("/repliesV1")) {
        const id = path.split("/").at(-2)!;
        attempted.push(id);
        if (attempted.length === 1) throw new Error("Unavailable");
        return { status: 200, data: [{ id: "r" + id, author: "2", timestampMilli: ts + 1, text: "Approved" }] };
      }
      if (path.includes("/messages?")) return { status: 200, data: [{ id: "new", author: "1", timestampMilli: now, text: "Hi" }] };
      return { status: 200, data: [{ id: "c", name: "launch", lastMessageTimestampMilli: now }] };
    });
    const sync = () => syncPumbleSource({ db, pumble } as SyncEngineDeps);
    await sync();
    expect(attempted).toEqual(roots.slice(0, 5));
    expect((await buildMonitorSnapshot(db, "u1")).sources.find(s => s.source === "pumble")?.status).toBe("partial");
    await sync();
    expect(attempted.slice(5)).toEqual(["m5", "m6", "m0"]);
    expect(sqlite.prepare("SELECT count(*) n FROM open_asks WHERE status='answered'").get()).toEqual({ n: 7 });
    await sync();
    expect(attempted).toHaveLength(8);
    expect((await buildMonitorSnapshot(db, "u1")).sources.find(s => s.source === "pumble")?.status).toBe("complete");
  });

  it("resolves private Amare requests only in the right account, conversation and thread", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const createdAt = new Date(Date.now() - 3600_000).toISOString();
    const lastPostAt = new Date(Date.now() - 60000).toISOString();
    const amare = new AmareWorkConnector(db, "test", "https://example.test", undefined, "u1");
    const question = { id: "q", createdAt, body: "Can we approve the launch banner?", authorName: "Ana", replyCount: 0 };
    const answer = { id: "a", createdAt: lastPostAt, body: "Approved", authorName: "Bea" };
    const roots = [question, { ...question, id: "other", replyCount: 1 }];
    const replies = [answer];
    vi.spyOn(amare, "keepalive").mockResolvedValue({
      webAlive: true, oauthAlive: false, oauthRenewed: false, fullSignInBy: null, daysUntilFullSignIn: null,
    });
    vi.spyOn(amare, "callWebApi").mockImplementation(async path => {
      if (path.endsWith("/conversations")) return { conversations: ["one", "two"].map(id => ({ id, name: "Team", lastPostAt })) };
      if (path.endsWith("/mentions")) return { mentions: [] };
      if (path.endsWith("/one/posts")) return { posts: roots, hasMore: false };
      if (path.endsWith("/two/posts")) return { posts: [{ ...answer, id: "other-conv", threadRootId: "q" }], hasMore: false };
      if (path.endsWith("/other/thread")) return { replies: [{ ...answer, id: "other-thread" }] };
      if (path.endsWith("/q/thread")) return { replies };
      throw new Error(path);
    });
    sqlite.prepare(`INSERT INTO amare_posts(owner_user_id,id,conv_id,author_name,body,created_at,thread_root_id,captured_at)
      VALUES ('u2','a','one','Bea','Approved',?,'q',?)`).run(lastPostAt, lastPostAt);
    const sync = () => syncAmareSource({ db, amare, ownerUserId: "u1" } as SyncEngineDeps);
    const snapshot = () => buildMonitorSnapshot(db, "u1", { scope: "personal" });
    expect((await sync()).status).toBe("complete");
    expect((await snapshot()).answeredAsks.map(a => a.id)).toEqual(["amare:u1:other"]);
    question.replyCount = 1;
    await sync();
    expect((await snapshot()).answeredAsks).toHaveLength(2);
    answer.body = "Not approved";
    await sync();
    expect((await snapshot()).openAsks.map(a => a.id)).toContain("amare:u1:q");
    answer.body = "Approved";
    await sync();
    replies.length = 0;
    expect((await sync()).status).toBe("partial");
    expect((await snapshot()).answeredAsks).toHaveLength(2);
    question.replyCount = 0;
    await sync();
    expect((await snapshot()).openAsks.map(a => a.id)).toEqual(["amare:u1:q"]);
    roots.shift();
    await sync();
    expect((await snapshot()).openAsks).toHaveLength(0);
    expect((await buildMonitorSnapshot(db, "u2", { scope: "personal" })).events).toHaveLength(0);
  });

  it("continues Amare conversations, posts and threads beyond a single run", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const amare = new AmareWorkConnector(db, "test", "https://example.test", undefined, "u1");
    const deps = { db, amare, ownerUserId: "u1" } as SyncEngineDeps;
    const createdAt = new Date(Date.now() - 120000).toISOString();
    const conversations = Array.from({ length: 25 }, (_, i) => ({ id: "c" + i, lastPostAt: createdAt }));
    const roots = Array.from({ length: 16 }, (_, i) => ({ id: "q" + i, body: "Post", replyCount: 1, createdAt }));
    const fetched: string[] = [];
    vi.spyOn(amare, "keepalive").mockResolvedValue({
      webAlive: true, oauthAlive: false, oauthRenewed: false, fullSignInBy: null, daysUntilFullSignIn: null,
    });
    vi.spyOn(amare, "callWebApi").mockImplementation(async path => {
      if (path.endsWith("/conversations")) return { conversations };
      if (path.endsWith("/mentions")) return { mentions: [] };
      if (path.endsWith("/c0/posts")) return { posts: roots, hasMore: false };
      if (path.endsWith("/thread")) {
        const id = path.split("/").at(-2)!;
        fetched.push(id);
        return { replies: [{ id: "r" + id, body: "Reply", createdAt }] };
      }
      if (path.includes("/c1/posts")) {
        const seq = Number(new URL(path, "https://example.test").searchParams.get("before") || 6) - 1;
        return { posts: [{ id: "page" + seq, body: "Page", seq, createdAt }], hasMore: seq > 1 };
      }
      return { posts: [{ id: path.split("/").at(-2), body: "Post", createdAt }], hasMore: false };
    });
    expect((await syncAmareSource(deps)).status).toBe("partial");
    expect(fetched).toHaveLength(15);
    expect((await syncAmareSource(deps)).status).toBe("complete");
    expect(fetched).toEqual(roots.map(root => root.id));
    expect(sqlite.prepare("SELECT count(*) n FROM amare_posts WHERE deleted=0").get()).toEqual({ n: 60 });
    const snapshot = await buildMonitorSnapshot(db, "u1", { scope: "personal" });
    expect(snapshot.sources.find(s => s.source === "amare")).toMatchObject({ status: "complete", expected: 25, fetched: 25 });
  });

  it("resumes workspace Drive listing before reading changes and retries incomplete pages", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const tokens: Array<string | null> = [];
    const queries = new Set<string | null>();
    let incomplete = true;
    const deps = {
      db, composio: {
        async listConnectedAccounts() {
          return { accounts: [{ id: "account", userId: "me", toolkit: "googledrive", status: "ACTIVE" }] };
        },
        async proxyExecute({ endpoint }: { endpoint: string }) {
          const url = new URL(endpoint);
          if (url.pathname.endsWith("/startPageToken")) return { data: { startPageToken: "initial" } };
          const token = url.searchParams.get("pageToken");
          tokens.push(token);
          if (url.pathname.endsWith("/changes")) return { data: { changes: [], newStartPageToken: "next" } };
          queries.add(url.searchParams.get("q"));
          const page = Number(token || 0) + 1;
          if (page === 6 && incomplete) {
            incomplete = false;
            return { data: { files: [], incompleteSearch: true } };
          }
          return { data: { files: [{ id: "f" + page }], nextPageToken: page < 6 ? String(page) : undefined } };
        },
      },
    } as unknown as SyncEngineDeps;
    expect((await syncDriveSource(deps)).status).toBe("partial");
    expect((await syncDriveSource(deps)).status).toBe("partial");
    expect((await syncDriveSource(deps)).status).toBe("complete");
    expect((await syncDriveSource(deps)).status).toBe("complete");
    expect(tokens).toEqual([null, "1", "2", "3", "4", "5", "5", "initial"]);
    expect(queries.size).toBe(1);
    expect(sqlite.prepare("SELECT count(*) n FROM drive_files").get()).toEqual({ n: 6 });
  });

  it("resumes private Gmail with the newest message across pages and keeps Drive changes in order", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const googleDirect = new GoogleDirectConnector(db, "test", undefined, undefined, "u1");
    const deps = { db, googleDirect, ownerUserId: "u1" } as SyncEngineDeps;
    vi.spyOn(googleDirect, "isConnected").mockResolvedValue(true);
    vi.spyOn(googleDirect, "hasDriveAccess").mockResolvedValue(true);
    vi.spyOn(googleDirect, "getProfile").mockResolvedValue({ emailAddress: "u1@example.test" });
    const newest = new Date(Date.now() - 60000).toISOString();
    const older = new Date(Date.now() - 3600_000).toISOString();
    const message = { id: "m1", sender: "A", subject: "Hello", snippet: "Hi", threadId: "t", labels: [], isUnread: true, ts: newest };
    const fetchMail = vi.spyOn(googleDirect, "fetchGmailMessages")
      .mockResolvedValueOnce({ messages: [message], nextPageToken: "resume" })
      .mockResolvedValueOnce({ messages: [{ ...message, id: "m2", ts: older }] });
    expect((await syncGmailSource(deps, "zenith", 1)).status).toBe("partial");
    expect((await syncGmailSource(deps, "zenith", 1)).status).toBe("complete");
    expect(fetchMail.mock.calls[1]).toEqual([fetchMail.mock.calls[0][0], 50, "resume"]);
    expect(sqlite.prepare("SELECT json_extract(cursor_meta_json,'$.newestAt') newest FROM sync_state WHERE source='gmail:u1'").get()).toEqual({ newest });

    const files = Array.from({ length: 125 }, (_, i) => ({ id: "f" + i, name: "Doc " + i, modifiedTime: older }));
    const api = vi.spyOn(googleDirect, "api").mockImplementation(async url => {
      if (url.includes("/startPageToken")) return { startPageToken: "start" };
      if (url.includes("/files?")) return { files };
      return { newStartPageToken: "next", changes: [
        { fileId: "f0", removed: true }, { fileId: "f1", removed: true },
        { file: { ...files[1], name: "Restored", modifiedTime: newest } },
      ] };
    });
    const drive = () => buildMonitorSnapshot(db, "u1", { scope: "personal", query: "source:drive", eventsLimit: 500 });
    expect((await syncDriveSource(deps)).status).toBe("complete");
    expect((await drive()).events).toHaveLength(125);
    await syncDriveSource(deps);
    const snap = await drive();
    expect(snap.events.some(e => e.title === "Doc 0")).toBe(false);
    expect(snap.events.some(e => e.kind === "file_removed" && e.title === "f0")).toBe(true);
    expect(snap.events.some(e => e.title === "Restored")).toBe(true);
    expect((await buildMonitorSnapshot(db, "u2", { scope: "personal" })).events).toHaveLength(0);
    expect((await buildMonitorSnapshot(db, "u1")).events).toHaveLength(0);
    api.mockResolvedValueOnce({ changes: [] });
    expect((await runSyncSources(deps, ["drive"])).drive.status).toBe("error");
    vi.mocked(googleDirect.hasDriveAccess).mockResolvedValue(false);
    vi.mocked(googleDirect.isConnected).mockResolvedValue(false);
    expect((await syncDriveSource(deps)).status).toBe("blocked");
    expect((await syncGmailSource(deps)).status).toBe("blocked");
  });

  it("drains private account batches on the next tick and retries only the missed source", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = Date.parse("2026-12-12T03:00:00+08:00");
    const iso = new Date(now).toISOString();
    for (let i = 0; i < 17; i++) {
      const id = "u" + i;
      sqlite.prepare("INSERT INTO users(id,email,name,password_hash,password_salt,role,created_at) VALUES (?,?,'A','h','s','member',?)")
        .run(id, id + "@example.test", iso);
      sqlite.prepare("INSERT INTO user_credentials(user_id,service,kind,ciphertext,iv,updated_at) VALUES (?,'google_workspace','oauth','x','y',?)")
        .run(id, iso);
    }
    const first = await duePersonalSyncs(db, "google", now);
    expect(first).toHaveLength(15);
    for (const u of first) {
      for (const source of u.sources) {
        sqlite.prepare("INSERT INTO sync_state(source,status,last_sync_at) VALUES (?,'complete',?)").run(source + ":" + u.id, iso);
      }
    }
    sqlite.exec("UPDATE sync_state SET status='partial' WHERE source='gmail:u0'");
    const next = await duePersonalSyncs(db, "google", now + 300000);
    expect(next).toHaveLength(3);
    expect(next.find(u => u.id === "u0")?.sources).toEqual(["gmail"]);
    expect(new Set([...first, ...next].map(u => u.id)).size).toBe(17);
    sqlite.prepare("INSERT INTO sync_run_history(source,scope_owner_id,status,started_at,finished_at) VALUES ('drive','u0','skipped',?,?)")
      .run(iso, new Date(now + 1000).toISOString());
    const snap = await buildMonitorSnapshot(db, "u0", { scope: "personal", nowMs: now + 300000 });
    expect(snap.sources.find(s => s.source === "drive")?.status).toBe("stale");
    expect((await duePersonalSyncs(db, "google", now + 300000)).find(u => u.id === "u0")?.sources.sort()).toEqual(["drive", "gmail"]);
  });

  it("uses the same exact sync deadlines and counts on public and personal health checks", () => {
    const now = Date.parse("2026-12-12T20:00:00+08:00");
    const state = (source: string, age: number) => ({
      source, status: "complete", lastSyncAt: new Date(now - age).toISOString(), newestAt: null,
    });
    const rows = liveSources([
      state("pumble", 420001), state("gmail", 0), state("gmail:u1", 33 * 60000),
      state("drive:u1", -60000), state("drive:u2", 0), { ...state("cms", 0), fetchedCount: 3, expectedCount: 5 },
    ], now);
    expect(rows.filter(row => row.status === "complete").map(row => row.source)).toEqual(["drive"]);
    expect(syncIsCurrent({ ...state("pumble", 420001), ageMinutes: 7, nowMs: now })).toBe(false);
    expect(syncIsCurrent({ ...state("pumble", 420000), ageMinutes: 7, nowMs: now })).toBe(true);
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
    sqlite.prepare(`INSERT INTO sync_state(source,status,last_sync_at,cursor_meta_json) VALUES
      ('monday','partial',?,'{"consecutiveFailures":1}'),('wordpress','error',?,'{"consecutiveFailures":3}'),
      ('cms','complete',?,'{}'),('drive:u1','error',?,'{}')`).run(before, before, new Date(nowMs - 3600000).toISOString(), before);
    expect(await sharedSyncRetries(db, nowMs)).toEqual(new Set(["monday", "cms", "checkout", "klaviyo"]));
  });

  it("retries invalid and unfinished data even when every checkpoint says complete", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const now = Date.parse("2026-12-12T20:00:00+08:00");
    const stamp = new Date(now - 1000).toISOString();
    const insert = sqlite.prepare("INSERT INTO sync_state(source,status,last_sync_at,cursor_meta_json) VALUES (?,'complete',?,?)");
    for (const source of ["pumble", "monday", "cms", "wordpress", "checkout", "klaviyo"]) {
      insert.run(source, stamp, "{}");
    }
    const save = sqlite.prepare("INSERT OR REPLACE INTO source_snapshots(kind,updated_at,payload_json) VALUES (?,?,?)");
    save.run("wordpress_diff", stamp, '{"addedTotal":0}');
    save.run("klaviyo_summary", stamp, '{"emailCampaignsCount":0}');
    save.run("cms_summary", stamp, '{"activeCampaigns":[]}');
    save.run("checkout_diff", stamp, '{"splitDeltas":[]}');
    expect(await sharedSyncRetries(db, now)).toEqual(new Set());
    save.run("cms_summary", stamp, '{"activeCampaigns":[{"slug":"wrong","status":"draft"}]}');
    save.run("checkout_diff", new Date(now).toISOString(), '{"splitDeltas":[]}');
    save.run("wordpress_diff", new Date(now - 33 * 60000).toISOString(), '{"addedTotal":0}');
    save.run("klaviyo_summary", stamp, 'invalid');
    sqlite.exec(`UPDATE sync_state SET cursor_meta_json='{"expectedCount":2,"fetchedCount":1}' WHERE source='monday';
      UPDATE sync_state SET summary_json='null' WHERE source='pumble'`);
    expect((await buildMonitorSnapshot(db, "u1", { nowMs: now })).counts.healthySources).toBe(0);
    expect(await sharedSyncRetries(db, now)).toEqual(new Set(["pumble", "monday", "cms", "checkout", "wordpress", "klaviyo"]));
  });

  it("holds Checkout and Klaviyo baselines until a complete sync can publish changes", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    const stamp = new Date(Date.now() - 3600000).toISOString();
    const latest = new Date(Date.now() - 60000).toISOString();
    const save = sqlite.prepare("INSERT INTO source_snapshots(kind,updated_at,payload_json) VALUES (?,?,?)");
    save.run("checkout_state", stamp, '{"splitTests":[{"Test":"A","Leading":"Blue","Orders":"2"}]}');
    save.run("checkout_diff", stamp, '{"splitDeltas":[]}');
    save.run("klaviyo_summary", stamp, '{"emailCampaignsCount":0}');
    sqlite.prepare("INSERT INTO sync_state(source,status,last_sync_at,cursor_meta_json) VALUES ('klaviyo','complete',?,?)")
      .run(stamp, JSON.stringify({ newestAt: stamp }));
    let complete = false;
    const deps = {
      db,
      checkout: { overview: async () => ({
        complete, pagesCount: 1, offersCount: 0, pagesRows: [{ Page: "A" }], offersRows: [],
        splitTestsCount: 1, splitTests: [{ Test: "A", Leading: "Green", Orders: "12" }],
      }) },
      klaviyo: { syncSummary: async () => ({
        complete, newestAt: latest, emailCampaignsCount: 1, flows: [],
        recentCampaigns: [{ id: "new", name: "Summer", updated: latest }],
      }) },
    } as unknown as SyncEngineDeps;
    const run = () => runSyncSources(deps, ["checkout", "klaviyo"]);
    const partial = await run();
    expect(partial.checkout).toMatchObject({ status: "partial", feedInserted: 0 });
    expect(partial.klaviyo).toMatchObject({ status: "partial", feedInserted: 0 });
    expect(sqlite.prepare("SELECT count(*) n FROM source_snapshots WHERE updated_at=?").get(stamp)?.n).toBe(3);
    complete = true;
    const recovered = await run();
    expect(recovered.checkout).toMatchObject({ status: "complete", feedInserted: 1 });
    expect(recovered.klaviyo).toMatchObject({ status: "complete", feedInserted: 1 });
    expect(sqlite.prepare("SELECT count(*) n FROM change_feed").get()?.n).toBe(2);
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

  it("repairs a malformed CMS baseline and respects an explicitly empty live list", async () => {
    const { sqlite, db } = makeSqliteD1("migrations");
    openDbs.push(sqlite);
    sqlite.prepare(`INSERT INTO source_snapshots(kind,payload_json,updated_at)
      VALUES ('cms_summary','{"activeCampaigns":"invalid","pageVersions":{}}',?)`).run(new Date().toISOString());
    const cms = new ZenithCmsConnector(db, "test", "https://example.test");
    const deps = { db, cms } as SyncEngineDeps;
    const items = [{ slug: "live", status: "published" }, { slug: "pending", status: "draft" }];
    const liveNow: { campaign: string }[] = [];
    vi.spyOn(cms, "rpc").mockImplementation(async (_, params = {}) => {
      const args = params.arguments as { collection?: string };
      const data = params.name === "zenith-studio__getSiteSummary" ? { liveNow } :
        { items: args.collection === "campaigns" ? items : [] };
      return { result: { content: [{ text: JSON.stringify(data) }] } };
    });
    const sync = async () => (await runSyncSources(deps, ["cms"])).cms;
    expect(await sync()).toMatchObject({ status: "complete", activeCampaigns: [] });
    liveNow.push({ campaign: "live" }, { campaign: "pending" });
    expect(await sync()).toMatchObject({ activeCampaigns: [{ slug: "live" }] });
    const monitor = await buildMonitorSnapshot(db, "u1");
    expect(monitor.sources.find(s => s.source === "cms")?.status).toBe("complete");
    expect(monitor.campaigns.filter(c => c.kind === "active").map(c => c.slug)).toEqual(["live"]);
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
    put.run(JSON.stringify({ activeCampaigns: [{ slug: "wrong", status: "draft" }] }), stamp);
    const contradicted = await read();
    expect(contradicted.campaigns).toEqual([]);
    expect(contradicted.sources.find(s => s.source === "cms")?.status).toBe("partial");
    put.run(payload, stamp);
    sqlite.prepare("UPDATE sync_state SET last_sync_at=?").run(new Date(nowMs - 60000).toISOString());
    expect((await read()).sources.find(s => s.source === "cms")?.status).toBe("partial");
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
