import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  getSourceSnapshot, putSourceSnapshot, queryFts, queueEmptyIndexRepair,
  rebuildFtsFromStore, searchRepairPending, upsertFtsDocs,
} from "../src/shared/intelligence.js";

let sqlite: DatabaseSync;
let db: D1Database;
let beforeBatch: (() => void) | undefined;
beforeEach(() => {
  beforeBatch = undefined;
  sqlite = new DatabaseSync(":memory:");
  for (const name of readdirSync("migrations").filter(name => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync("migrations/" + name, "utf8"));
  }
  db = {
    prepare(sql: string) {
      const order = [...sql.matchAll(/\?(\d+)/g)].map(m => Number(m[1]) - 1);
      const stmt = sqlite.prepare(sql.replace(/\?\d+/g, "?"));
      let args: SQLInputValue[] = [];
      return {
        bind(...values: SQLInputValue[]) {
          args = order.map(i => values[i]);
          return this;
        },
        async all() { return { results: stmt.all(...args) }; },
        async first() { return stmt.get(...args) ?? null; },
        async run() { return { meta: stmt.run(...args) }; },
      };
    },
    async batch(statements: D1PreparedStatement[]) {
      beforeBatch?.();
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const stmt of statements) results.push(await stmt.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
});
afterEach(() => sqlite.close());

it("repairs beyond the old caps without clearing a readable index during a failed page", async () => {
  sqlite.exec(`
    INSERT INTO monday_boards(id,name,kind,captured_at) VALUES ('board','Public','public','v1');
    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<6000)
    INSERT INTO monday_items(id,board_id,name,captured_at) SELECT n,'board','Task '||n,'v1' FROM ids;
    INSERT INTO search_docs(doc_key,source,ref_id,title) VALUES ('monday:6000','monday','6000','control');
    CREATE TRIGGER interrupt BEFORE INSERT ON search_docs WHEN new.doc_key='monday:800'
    BEGIN SELECT RAISE(ABORT,'page interrupted'); END;
  `);
  await expect(rebuildFtsFromStore(db)).rejects.toThrow("page interrupted");
  expect(sqlite.prepare("SELECT count(*) n FROM search_fts_v2 WHERE search_fts_v2 MATCH 'control'").get()).toEqual({ n: 1 });
  expect((await getSourceSnapshot<{ status: string }>(db, "fts_rebuild_state"))?.payload.status).toBe("in_progress");
  sqlite.exec("DROP TRIGGER interrupt");
  const result = await rebuildFtsFromStore(db);
  expect(result?.monday).toBe(6000);
  expect(sqlite.prepare("SELECT count(*) n FROM search_fts_v2 WHERE search_fts_v2 MATCH 'Task'").get()).toEqual({ n: 6000 });
});

it("reconciles private keys by owner and honors channel policy changes", async () => {
  sqlite.exec(`
    INSERT INTO gmail_messages(id,owner_user_id,ts,captured_at) VALUES ('same','a','2026-12-01','v1'),('same','b','2026-12-01','v1');
    INSERT INTO pumble_channels(id,name,captured_at) VALUES ('ch','shared','v1');
    INSERT INTO pumble_messages(id,channel_id,text,ts,captured_at) VALUES ('msg','ch','hello',1700000000000,'v1');
  `);
  await rebuildFtsFromStore(db);
  const keys = () => sqlite.prepare("SELECT doc_key FROM search_docs WHERE deleted=0 ORDER BY doc_key").all().map(r => r.doc_key);
  expect(keys()).toEqual(["gmail:a:same", "gmail:b:same", "pumble:msg"]);
  expect(await queryFts(db, "hello", ["pumble"])).toHaveLength(1);
  sqlite.exec("UPDATE pumble_channels SET is_private=1; DELETE FROM gmail_messages WHERE owner_user_id='a'");
  expect(await queryFts(db, "hello", ["pumble"])).toEqual([]);
  await rebuildFtsFromStore(db);
  expect(keys()).toEqual(["gmail:b:same"]);
});

it("indexes every source beyond its former cap and scopes personal results", async () => {
  sqlite.exec(`
    CREATE TEMP TABLE ids AS WITH RECURSIVE seq(n) AS
      (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<2001) SELECT n FROM seq;
    INSERT INTO pumble_channels(id,name,captured_at) VALUES ('ch','shared','v1');
    INSERT INTO pumble_messages(id,channel_id,text,ts,captured_at) SELECT n,'ch','hello',1700000000000,'v1' FROM ids;
    INSERT INTO monday_updates(id,item_id,created_at,captured_at) SELECT n,n,'2026-12-01','v1' FROM ids WHERE n<=501;
    INSERT INTO amare_posts(id,owner_user_id,conv_id,created_at,captured_at) SELECT n,'a','ch','2026-12-01','v1' FROM ids;
    INSERT INTO drive_files(id,owner_user_id,name,captured_at) SELECT n,'b','report','v1' FROM ids WHERE n<=1201;
    INSERT INTO gmail_messages(id,owner_user_id,subject,ts,captured_at)
      SELECT n,owner,'mailbox'||n,'2026-12-01','v1' FROM ids CROSS JOIN
      (SELECT 'a' AS owner UNION ALL SELECT 'b') WHERE n<=801;
  `);
  expect(await rebuildFtsFromStore(db)).toMatchObject({
    pumble: 2001, mondayUpdates: 501, amare: 2001, drive: 1201, gmail: 1602,
  });
  for (const owner of ["a", "b"]) {
    const hits = await queryFts(db, "mailbox801", ["gmail"], 10, owner);
    expect(hits.map(hit => hit.doc_key)).toEqual(["gmail:" + owner + ":801"]);
  }
  expect(await queryFts(db, "report", ["drive"], 10, "a")).toEqual([]);
});

it("queues one repair on an empty index, resumes on a later tick and skips ordinary misses", async () => {
  sqlite.exec("INSERT INTO monday_items(id,board_id,name,captured_at) VALUES ('1','b','Project','v1')");
  expect(await queueEmptyIndexRepair(db)).toBe(true);
  const writes = sqlite.prepare("SELECT total_changes() AS n");
  const queued = writes.get();
  expect(await queueEmptyIndexRepair(db)).toBe(true);
  expect(writes.get()).toEqual(queued);
  expect(await searchRepairPending(db)).toBe(true);
  expect(await rebuildFtsFromStore(db, 1)).toBeNull();
  expect(await queryFts(db, "Project", ["monday"])).toEqual([]);
  expect(await rebuildFtsFromStore(db, 2)).toBeNull();
  expect(await queryFts(db, "Project", ["monday"])).toHaveLength(1);
  expect(await searchRepairPending(db)).toBe(true);
  expect((await rebuildFtsFromStore(db))?.monday).toBe(1);
  expect(await searchRepairPending(db)).toBe(false);
  expect(await queueEmptyIndexRepair(db)).toBe(false);
});

it.each(["lease", "revision"])("rejects a page that lost its %s before commit", async (cause) => {
  sqlite.exec("INSERT INTO monday_items(id,board_id,name,captured_at) VALUES ('1','b','Older','v1')");
  let batches = 0;
  beforeBatch = () => {
    if (++batches !== 3) return;
    sqlite.exec(cause === "lease"
      ? "UPDATE distributed_locks SET holder='replacement'"
      : "UPDATE monday_items SET name='Newer', captured_at='v2'");
  };
  await expect(rebuildFtsFromStore(db)).rejects.toThrow("NOT NULL");
  expect(sqlite.prepare("SELECT * FROM search_docs").all()).toEqual([]);
  expect(await searchRepairPending(db)).toBe(true);
  if (cause === "lease") {
    await expect(rebuildFtsFromStore(db)).rejects.toThrow("already running");
    sqlite.exec("UPDATE distributed_locks SET expires_at_ms=0");
  }
  await rebuildFtsFromStore(db);
  expect(await queryFts(db, cause === "lease" ? "Older" : "Newer", ["monday"])).toHaveLength(1);
});

it("requeues if an already repaired store loses a key before completion", async () => {
  sqlite.exec("INSERT INTO monday_items(id,board_id,name,captured_at) VALUES ('1','b','Project','v1')");
  await rebuildFtsFromStore(db, 2);
  sqlite.exec("DELETE FROM search_docs");
  expect(await rebuildFtsFromStore(db)).toBeNull();
  expect(await searchRepairPending(db)).toBe(true);
  expect((await rebuildFtsFromStore(db))?.monday).toBe(1);
});

it("keeps entries omitted by partial snapshots and prunes against complete ones", async () => {
  const campaign = { id: "campaign1", name: "Launch" };
  await putSourceSnapshot(db, "klaviyo_summary", { complete: true, allCampaigns: [campaign], flows: [] });
  await rebuildFtsFromStore(db);
  await putSourceSnapshot(db, "klaviyo_summary", { complete: false, recentCampaigns: [] });
  await rebuildFtsFromStore(db);
  expect(await queryFts(db, "Launch", ["klaviyo"])).toHaveLength(1);
  await putSourceSnapshot(db, "klaviyo_summary", { complete: true, allCampaigns: [], flows: [] });
  await rebuildFtsFromStore(db);
  expect(await queryFts(db, "Launch", ["klaviyo"])).toEqual([]);
});

it("ranks visible matches per requested source and preserves source order on ties", async () => {
  const entries = [
    ["gmail", "b", "hidden"], ["gmail", "a", "first"], ["gmail", "a", "second"],
    ["gmail", "a", "third"], ["wordpress", "__workspace__", "page"], ["drive", "a", "file"],
  ];
  await upsertFtsDocs(db, entries.map(([source, ownerUserId, refId]) => ({
    docKey: [source, ownerUserId, refId].join(":"), source, ownerUserId, refId,
    container: "", author: "", title: "Zebra", body: "campaign", ts: "2026-01-01",
  })));
  const search = async (query: string, sources?: string[]) =>
    (await queryFts(db, query, sources, 4, "a")).map(hit => hit.ref_id);
  expect(await search("zeb", ["wordpress", "gmail", "gmail"])).toEqual(["page", "first", "second"]);
  expect(await search("zeb missing", ["gmail", "wordpress"])).toEqual(["first", "second", "page"]);
  expect(await search("campaign")).toEqual(["first", "second", "third", "page"]);
  expect(await search("missing", ["wordpress", "gmail"])).toEqual([]);
});

it("keeps legacy index reads and writes scoped to their owner", async () => {
  sqlite.exec("DROP TABLE search_docs; DROP TABLE search_fts_v2");
  expect(await queueEmptyIndexRepair(db)).toBe(false);
  await upsertFtsDocs(db, [{
    docKey: "gmail:a:1", source: "gmail", ownerUserId: "a", refId: "1",
    container: "", author: "", title: "Inbox", body: "legacy", ts: "2026-01-01",
  }]);
  expect(await queryFts(db, "legacy", ["gmail"], 10, "a")).toHaveLength(1);
  expect(await queryFts(db, "legacy", ["gmail"], 10, "b")).toEqual([]);
});

it("skips identical replays while updating content, ownership, links and visibility", async () => {
  sqlite.exec(`
    CREATE TEMP TABLE changes_seen(doc_key TEXT);
    CREATE TEMP TRIGGER track_changes AFTER UPDATE ON search_docs
      BEGIN INSERT INTO changes_seen VALUES (new.doc_key); END;
  `);
  const countUpdates = () => sqlite.prepare("SELECT count(*) n FROM changes_seen").get()?.n;
  const docs = Array.from({ length: 700 }, (_, i) => ({
    docKey: "gmail:a:" + i, source: "gmail", ownerUserId: "a", refId: String(i),
    container: "", author: "", title: "Inbox", body: "original", ts: "2026-01-01", link: "https://example.invalid/a",
  }));
  await upsertFtsDocs(db, docs);
  expect(await upsertFtsDocs(db, docs)).toBe(700);
  expect(countUpdates()).toBe(0);
  await upsertFtsDocs(db, docs.map((doc, i) => i % 10 === 0 ? { ...doc, body: "edited", link: null } : doc));
  expect(countUpdates()).toBe(70);
  const hits = await queryFts(db, "edited", ["gmail"], 100, "a");
  expect(hits).toHaveLength(70);
  expect(hits[0]).toMatchObject({ link: docs[0].link });
  const moved = { ...docs[0], title: "Transfer", ownerUserId: "b", link: "https://example.invalid/b" };
  await upsertFtsDocs(db, [moved]);
  expect(await queryFts(db, "Transfer", ["gmail"], 10, "a")).toEqual([]);
  expect(await queryFts(db, "Transfer", ["gmail"], 10, "b")).toMatchObject([{ link: moved.link }]);
  sqlite.exec("UPDATE search_docs SET deleted=1 WHERE doc_key='gmail:a:0'");
  await upsertFtsDocs(db, [moved]);
  expect(await queryFts(db, "Transfer", ["gmail"], 10, "b")).toHaveLength(1);
});
