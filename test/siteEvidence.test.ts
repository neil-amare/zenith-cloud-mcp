import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  groupSamples,
  incidentPage,
  safeCheckout,
  checkoutKey,
  readPageEvidence,
  recordReview,
  latestReviews,
  applyReview,
} from "../src/watchdog/evidence.js";
import { inspectOffer } from "../src/auth/siteChecks.js";
import type { MigrationPairView } from "../src/watchdog/types.js";

it("separates Manila days, cache states, failures and redirects", () => {
  const url = "https://promo.tryzenith.ph/test/";
  const probe = {
    checked_ms: Date.parse("2026-12-12T00:01:00+08:00"),
    ttfb_ms: 50,
    cache_status: "HIT",
    verdict: "pass",
    final_url: url,
  };
  const r = groupSamples(
    [
      probe,
      { ...probe, ttfb_ms: 100 },
      { ...probe, cache_status: "MISS" },
      { ...probe, checked_ms: probe.checked_ms - 120000 },
      { ...probe, final_url: url + "new" },
      { ...probe, verdict: "fail" },
    ],
    url,
  );
  expect(r.days).toEqual([
    { dayPh: "2026-12-12", cache: "HIT", count: 2, medianMs: 75 },
    { dayPh: "2026-12-12", cache: "MISS", count: 1, medianMs: 50 },
    { dayPh: "2026-12-11", cache: "HIT", count: 1, medianMs: 50 },
  ]);
  expect(r.excluded).toBe(2);
});

it("checks the whole peso price and quantity on the confirmed host", () => {
  const expected = { offer: "Hair serum", price: 1000, quantity: 2, currency: "PHP" as const };
  expect(inspectOffer("Hair serum PHP 1,000.00 Qty 2", expected)).toEqual({
    offerVisible: true,
    priceVisible: true,
    quantityVisible: true,
  });
  expect(inspectOffer("Other PHP 10,000.00 Qty 20", expected)).toEqual({
    offerVisible: false,
    priceVisible: false,
    quantityVisible: false,
  });
  expect(safeCheckout("https://ck.tryzenith.ph/checkout-1?offer=2")?.pathname).toBe("/checkout-1");
  expect(safeCheckout("https://other.example/checkout-1")).toBeNull();
});

