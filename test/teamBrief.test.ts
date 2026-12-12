import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handleMcpRequest, resetMcpHandlerCaches, type GatewayDepsEnv } from "../src/mcp/handler.js";
import { visibleSyncStates } from "../src/shared/syncScope.js";

let sqlite: DatabaseSync;
let env: GatewayDepsEnv;
beforeEach(() => {
  resetMcpHandlerCaches();
  sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  }
  // D1 binds the numbered parameters in these queries in positional order.
  const db = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql.replace(/\?\d+/g, "?"));
      let args: SQLInputValue[] = [];
      return {
        bind(...values: SQLInputValue[]) { args = values; return this; },
        async all() { return { results: statement.all(...args) }; },
        async first() { return statement.get(...args) ?? null; },
        async run() { return { meta: statement.run(...args) }; },
      };
    },
  };
  env = { DB: db as unknown as D1Database, VAULT_KEY: "test", AUTH_SERVER_URL: "https://example.test" } as GatewayDepsEnv;
});
afterEach(() => sqlite.close());

async function rpc(method: string, params: object, scopes: string[] = ["mcp:read"]) {
  const request = new Request("https://example.test/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const response = await handleMcpRequest(request, env, { actor: "alex", userId: "alex", role: "member", scopes });
  return (await response.json() as { result: { content: { text: string }[]; isError?: boolean; tools: { name: string }[] } }).result;
}

async function brief(args: object) {
  const result = await rpc("tools/call", { name: "zenith_latest_brief", arguments: args });
  expect(result.isError, result.content[0].text).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

it("requests optional health only for compact, unfiltered briefs", async () => {
  const getSiteHealth = vi.fn().mockRejectedValue(new Error("Watchdog offline"));
  env.WATCHDOG = { getSiteHealth } as unknown as GatewayDepsEnv["WATCHDOG"];
  await brief({ full: true });
  await brief({ view: "team" });
  await brief({ sources: ["monday"] });
  expect(getSiteHealth).not.toHaveBeenCalled();
  expect((await brief({})).live.siteHealth).toBeUndefined();
  expect(getSiteHealth).toHaveBeenCalledOnce();
});

it("matches discovery and execution to the current app permissions for the same user", async () => {
  const list = async (scope: string) => (await rpc("tools/list", {}, [scope])).tools.map((t) => t.name);
  expect(await list("mcp:full")).toContain("zenith_sync_run");
  expect(await list("mcp:read")).not.toContain("zenith_sync_run");
  expect(await list("sync:run")).toEqual(["zenith_sync_run"]);
  expect(await list("monday:read")).toContain("monday_list_boards");
  expect(await list("monday:read")).not.toContain("zenith_latest_brief");
  const result = await rpc("tools/call", { name: "zenith_latest_brief" }, ["monday:read"]);
  expect(result.isError).toBe(true);
  expect(await list("mcp:read")).toContain("zenith_latest_brief");
});

it("filters before limiting and keeps team, private and website briefs distinct", async () => {
  const now = Date.now();
  const earlier = new Date(now - 3600000).toISOString();
  const insert = sqlite.prepare("INSERT INTO change_feed (ts,source,kind,ref_id,dedupe_key,owner_user_id,summary) VALUES (?,?,'event','id',?,?,?)");
  for (let i = 0; i < 70; i++) {
    insert.run(new Date(now - i).toISOString(), "cms", String(i), "__workspace__", "page");
  }
  insert.run(earlier, "monday", "task", "__workspace__", "assignment");
  insert.run(earlier, "gmail", "me", "alex", "my email");
  insert.run(earlier, "gmail", "other", "sam", "other email");
  insert.run(earlier, "gmail", "old", "__workspace__", "legacy mail");
  sqlite.exec("INSERT INTO open_asks (id,source,ask_text,owner_user_id,created_at,updated_at) VALUES ('one','amare','personal ask','alex','now','now')");
  sqlite.exec("INSERT INTO sync_state (source,status) VALUES ('gmail:alex','partial'), ('gmail:sam','complete'), ('gmail','complete'), ('monday','complete')");
  sqlite.exec("INSERT INTO pumble_channels (id,name,kind,captured_at) VALUES ('dm','Example','direct','now')");
  sqlite.prepare("INSERT INTO pumble_messages (id,channel_id,text,ts,captured_at) VALUES ('m','dm','private',?,'now')").run(now);
  const team = await brief({ view: "team", full: true });
  expect(team.changeFeed).toMatchObject([{ summary: "assignment" }]);
  expect(team.pumble).toEqual([]);
  expect(team.openAsks).toEqual([]);
  expect(team.sourceHealth).toMatchObject([{ source: "monday" }]);
  const focused = await brief({ sources: ["monday"] });
  expect(focused.counts.feedTotal).toBe(1);
  expect(focused.live).toEqual({});
  const personal = await brief({ view: "personal" });
  expect(personal.changes).toMatchObject([{ text: "my email" }]);
  expect(personal.openAsks).toHaveLength(1);
  expect(personal.sourceHealth).toMatchObject([{ src: "gmail", st: "partial" }]);
  const sites = await brief({ view: "sites", limit: 5 });
  expect(sites.counts.feedTotal).toBe(70);
  expect(sites.truncated).toBe(true);
  expect(sites.changes).toHaveLength(5);
  expect((await brief({})).counts.feedTotal).toBe(72);
});

it("reads the viewer's checkpoint even when a different account synced later", () => {
  const rows = ["cms", "amare", "amare:alex", "amare:sam", "drive:sam"].map((source, i) => ({ source, i }));
  expect(visibleSyncStates(rows, "alex")).toEqual([{ source: "cms", i: 0 }, { source: "amare", i: 2 }]);
  expect(visibleSyncStates(rows, null)).toEqual([{ source: "cms", i: 0 }]);
});

it("distinguishes a successful stored check from a current sync", async () => {
  const old = new Date(Date.now() - 24 * 3600_000).toISOString();
  sqlite.prepare("INSERT INTO sync_state (source,status,last_sync_at) VALUES ('drive:alex','complete',?)").run(old);
  const result = await rpc("tools/call", { name: "zenith_sync_verify", arguments: { sources: ["drive"] } });
  expect(JSON.parse(result.content[0].text)).toMatchObject({
    ok: false,
    failedSources: ["drive"],
    staleOrMissing: ["drive"],
    checks: { drive: { dataCheckPassed: true, current: false, pass: false } },
  });
});
