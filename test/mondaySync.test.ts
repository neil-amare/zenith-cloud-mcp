import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractDoneLabelsFromSettings,
  extractSubitemBoardIds,
  MondayConnector,
  normalizeBoardColumns,
} from "../src/connectors/monday.js";
import { syncMondaySource, type SyncEngineDeps } from "../src/shared/syncEngine.js";
import { buildMonitorSnapshot } from "../src/auth/monitorData.js";
import { reconcileMondayAsks, upsertOpenAsks } from "../src/shared/intelligence.js";
import { putCredential } from "../src/shared/vault.js";

function makeMigratedD1(): { sqlite: DatabaseSync; db: D1Database } {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").filter((n) => n.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(`migrations/${file}`, "utf8"));
  }
  const makeStmt = (sql: string) => {
    const statement = sqlite.prepare(sql.replace(/\?\d+/g, "?"));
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

describe("Monday status doneLabels, subitem discovery, discrepancy detection, and retirement guards", () => {
  const openDbs: DatabaseSync[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    while (openDbs.length) openDbs.pop()?.close();
  });

  it("groups reconciliation reads and preserves comments on incomplete cards", async () => {
    const { sqlite, db } = makeMigratedD1();
    openDbs.push(sqlite);
    const now = new Date().toISOString();
    for (let id = 1; id <= 102; id++) {
      sqlite.prepare("INSERT INTO monday_items(id,board_id,name,updated_at,captured_at) VALUES (?,'board','task',?,?)").run(String(id), now, now);
      sqlite.prepare("INSERT INTO monday_updates(id,item_id,created_at,captured_at) VALUES (?,?,?,?)").run("old" + id, String(id), now, now);
    }
    const connector = new MondayConnector(db, "test-key", "https://example.test");
    vi.spyOn(connector, "graphql").mockImplementation(async (_, vars) => {
      const items = (vars?.ids as string[]).map(id => {
        if (id === "1") return { id };
        if (id === "2") return { id, updates: Array.from({ length: 25 }, () => ({})) };
        return { id, updates: [] };
      });
      return { status: 200, data: { data: { items } } };
    });
    const prepare = vi.spyOn(db, "prepare");
    const result = await connector.syncRecentUpdates();
    expect(result.errors).toHaveLength(2);
    expect(sqlite.prepare("SELECT id FROM monday_updates ORDER BY id").all()).toEqual([{ id: "old1" }, { id: "old2" }]);
    expect(prepare.mock.calls.filter(([sql]) => sql.includes("FROM monday_updates WHERE item_id"))).toHaveLength(1);
  });

  it("fetches additional comment pages only for full cards and reconciles after the final page", async () => {
    const { sqlite, db } = makeMigratedD1();
    openDbs.push(sqlite);
    const now = new Date().toISOString();
    sqlite.prepare("INSERT INTO monday_items(id,board_id,name,updated_at,captured_at) VALUES ('1','b','task',?,?),('2','b','empty',?,?)")
      .run(now, now, now, now);
    sqlite.prepare("INSERT INTO monday_updates(id,item_id,created_at,captured_at) VALUES ('deleted','1',?,?)").run(now, now);
    const connector = new MondayConnector(db, "test-key", "https://example.test");
    const graphql = vi.spyOn(connector, "graphql").mockImplementation(async (_, vars) => {
      const items = (vars?.ids as string[]).map(id => ({
        id, updates: id === "2" ? [] : Array.from({ length: vars?.page === 1 ? 25 : 1 }, (_, i) =>
          ({ id: `${vars?.page}-${i}`, text_body: "Comment", created_at: now, replies: [] })),
      }));
      return { status: 200, data: { data: { items } } };
    });
    expect(await connector.syncRecentUpdates()).toMatchObject({ itemsChecked: 2, updatesSaved: 26, errors: [] });
    expect(graphql.mock.calls[1][1]).toMatchObject({ ids: ["1"], page: 2 });
    expect(sqlite.prepare("SELECT count(*) n FROM monday_updates").get()).toEqual({ n: 26 });
    expect(sqlite.prepare("SELECT id FROM monday_updates WHERE id='2-0'").get()).toEqual({ id: "2-0" });
  });

  it("follows the actual Monday discussion and drops revoked comments from the Monitor", async () => {
    const { sqlite, db } = makeMigratedD1();
    openDbs.push(sqlite);
    const now = new Date().toISOString();
    const created = new Date(Date.now() - 60000).toISOString();
    sqlite.prepare("INSERT INTO monday_boards(id,name,kind,state,captured_at) VALUES ('b','Board','public','active',?)").run(now);
    sqlite.prepare("INSERT INTO monday_items(id,board_id,name,updated_at,captured_at) VALUES ('1','b','Launch',?,?)").run(now, now);
    const connector = new MondayConnector(db, "test-key", "https://example.test");
    const askText = "Can we approve the launch banner?";
    const replies = [{ id: "r", text_body: "Approved", created_at: now, creator: { name: "Bea" } }];
    const updates = ["one", "two"].map(id => ({
      id, text_body: askText, created_at: created, creator: { name: "Ana" }, replies: id === "one" ? replies : [],
    }));
    vi.spyOn(connector, "graphql").mockResolvedValue({ status: 200, data: { data: { items: [
      { id: "1", name: "Launch", board: { id: "b" }, updates },
    ] } } });
    await upsertOpenAsks(db, updates.map(u => ({ id: "monday:" + u.id, source: "monday", askText, ts: created })));
    const sync = async () => reconcileMondayAsks(db, (await connector.syncRecentUpdates()).completeIds);
    await sync();
    sqlite.prepare("INSERT INTO change_feed(ts,source,kind,ref_id,dedupe_key) VALUES (?,'monday','comment','1','monday_update:one')").run(created);
    const snap = await buildMonitorSnapshot(db, "me");
    expect(snap.answeredAsks.map(a => a.id)).toEqual(["monday:one"]);
    expect(snap.openAsks.map(a => a.id)).toEqual(["monday:two"]);
    expect(snap.events).toHaveLength(1);
    expect(sqlite.prepare("SELECT parent_update_id FROM monday_updates WHERE id='r'").get()).toEqual({ parent_update_id: "one" });
    vi.mocked(connector.graphql).mockResolvedValueOnce({ status: 200, data: { data: { items: [
      { id: "1", updates: [{ ...updates[0], replies: null }] },
    ] } } });
    await sync();
    expect((await buildMonitorSnapshot(db, "me")).answeredAsks.map(a => a.id)).toEqual(["monday:one"]);
    replies.length = 0;
    await sync();
    expect((await buildMonitorSnapshot(db, "me")).openAsks).toHaveLength(2);
    sqlite.exec("UPDATE monday_boards SET kind='private'");
    const revoked = await buildMonitorSnapshot(db, "me");
    expect(revoked.events).toHaveLength(0);
    expect(revoked.openAsks).toHaveLength(0);
  });

  it("extracts doneLabels from status settings_str and skips absent metadata", () => {
    const done = extractDoneLabelsFromSettings(JSON.stringify({
      done_colors: [1, 5, 99],
      labels: { "0": "Working on it", "1": "Updated", "5": "Published Website", "2": "Stuck" },
    }));
    expect(done).toEqual(["Updated", "Published Website"]);
    expect(extractDoneLabelsFromSettings("{}")).toBeUndefined();
    expect(extractDoneLabelsFromSettings("not-json")).toBeUndefined();
    expect(extractDoneLabelsFromSettings(null)).toBeUndefined();

    const cols = normalizeBoardColumns([
      { id: "status", title: "Status", type: "status", settings_str: JSON.stringify({ done_colors: [1], labels: { "1": "Updated", "0": "To-Do" } }) },
      { id: "prio", title: "Priority", type: "status", settings_str: JSON.stringify({ labels: { "0": "High" } }) },
      { id: "sub", title: "Subitems", type: "subtasks", settings_str: JSON.stringify({ boardIds: [5030774999] }) },
    ]);
    expect(cols).toEqual([
      { id: "status", title: "Status", type: "status", doneLabels: ["Updated"] },
      { id: "prio", title: "Priority", type: "status" },
      { id: "sub", title: "Subitems", type: "subtasks" },
    ]);
    expect(extractSubitemBoardIds([
      { id: "sub", title: "Subitems", type: "subtasks", settings_str: JSON.stringify({ boardIds: [5030774999, "5030775000"] }) },
    ])).toEqual(["5030774999", "5030775000"]);
  });

  it("discovers linked subitem boards, persists doneLabels, and reconciles rolled-up parent items_count cleanly", async () => {
    const { sqlite, db } = makeMigratedD1();
    openDbs.push(sqlite);
    await putCredential(db, "test-key", "monday", "api_token", { apiToken: "tok_1" }, {}, null);
    const connector = new MondayConnector(db, "test-key", "https://tryzenith.monday.com");

    vi.spyOn(connector, "graphql").mockImplementation(async (query: string, vars?: Record<string, unknown>) => {
      if (query.includes("boards(limit: 50")) {
        return { status: 200, data: { data: { boards: [{ id: "5030774165", name: "Campaign Execution Board", state: "active", board_kind: "share", workspace_id: "101" }] } } };
      }
      const bid = String((vars?.ids as string[] | undefined)?.[0] || "");
      if (bid === "5030774165") {
        return {
          status: 200,
          data: {
            data: {
              boards: [{
                id: "5030774165",
                name: "Campaign Execution Board",
                state: "active",
                board_kind: "share",
                workspace_id: "101",
                items_count: 3,
                groups: [{ id: "g1", title: "Active", color: "#00c875" }],
                columns: [
                  { id: "status", title: "Status", type: "status", settings_str: JSON.stringify({ done_colors: [1], labels: { "1": "Updated", "2": "Working" } }) },
                  { id: "subtasks_mkpsr9vr", title: "Subitems", type: "subtasks", settings_str: JSON.stringify({ boardIds: [5030774999] }) },
                ],
                items_page: {
                  cursor: null,
                  items: [
                    { id: "p1", name: "12.12 Campaign", state: "active", updated_at: "2026-12-12T10:00:00Z", group: { id: "g1", title: "Active" }, column_values: [{ id: "status", text: "Updated", type: "status", value: "{}" }] },
                  ],
                },
              }],
            },
          },
        };
      }
      if (bid === "5030774999") {
        return {
          status: 200,
          data: {
            data: {
              boards: [{
                id: "5030774999",
                name: "Subitems of Campaign Execution Board",
                state: "active",
                board_kind: "share",
                workspace_id: "101",
                items_count: 2,
                groups: [{ id: "sg", title: "Subitems", color: "#ccc" }],
                columns: [{ id: "status", title: "Status", type: "status", settings_str: JSON.stringify({ done_colors: [1], labels: { "1": "Done" } }) }],
                items_page: {
                  cursor: null,
                  items: [
                    { id: "s1", name: "Sub 1", state: "active", parent_item: { id: "p1" }, updated_at: "2026-12-12T10:01:00Z", group: { id: "sg", title: "Subitems" }, column_values: [] },
                    { id: "s2", name: "Sub 2", state: "archived", parent_item: { id: "p1" }, updated_at: "2026-12-12T10:02:00Z", group: { id: "sg", title: "Subitems" }, column_values: [] },
                  ],
                },
              }],
            },
          },
        };
      }
      return { status: 200, data: { data: { boards: [] } } };
    });

    const res = await connector.syncLive();
    expect(res.complete).toBe(true);
    expect(res.boardsPolled).toBe(2);
    expect(res.fetchedCount).toBe(3);
    if (!("activeCount" in res)) throw new Error("Expected live sync result");
    expect(res.activeCount).toBe(2);
    expect(res.archivedCount).toBe(1);
    expect(res.countDiscrepancies).toEqual([]);

    const parentBoard = sqlite.prepare("SELECT workspace_id, columns_json FROM monday_boards WHERE id = '5030774165'").get() as { workspace_id: string; columns_json: string };
    expect(parentBoard.workspace_id).toBe("101");
    const storedCols = JSON.parse(parentBoard.columns_json) as Array<{ id: string; doneLabels?: string[] }>;
    expect(storedCols.find((c) => c.id === "status")?.doneLabels).toEqual(["Updated"]);

    const archivedRow = sqlite.prepare("SELECT archived, deleted FROM monday_items WHERE id = 's2'").get() as { archived: number; deleted: number };
    expect(archivedRow).toEqual({ archived: 1, deleted: 0 });
  });

  it("follows nested items on the same board and keeps an extra unlinked row on a linked board", async () => {
    const { sqlite, db } = makeMigratedD1();
    openDbs.push(sqlite);
    await putCredential(db, "test-key", "monday", "api_token", { apiToken: "tok_1" }, {}, null);
    const connector = new MondayConnector(db, "test-key", "https://tryzenith.monday.com");
    const child = { id: "c", board: { id: "10" }, parent_item: { id: "p" } };
    const grandchild = {
      id: "g", board: { id: "10" }, parent_item: { id: "c" },
      column_values: [
        { id: "status", type: "status", text: "", value: JSON.stringify({ index: 0 }) },
        { id: "person", type: "people", text: "", value: JSON.stringify({ personsAndTeams: [] }) },
      ],
    };
    const root = {
      id: "10", name: "Campaigns", board_kind: "share", items_count: 3,
      columns: [{ type: "subtasks", settings_str: JSON.stringify({ boardIds: [10, 20] }) }],
      items_page: { items: [{ id: "p" }] },
    };
    const linked = {
      id: "20", name: "Subitems of Campaigns", board_kind: "share", items_count: 1,
      items_page: { items: [{ id: "s", parent_item: { id: "p" } }, { id: "unlinked" }] },
    };
    let missing = false;
    vi.spyOn(connector, "graphql").mockImplementation(async (query, vars) => {
      if (query.includes("columns { id title type settings_str }") && !query.includes("items_page")) {
        const status = { id: "status", title: "Status", type: "status", settings_str: JSON.stringify({ labels: { 0: "In Progress" } }) };
        return { status: 200, data: { data: { boards: [{ ...root, columns: [...root.columns, status] }] } } };
      }
      if (query.includes("subitems {")) {
        expect(vars?.ids).toEqual(["p"]);
        const items = missing ? [] : [{ id: "p", subitems: [child, grandchild, child] }];
        return { status: 200, data: { data: { items } } };
      }
      const boards = query.includes("boards(limit: 50") || (vars?.ids as string[])[0] === "10" ? [root] : [linked];
      return { status: 200, data: { data: { boards } } };
    });
    const result = await connector.syncLive();
    expect(result).toMatchObject({ complete: true, reportedItemsCount: 4, fetchedCount: 5, countDiscrepancies: [] });
    expect(result.boardCoverage?.[1]).toMatchObject({ expected: 1, fetched: 2, unlinkedRows: 1 });
    const nested = sqlite.prepare("SELECT parent_id, columns_json FROM monday_items WHERE id = 'g'").get();
    expect(nested?.parent_id).toBe("c");
    expect(JSON.parse(String(nested?.columns_json))).toMatchObject({ status: "In Progress", person: "" });
    missing = true;
    expect((await connector.syncLive()).complete).toBe(false);
    expect(sqlite.prepare("SELECT deleted FROM monday_items WHERE id = 'g'").get()).toEqual({ deleted: 0 });
  });

  it("marks sync partial with discrepancy detail on unexplained shortfall (375 vs 14) or extra rows (323 vs 324) and preserves local rows on incomplete fetch", async () => {
    const { sqlite, db } = makeMigratedD1();
    openDbs.push(sqlite);
    await putCredential(db, "test-key", "monday", "api_token", { apiToken: "tok_1" }, {}, null);
    const nowIso = "2026-12-12T12:00:00.000Z";
    // Seed a pre-existing item on board 5030774165 and a second active board that should NOT be archived when discrepancies exist
    sqlite.prepare("INSERT INTO monday_boards (id, name, state, kind, items_count, columns_json, captured_at) VALUES ('5030774165', 'Campaign Execution Board', 'active', 'share', 375, '[]', ?), ('999', 'Other Board', 'active', 'share', 1, '[]', ?)").run(nowIso, nowIso);
    sqlite.prepare("INSERT INTO monday_items (id, board_id, name, updated_at, columns_json, captured_at) VALUES ('old_item', '5030774165', 'Preserved row', ?, '{}', ?)").run(nowIso, nowIso);

    const connector = new MondayConnector(db, "test-key", "https://tryzenith.monday.com");
    vi.spyOn(connector, "syncRecentUpdates").mockResolvedValue({ itemsChecked: 0, updatesSaved: 0, errors: [], recentUpdates: [], completeIds: [] });
    vi.spyOn(connector, "graphql").mockImplementation(async (query: string, vars?: Record<string, unknown>) => {
      if (query.includes("boards(limit: 50")) {
        return {
          status: 200,
          data: {
            data: {
              boards: [
                { id: "5030774165", name: "Campaign Execution Board", state: "active", board_kind: "share" },
                { id: "5030559666", name: "Subitems of Zenith", state: "active", board_kind: "share" },
              ],
            },
          },
        };
      }
      const bid = String((vars?.ids as string[] | undefined)?.[0] || "");
      if (bid === "5030774165") {
        return {
          status: 200,
          data: {
            data: {
              boards: [{
                id: "5030774165",
                name: "Campaign Execution Board",
                state: "active",
                board_kind: "share",
                items_count: 375,
                groups: [],
                columns: [],
                items_page: {
                  cursor: null,
                  items: [{ id: "c1", name: "Campaign 1", state: "active", updated_at: nowIso, column_values: [] }],
                },
              }],
            },
          },
        };
      }
      if (bid === "5030559666") {
        return {
          status: 200,
          data: {
            data: {
              boards: [{
                id: "5030559666",
                name: "Subitems of Zenith",
                state: "active",
                board_kind: "share",
                items_count: 1,
                groups: [],
                columns: [],
                items_page: {
                  cursor: null,
                  items: [
                    { id: "z1", name: "Subitem 1", state: "active", parent_item: { id: "parent1" }, updated_at: nowIso, column_values: [] },
                    { id: "z2", name: "Orphan row", state: "active", parent_item: null, updated_at: nowIso, column_values: [] },
                  ],
                },
              }],
            },
          },
        };
      }
      return { status: 200, data: { data: { boards: [] } } };
    });

    const deps = { db, monday: connector } as unknown as SyncEngineDeps;
    const out = await syncMondaySource(deps, true);
    expect(out.status).toBe("partial");
    expect(out.expectedCount).toBe(377);
    expect(out.fetchedCount).toBe(3);

    // Local row on shortfall board was NOT retired (deleted stays 0)
    const preserved = sqlite.prepare("SELECT deleted FROM monday_items WHERE id = 'old_item'").get() as { deleted: number };
    expect(preserved.deleted).toBe(0);
    // Pre-existing board '999' was NOT archived when sync had discrepancies
    const otherBoard = sqlite.prepare("SELECT state FROM monday_boards WHERE id = '999'").get() as { state: string };
    expect(otherBoard.state).toBe("active");

    // sync_state records partial status and actionable error naming both discrepancies
    const stRow = sqlite.prepare("SELECT status, last_error, summary_json FROM sync_state WHERE source = 'monday'").get() as { status: string; last_error: string; summary_json: string };
    expect(stRow.status).toBe("partial");
    expect(stRow.last_error).toContain("Campaign Execution Board");
    expect(stRow.last_error).toContain("1 of 375");
    expect(stRow.last_error).toContain("Subitems of Zenith");
    expect(stRow.last_error).toContain("2 rows vs 1 reported");
  });

  it("treats missing boards payload and missing next_items_page payload as incomplete without retiring local rows", async () => {
    const { sqlite, db } = makeMigratedD1();
    openDbs.push(sqlite);
    await putCredential(db, "test-key", "monday", "api_token", { apiToken: "tok_1" }, {}, null);
    const nowIso = "2026-12-12T12:00:00.000Z";
    sqlite.prepare("INSERT INTO monday_boards (id, name, state, kind, items_count, columns_json, captured_at) VALUES ('b_cursor', 'Paged Board', 'active', 'share', 2, '[]', ?), ('b_missing', 'Missing Resp', 'active', 'share', 1, '[]', ?)").run(nowIso, nowIso);
    sqlite.prepare("INSERT INTO monday_items (id, board_id, name, updated_at, columns_json, captured_at) VALUES ('keep_1', 'b_cursor', 'Keep 1', ?, '{}', ?), ('keep_2', 'b_missing', 'Keep 2', ?, '{}', ?)").run(nowIso, nowIso, nowIso, nowIso);

    const connector = new MondayConnector(db, "test-key", "https://tryzenith.monday.com");
    vi.spyOn(connector, "graphql").mockImplementation(async (query: string, vars?: Record<string, unknown>) => {
      if (query.includes("boards(limit: 50")) {
        return { status: 200, data: { data: { boards: [{ id: "b_cursor", name: "Paged Board", state: "active" }, { id: "b_missing", name: "Missing Resp", state: "active" }] } } };
      }
      if (query.includes("next_items_page")) {
        return { status: 200, data: { data: { next_items_page: null } } };
      }
      const bid = String((vars?.ids as string[] | undefined)?.[0] || "");
      if (bid === "b_cursor") {
        return {
          status: 200,
          data: {
            data: {
              boards: [{
                id: "b_cursor",
                name: "Paged Board",
                state: "active",
                items_count: 2,
                groups: [],
                columns: [],
                items_page: { cursor: "cur_2", items: [{ id: "i1", name: "Item 1", state: "active", updated_at: nowIso, column_values: [] }] },
              }],
            },
          },
        };
      }
      return { status: 200, data: { data: { boards: [] } } };
    });

    const res = await connector.syncLive();
    expect(res.complete).toBe(false);
    expect((res.boardErrors || []).length).toBeGreaterThanOrEqual(2);
    const rows = sqlite.prepare("SELECT id, deleted FROM monday_items WHERE id IN ('keep_1', 'keep_2') ORDER BY id").all() as Array<{ id: string; deleted: number }>;
    expect(rows).toEqual([{ id: "keep_1", deleted: 0 }, { id: "keep_2", deleted: 0 }]);
  });
});
