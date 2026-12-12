import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect, it } from "vitest";
import { syncCmsSource, syncWordPressSource, type SyncEngineDeps } from "../src/shared/syncEngine.js";

function makeSqliteD1(dir: string): { sqlite: DatabaseSync; db: D1Database } {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    sqlite.exec(readFileSync(`${dir}/${file}`, "utf8"));
  }
  const makeStmt = (sql: string) => {
    const rewritten = sql.replace(/\?(\d+)/g, (_, idx) => `?${idx}`);
    const statement = sqlite.prepare(rewritten.replace(/\?\d+/g, "?"));
    const paramOrder = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]) - 1);
    let rawArgs: SQLInputValue[] = [];
    const ordered = () => (paramOrder.length > 0 ? paramOrder.map((i) => rawArgs[i] ?? null) : rawArgs);
    return {
      bind(...values: SQLInputValue[]) {
        rawArgs = values;
        return this;
      },
      async all() {
        return { results: statement.all(...ordered()) };
      },
      async first() {
        return statement.get(...ordered()) ?? null;
      },
      async run() {
        return { meta: statement.run(...ordered()) };
      },
    };
  };
  const db = {
    prepare(sql: string) {
      return makeStmt(sql);
    },
    async batch(stmts: Array<{ run(): Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
  return { sqlite, db: db as unknown as D1Database };
}

it("repairs stale search results on unchanged WordPress runs and keeps the last complete list on partial runs", async () => {
  const { sqlite, db } = makeSqliteD1("migrations");
  try {
    const page = { id: 1, slug: "one", title: "First", status: "publish", modified: "2026-12-11T12:00:00+08:00" };
    let items = [page];
    const deps = {
      db,
      wp: {
        async status() {
          return { authVerified: true };
        },
        async listContent() {
          return { total: 1, totalPages: 1, items };
        },
      },
    } as unknown as SyncEngineDeps;
    await syncWordPressSource(deps);
    sqlite.exec("INSERT INTO search_docs(doc_key,source,ref_id) VALUES('wordpress:2','wordpress','2')");
    expect((await syncWordPressSource(deps)).status).toBe("complete");
    expect(sqlite.prepare("SELECT ref_id FROM search_docs WHERE deleted=0").all()).toEqual([{ ref_id: "1" }]);
    items = [];
    expect((await syncWordPressSource(deps)).status).toBe("partial");
    expect(
      sqlite
        .prepare("SELECT json_array_length(payload_json) n FROM source_snapshots WHERE kind='wordpress_pages'")
        .get(),
    ).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT COUNT(*) n FROM change_feed WHERE kind='pages_removed'").get()).toEqual({ n: 0 });
  } finally {
    sqlite.close();
  }
});

it("records edits outside the most recent twelve exactly once and preserves the CMS baseline after a partial sync", async () => {
  const { sqlite, db } = makeSqliteD1("migrations");
  try {
    const pages = Array.from({ length: 14 }, (_, i) => ({
      id: String(i),
      slug: "page-" + i,
      status: "published",
      updatedAt: "2026-12-10T01:00:00.000Z",
    }));
    let complete = true;
    const deps = {
      db,
      cms: {
        async syncSummary() {
          return {
            connected: true,
            complete,
            recentPages: pages.slice(0, 12),
            pageVersions: pages,
            publishedPagesList: pages,
            activeCampaigns: [],
            landingPagesCount: pages.length,
            publishedLandingPages: pages.length,
            expectedCount: pages.length,
            fetchedCount: pages.length,
            errors: [],
          };
        },
      },
    } as unknown as SyncEngineDeps;
    await syncCmsSource(deps);
    pages[13].updatedAt = "2026-12-11T01:00:00.000Z";
    complete = false;
    expect((await syncCmsSource(deps)).status).toBe("partial");
    complete = true;
    expect((await syncCmsSource(deps)).feedInserted).toBe(1);
    expect((await syncCmsSource(deps)).feedInserted).toBe(0);
    pages.length = 0;
    await syncCmsSource(deps);
    expect(sqlite.prepare("SELECT COUNT(*) n FROM search_docs WHERE deleted=0").get()).toEqual({ n: 0 });
  } finally {
    sqlite.close();
  }
});