it("pages incidents and requires fresh browser checks for both devices and a new post-switch result", async () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    for (const name of readdirSync("migrations-watchdog")
      .filter((n) => n.endsWith(".sql"))
      .sort()) {
      sqlite.exec(readFileSync("migrations-watchdog/" + name, "utf8"));
    }
    const db = {
      prepare(sql: string) {
        const indexes: number[] = [];
        const stmt = sqlite.prepare(
          sql.replace(/\?(\d+)/g, (_, index) => {
            indexes.push(Number(index) - 1);
            return "?";
          }),
        );
        let args: Array<string | number | null> = [];
        return {
          bind(...values: Array<string | number | null>) {
            args = indexes.map((i) => values[i]);
            return this;
          },
          async all() {
            return { results: stmt.all(...args) };
          },
          async first() {
            return stmt.get(...args) ?? null;
          },
          async run() {
            return { meta: stmt.run(...args) };
          },
        };
      },
    } as unknown as D1Database;
    const insert = sqlite.prepare(
      "INSERT INTO incidents(incident_id, fingerprint, target_id, check_code, opened_ms, last_seen_ms) VALUES(?,?, 'cms:x','slow',?,?)",
    );
    for (let i = 0; i < 51; i++) insert.run(String(i), String(i), Date.now(), Date.now());
    const page = await incidentPage(db, false, 50);
    expect(page.total).toBe(51);
    expect(page.incidents).toHaveLength(1);
    const now = Date.now();
    const href = "https://ck.tryzenith.ph/a?offer=3";
    const url = "https://promo.tryzenith.ph/x/";
    sqlite
      .prepare("INSERT INTO targets(target_id,slug,source,url,updated_ms) VALUES('cms:x','x','cms',?,?)")
      .run(url, now);
    sqlite
      .prepare("INSERT INTO target_health(target_id,checked_ms,verdict,summary_json) VALUES('cms:x',?,'pass',?)")
      .run(now, JSON.stringify({ checkoutLinks: [href] }));
    sqlite
      .prepare(
        "INSERT INTO migration_pairs(pair_id,slug,wp_url,cms_url,cms_target_id,updated_ms) VALUES('pair:x','x','wp',?,'cms:x',?)",
      )
      .run(url, now);
    const pair = {
      pairId: "pair:x",
      slug: "x",
      wpUrl: "wp",
      cmsUrl: url,
      stage: "mapped",
      reviewEligible: true,
      trackingState: "match",
      checkoutState: "match",
      cmsCheckoutLinks: 1,
    } as MigrationPairView;
    const note = "Confirmed test offer";
    expect(await recordReview(db, pair, "approved", note, "reviewer", 0)).toBe(false);
    for (const device of ["desktop", "mobile"]) {
      const report = {
        linkKey: await checkoutKey(href),
        expected: { offer: "a" },
        device,
        status: 200,
        formVisible: true,
        priceVisible: true,
        quantityVisible: true,
        offerVisible: true,
        redirected: false,
      };
      sqlite
        .prepare("INSERT INTO browser_checks(target_id,checked_ms,device,report_json) VALUES ('cms:x',?,?,?)")
        .run(now, device, JSON.stringify(report));
    }
    expect((await readPageEvidence(db, "cms:x"))?.browser.length).toBe(2);
    expect(await recordReview(db, pair, "approved", note, "reviewer", 0)).toBe(true);
    const current = async () => applyReview(pair, (await latestReviews(db)).get(pair.pairId), Date.now());
    const approved = await current();
    expect(approved.stage).toBe("ready");
    const changeLinks = sqlite.prepare("UPDATE target_health SET summary_json=?");
    changeLinks.run(JSON.stringify({ checkoutLinks: [href + "0"] }));
    expect((await current()).stage).toBe("mapped");
    expect(await recordReview(db, approved, "switched", note, "reviewer", 1)).toBe(false);
    changeLinks.run(JSON.stringify({ checkoutLinks: [href] }));
    expect(applyReview(pair, (await latestReviews(db)).get(pair.pairId), now + 86400001).stage).toBe("mapped");
    expect(await recordReview(db, approved, "switched", note, "reviewer", 0)).toBe(false);
    expect(await recordReview(db, approved, "switched", note, "reviewer", 1)).toBe(true);
    const switched = await current();
    expect(await recordReview(db, switched, "verified", note, "reviewer", 2)).toBe(false);
    sqlite.prepare("UPDATE target_health SET checked_ms=?").run(Date.now() + 1000);
    expect(await recordReview(db, switched, "verified", note, "reviewer", 2)).toBe(true);
    expect((await current()).stage).toBe("verified");
  } finally {
    sqlite.close();
  }
});
it("matches the selected bundle and ignores crossed out prices, discounts and shipping", () => {
  const offer = { offer: "Buy 2 Get 1 Free", price: 1498, quantity: 3, currency: "PHP" as const };
  const selected = "SELECTED Buy 2 Get 1 Free + ₱300 OFF SAVE ₱1,199.00 ORIGINAL PRICE: ₱2697 ₱1,498 FREE Shipping";
  expect(inspectOffer(selected, offer)).toEqual({ offerVisible: true, priceVisible: true, quantityVisible: true });
  for (const price of [300, 1199, 2697]) expect(inspectOffer(selected, { ...offer, price }).priceVisible).toBe(false);
  expect(inspectOffer("SELECTED Starter Pack ₱899", offer)).toEqual({
    offerVisible: false, priceVisible: false, quantityVisible: false,
  });
});
