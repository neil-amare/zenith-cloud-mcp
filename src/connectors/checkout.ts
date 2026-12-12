import { HUMAN_UA, humanPause } from "../shared/human.js";
import { assertSameOriginPath } from "../shared/urlGuard.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import { putCredential, resolveCredentialForActor } from "../shared/vault.js";

export interface CheckoutCreds {
  email: string;
  password: string;
  brand?: string;
  baseUrl?: string;
  cookies?: Array<{
    name: string;
    value: string;
    domain: string;
    path: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: "Strict" | "Lax" | "None";
  }>;
}

export class CheckoutConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly browserBinding: Fetcher | undefined,
    private readonly defaultBaseUrl: string,
    private readonly defaultBrand: string,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly authPortalUrl = "",
  ) {}

  async status() {
    const cred = await resolveCredentialForActor<CheckoutCreds>(this.db, this.vaultKey, "checkout", this.userId, "read");
    const snaps = await this.db
      .prepare("SELECT kind, updated_at FROM checkout_snapshots")
      .all<{ kind: string; updated_at: string }>();
    return {
      configured: Boolean(cred?.data.email && cred?.data.password),
      hasSavedCookies: Boolean(cred?.data.cookies?.length),
      writesEnabled: true,
      brand: cred?.data.brand || this.defaultBrand,
      baseUrl: cred?.data.baseUrl || this.defaultBaseUrl,
      browserRunBound: Boolean(this.browserBinding),
      snapshots: snaps.results,
    };
  }

  async ingestSnapshot(kind: string, payload: unknown) {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO checkout_snapshots (kind, payload_json, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(kind) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
      )
      .bind(kind, JSON.stringify(payload), now)
      .run();
    return { ok: true, kind, updatedAt: now };
  }

  private async getCached(kind: string, maxAgeMs = 1_800_000): Promise<{ payload: unknown; updatedAt: string; fresh: boolean } | null> {
    const row = await this.db
      .prepare("SELECT payload_json, updated_at FROM checkout_snapshots WHERE kind = ?1")
      .bind(kind)
      .first<{ payload_json: string; updated_at: string }>();
    if (!row) return null;
    const age = Date.now() - Date.parse(row.updated_at);
    return { payload: JSON.parse(row.payload_json), updatedAt: row.updated_at, fresh: age < maxAgeMs };
  }

  async runInBrowser<T>(
    fn: (page: import("@cloudflare/playwright").Page, base: string, brand: string) => Promise<T>,
    mode: "read" | "write" = "read",
  ): Promise<T> {
    if (!this.browserBinding) throw new Error("Cloudflare Browser Run binding is not configured");
    const cred = await resolveCredentialForActor<CheckoutCreds>(this.db, this.vaultKey, "checkout", this.userId, mode);
    if (!cred?.data.email || !cred?.data.password) {
      const portal = this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
      throw new Error(
        mode === "write"
          ? `Connect your personal Checkout Admin login at ${portal} to make checkout changes under your own account.`
          : `Checkout credentials are not configured. Save them at ${portal}.`,
      );
    }
    const base = (cred.data.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const brand = cred.data.brand || this.defaultBrand;

    const { launch } = await import("@cloudflare/playwright");
    const browser = await launch(this.browserBinding as never);
    try {
      const context = await browser.newContext({
        viewport: { width: 1366, height: 900 },
        userAgent: HUMAN_UA,
        locale: "en-US",
      });
      if (cred.data.cookies?.length) {
        await context.addCookies(cred.data.cookies);
      }
      const page = await context.newPage();
      await page.goto(`${base}/admin/brand/${brand}/pages/list`, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await humanPause(700, 1200);

      if (page.url().includes("/login") || (await page.locator("input[type=password]").count()) > 0) {
        await page.goto(`${base}/admin/login`, { waitUntil: "domcontentloaded", timeout: 25_000 });
        await humanPause(400, 800);
        await page.fill('input[type="email"], input[name="email"]', cred.data.email);
        await humanPause(250, 500);
        await page.fill('input[type="password"], input[name="password"]', cred.data.password);
        const remember = page.locator('input[type="checkbox"]');
        if ((await remember.count()) > 0) await remember.first().check().catch(() => {});
        await humanPause(250, 500);
        await Promise.all([
          page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 25_000 }).catch(() => {}),
          page.click('button[type="submit"]'),
        ]);
        await humanPause(1200, 2000);
        if (page.url().includes("/login")) {
          throw new Error("Amare checkout login failed on Cloudflare Browser Run");
        }
        const freshCookies = await context.cookies();
        await putCredential(
          this.db,
          this.vaultKey,
          "checkout",
          "password_and_cookies",
          { ...cred.data, cookies: freshCookies },
          { ...cred.meta, cookieCount: freshCookies.length, email: cred.data.email },
          new Date(Date.now() + 360 * 86400_000).toISOString(),
          cred.userId,
        );
      }

      return await fn(page, base, brand);
    } finally {
      await browser.close().catch(() => {});
    }
  }

  private async scrapeTable(page: import("@cloudflare/playwright").Page, url: string) {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await humanPause(1200, 1900);
    const readCurrentPage = () =>
      page.evaluate(() => {
        const table = document.querySelector("main table") || document.querySelector("table");
        const bodyText = document.body?.innerText || "";
        const totalMatch = bodyText.match(/Showing\s+\d+[–-]\d+\s+of\s+([\d,]+)/i);
        const expectedTotal = totalMatch ? Number(totalMatch[1].replace(/,/g, "")) : null;
        const hasNext = Boolean(
          Array.from(document.querySelectorAll("button")).find(
            (b) => !b.disabled && (/goToPage\(/i.test(b.getAttribute("wire:click") || "") || /next page/i.test(b.textContent || "")),
          ),
        );
        if (!table) {
          return { columns: [] as string[], rows: [] as Record<string, string>[], url: location.href, expectedTotal, hasNext };
        }
        const headers = Array.from(table.querySelectorAll("thead th")).map((th) => (th.textContent || "").trim());
        const rows = Array.from(table.querySelectorAll("tbody tr")).map((tr) => {
          const cells = Array.from(tr.querySelectorAll("td")).map((td) => (td.textContent || "").replace(/\s+/g, " ").trim());
          const obj: Record<string, string> = {};
          headers.forEach((h, idx) => { obj[h || `col_${idx}`] = cells[idx] ?? ""; });
          const link = tr.querySelector("a[href]") as HTMLAnchorElement | null;
          if (link?.href) obj._href = link.href;
          return obj;
        });
        return { columns: headers, rows, url: location.href, expectedTotal, hasNext };
      });

    const allRows: Record<string, string>[] = [];
    const seenKeys = new Set<string>();
    let columns: string[] = [];
    let expectedTotal: number | null = null;
    let pagesFetched = 0;
    const maxPages = 20;

    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const snap = await readCurrentPage();
      pagesFetched++;
      if (columns.length === 0) columns = snap.columns;
      if (snap.expectedTotal !== null) expectedTotal = snap.expectedTotal;

      let added = 0;
      for (const r of snap.rows) {
        const key = r._href || JSON.stringify(r);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        allRows.push(r);
        added++;
      }

      if (!snap.hasNext || (expectedTotal !== null && allRows.length >= expectedTotal) || (pageNum > 1 && added === 0)) {
        return {
          columns,
          rows: allRows,
          url: snap.url,
          expectedTotal: expectedTotal ?? allRows.length,
          pagesFetched,
          complete: expectedTotal === null ? !snap.hasNext : allRows.length >= expectedTotal,
        };
      }

      const nextNum = pageNum + 1;
      const nextBtn = page.locator(`button[wire\\:click="goToPage(${nextNum})"], button:has-text("Next page")`).first();
      if ((await nextBtn.count()) === 0) {
        return {
          columns,
          rows: allRows,
          url: snap.url,
          expectedTotal: expectedTotal ?? allRows.length,
          pagesFetched,
          complete: expectedTotal === null || allRows.length >= expectedTotal,
        };
      }
      const prevFirst = snap.rows[0]?._href || JSON.stringify(snap.rows[0] || {});
      await nextBtn.click({ timeout: 10_000 }).catch(() => {});
      // Wait for Livewire table rows to change
      for (let wait = 0; wait < 12; wait++) {
        await page.waitForTimeout(350);
        const curFirst = await page.evaluate(() => {
          const tr = document.querySelector("main table tbody tr, table tbody tr");
          if (!tr) return "";
          const a = tr.querySelector("a[href]") as HTMLAnchorElement | null;
          return a?.href || (tr.textContent || "").trim();
        });
        if (curFirst && curFirst !== prevFirst) break;
      }
    }

    return {
      columns,
      rows: allRows,
      url,
      expectedTotal,
      pagesFetched,
      complete: expectedTotal !== null && allRows.length >= expectedTotal,
    };
  }

  async listPages(refresh = false, search?: string) {
    if (!refresh) {
      const cached = await this.getCached("pages");
      if (cached?.fresh) {
        const data = cached.payload as { columns: string[]; rows: Record<string, string>[] };
        const rows = search ? data.rows.filter((r) => JSON.stringify(r).toLowerCase().includes(search.toLowerCase())) : data.rows;
        return { source: "cache", updatedAt: cached.updatedAt, count: rows.length, columns: data.columns, rows };
      }
    }
    const data = await this.runInBrowser((page, base, brand) =>
      this.scrapeTable(page, `${base}/admin/brand/${brand}/pages/list`),
    );
    await this.ingestSnapshot("pages", data);
    const rows = search ? data.rows.filter((r) => JSON.stringify(r).toLowerCase().includes(search.toLowerCase())) : data.rows;
    return { source: "browser_run_live", count: rows.length, columns: data.columns, rows };
  }

  async listOffers(refresh = false, search?: string) {
    if (!refresh) {
      const cached = await this.getCached("offers");
      if (cached?.fresh) {
        const data = cached.payload as { columns: string[]; rows: Record<string, string>[] };
        const rows = search ? data.rows.filter((r) => JSON.stringify(r).toLowerCase().includes(search.toLowerCase())) : data.rows;
        return { source: "cache", updatedAt: cached.updatedAt, count: rows.length, columns: data.columns, rows };
      }
    }
    const data = await this.runInBrowser((page, base, brand) =>
      this.scrapeTable(page, `${base}/admin/brand/${brand}/offers`),
    );
    await this.ingestSnapshot("offers", data);
    const rows = search ? data.rows.filter((r) => JSON.stringify(r).toLowerCase().includes(search.toLowerCase())) : data.rows;
    return { source: "browser_run_live", count: rows.length, columns: data.columns, rows };
  }

  async listSplitTests(refresh = false) {
    if (!refresh) {
      const cached = await this.getCached("split_tests");
      if (cached?.fresh) {
        const data = cached.payload as { columns: string[]; rows: Record<string, string>[] };
        return { source: "cache", updatedAt: cached.updatedAt, count: data.rows.length, columns: data.columns, rows: data.rows };
      }
    }
    const data = await this.runInBrowser((page, base, brand) =>
      this.scrapeTable(page, `${base}/admin/brand/${brand}/split-tests`),
    );
    await this.ingestSnapshot("split_tests", data);
    return { source: "browser_run_live", count: data.rows.length, columns: data.columns, rows: data.rows };
  }

  async pageDetail(pathQuery: string) {
    return this.runInBrowser(async (page, base, brand) => {
      const table = await this.scrapeTable(page, `${base}/admin/brand/${brand}/pages/list`);
      const needle = pathQuery.replace(/^\/+/, "").toLowerCase();
      const hit = table.rows.find((r) => JSON.stringify(r).toLowerCase().includes(needle));
      if (!hit?._href) return { found: false, path: pathQuery };
      await page.goto(hit._href, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await humanPause(1200, 1800);
      const detail = await page.evaluate(() => ({
        url: location.href,
        title: document.title,
        headings: Array.from(document.querySelectorAll("h1,h2,h3")).map((el) => (el.textContent || "").trim()).filter(Boolean).slice(0, 15),
        buttons: Array.from(document.querySelectorAll("button")).map((b) => (b.textContent || "").trim()).filter(Boolean).slice(0, 30),
        offers: Array.from(document.querySelectorAll(".kx-orow2, [wire\\:click*=removeOffer]")).map((el) => (el.textContent || "").replace(/\s+/g, " ").trim()),
        textSnippet: (document.body?.innerText || "").slice(0, 4000),
      }));
      return { found: true, row: hit, detail };
    });
  }

  async browserAction(args: { urlPath?: string; steps: Array<{ action: "goto" | "click" | "fill" | "select" | "wait" | "press" | "text" | "eval"; selector?: string; value?: string; ms?: number; script?: string }> }) {
    // Validate origin before spinning up Browser Run
    const defaultOrigin = new URL(this.defaultBaseUrl).origin;
    if (args.urlPath && args.urlPath.startsWith("http")) {
      const u = new URL(args.urlPath);
      if (u.origin !== defaultOrigin) throw new Error(`Blocked cross-origin checkout URL: ${u.origin}`);
    }
    for (const step of args.steps) {
      if (step.action === "goto" && step.value) {
        const u = new URL(step.value, this.defaultBaseUrl);
        if (u.origin !== defaultOrigin) throw new Error(`Blocked cross-origin checkout goto: ${u.origin}`);
      }
    }
    return this.runInBrowser(async (page, base, brand) => {
      if (args.urlPath) {
        const target = args.urlPath.startsWith("http")
          ? (() => {
              const u = new URL(args.urlPath);
              if (u.origin !== new URL(base).origin) throw new Error(`Blocked cross-origin checkout URL: ${u.origin}`);
              return u.toString();
            })()
          : assertSameOriginPath(base, `/admin/brand/${brand}/${args.urlPath.replace(/^\/+/, "")}`);
        await page.goto(target, { waitUntil: "domcontentloaded", timeout: 25_000 });
        await humanPause(700, 1200);
      }
      const results: unknown[] = [];
      for (const step of args.steps) {
        if (step.action === "goto" && step.value) {
          const u = new URL(step.value, base);
          if (u.origin !== new URL(base).origin) throw new Error(`Blocked cross-origin checkout goto: ${u.origin}`);
          await page.goto(u.toString(), { waitUntil: "domcontentloaded", timeout: 25_000 });
          await humanPause(700, 1200);
          results.push({ action: "goto", url: page.url() });
        } else if (step.action === "click" && step.selector) {
          await humanPause(200, 450);
          await page.locator(step.selector).first().click({ timeout: 15_000 });
          await humanPause(600, 1100);
          results.push({ action: "click", selector: step.selector, url: page.url() });
        } else if (step.action === "fill" && step.selector) {
          await humanPause(180, 400);
          await page.locator(step.selector).first().fill(step.value ?? "", { timeout: 15_000 });
          results.push({ action: "fill", selector: step.selector });
        } else if (step.action === "select" && step.selector && step.value !== undefined) {
          await page.locator(step.selector).first().selectOption(step.value, { timeout: 15_000 });
          results.push({ action: "select", selector: step.selector, value: step.value });
        } else if (step.action === "press" && step.selector && step.value) {
          await page.locator(step.selector).first().press(step.value, { timeout: 15_000 });
          results.push({ action: "press", selector: step.selector, key: step.value });
        } else if (step.action === "wait") {
          await humanPause(step.ms ?? 1000, (step.ms ?? 1000) + 300);
          results.push({ action: "wait", ms: step.ms ?? 1000 });
        } else if (step.action === "text") {
          const t = step.selector
            ? await page.locator(step.selector).first().innerText({ timeout: 10_000 })
            : await page.evaluate(() => (document.body?.innerText || "").slice(0, 6000));
          results.push({ action: "text", text: t });
        } else if (step.action === "eval" && step.script) {
          const val = await page.evaluate((code) => new Function(code)(), step.script);
          results.push({ action: "eval", result: val });
        }
      }
      return { finalUrl: page.url(), title: await page.title(), results };
    });
  }

  async overview(refresh = false) {
    if (refresh) {
      const scraped = await this.runInBrowser(async (page, base, brand) => {
        const pages = await this.scrapeTable(page, `${base}/admin/brand/${brand}/pages/list`);
        const offers = await this.scrapeTable(page, `${base}/admin/brand/${brand}/offers`);
        const splitTests = await this.scrapeTable(page, `${base}/admin/brand/${brand}/split-tests`);
        return { pages, offers, splitTests };
      });
      await Promise.all([
        this.ingestSnapshot("pages", scraped.pages),
        this.ingestSnapshot("offers", scraped.offers),
        this.ingestSnapshot("split_tests", scraped.splitTests),
      ]);
      return {
        brand: this.defaultBrand,
        pagesCount: scraped.pages.rows.length,
        pagesExpected: scraped.pages.expectedTotal,
        pagesComplete: scraped.pages.complete,
        offersCount: scraped.offers.rows.length,
        offersExpected: scraped.offers.expectedTotal,
        offersComplete: scraped.offers.complete,
        splitTestsCount: scraped.splitTests.rows.length,
        splitTestsExpected: scraped.splitTests.expectedTotal,
        pagesFetched: (scraped.pages.pagesFetched || 1) + (scraped.offers.pagesFetched || 1) + (scraped.splitTests.pagesFetched || 1),
        complete: Boolean(scraped.pages.complete && scraped.offers.complete && scraped.splitTests.complete),
        pagesRows: scraped.pages.rows,
        offersRows: scraped.offers.rows,
        splitTests: scraped.splitTests.rows,
        pagesSource: "browser_run_live",
        offersSource: "browser_run_live",
        splitTestsSource: "browser_run_live",
      };
    }
    // Read cached snapshots directly without spinning up 3 parallel browser sessions
    const [pagesSnap, offersSnap, splitsSnap] = await Promise.all([
      this.getCached("pages", Number.MAX_SAFE_INTEGER),
      this.getCached("offers", Number.MAX_SAFE_INTEGER),
      this.getCached("split_tests", Number.MAX_SAFE_INTEGER),
    ]);
    const pData = (pagesSnap?.payload || { rows: [] }) as { rows?: Record<string, string>[]; expectedTotal?: number; complete?: boolean };
    const oData = (offersSnap?.payload || { rows: [] }) as { rows?: Record<string, string>[]; expectedTotal?: number; complete?: boolean };
    const sData = (splitsSnap?.payload || { rows: [] }) as { rows?: Record<string, string>[]; expectedTotal?: number; complete?: boolean };
    const updatedAt = [pagesSnap?.updatedAt, offersSnap?.updatedAt, splitsSnap?.updatedAt].filter(Boolean).sort().at(-1) || null;
    return {
      brand: this.defaultBrand,
      pagesCount: pData.rows?.length ?? 0,
      pagesExpected: pData.expectedTotal ?? null,
      pagesComplete: pData.complete ?? false,
      offersCount: oData.rows?.length ?? 0,
      offersExpected: oData.expectedTotal ?? null,
      offersComplete: oData.complete ?? false,
      splitTestsCount: sData.rows?.length ?? 0,
      splitTestsExpected: sData.expectedTotal ?? null,
      pagesFetched: 0,
      complete: Boolean(pagesSnap && offersSnap && splitsSnap && pData.complete !== false && oData.complete !== false),
      updatedAt,
      pagesRows: pData.rows || [],
      offersRows: oData.rows || [],
      splitTests: sData.rows || [],
      pagesSource: pagesSnap ? "cache" : "empty",
      offersSource: offersSnap ? "cache" : "empty",
      splitTestsSource: splitsSnap ? "cache" : "empty",
    };
  }
}

