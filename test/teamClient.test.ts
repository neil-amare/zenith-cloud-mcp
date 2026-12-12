import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { renderInstallerScript } from "../src/auth/installerScript.js";

let home: string;
let codex: string;
let cursor: string;
const previous = '[mcp_servers.monday]\ncommand = "old"\n[mcp_servers.monday.env]\nOLD = "yes"\n[other]\nkeep = true\n';
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "zenith-test-"));
  codex = join(home, ".codex", "config.toml");
  cursor = join(home, ".cursor", "mcp.json");
  mkdirSync(join(home, ".codex"));
  mkdirSync(join(home, ".cursor"));
  writeFileSync(codex, previous);
  writeFileSync(cursor, '{"mcpServers":{"wordpress":{}}}');
  writeFileSync(join(home, "install.mjs"), renderInstallerScript("https://example.test/mcp", "https://example.test"));
  writeFileSync(join(home, "mock.mjs"), [
    'import fs from "node:fs";',
    'const write = fs.writeFileSync;',
    'if (process.env.MOCK === "write-failure") fs.writeFileSync = (file, ...args) => {',
    '  if (file.endsWith("mcp.json")) throw new Error("simulated write failure");',
    '  return write(file, ...args);',
    '};',
    'globalThis.fetch = async () => {',
    '  fs.writeFileSync("called", "yes");',
    '  return Response.json({ jsonrpc:"2.0", id:1, result:{ isError:process.env.MOCK === "reject", content:[{type:"text", text:"test"}] } });',
    '};',
  ].join("\n"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function install(entry: "local" | "hosted", mock: "accept" | "reject" | "write-failure", ...flags: string[]) {
  const script = entry === "hosted" ? join(home, "install.mjs") : resolve("scripts/setup-team-client.mjs");
  const result = spawnSync(process.execPath, [script, ...flags], {
    cwd: home,
    encoding: "utf8",
    env: {
      SystemRoot: process.env.SystemRoot,
      HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
      NODE_OPTIONS: "--import=" + pathToFileURL(join(home, "mock.mjs")).href,
      MOCK: mock, ZENITH_MCP_TOKEN: "test-only-synthetic",
    },
  });
  expect(result.stdout + result.stderr).not.toContain("test-only-synthetic");
  return result;
}

it.each(["local", "hosted"] as const)("leaves previous configs intact on a rejected %s setup", (entry) => {
  const result = install(entry, "reject");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("verify");
  expect(readFileSync(codex, "utf8")).toBe(previous);
  expect(readdirSync(join(home, ".codex"))).toEqual(["config.toml"]);
  expect(JSON.parse(readFileSync(cursor, "utf8")).mcpServers).toHaveProperty("wordpress");
});

it("validates every selected config before writing and limits edits to the selected clients", () => {
  writeFileSync(cursor, "{bad");
  expect(install("local", "accept").status).toBe(1);
  expect(readFileSync(codex, "utf8")).toBe(previous);
  expect(install("local", "accept", "--clients=codex", "--dry-run").status).toBe(0);
  expect(readdirSync(home)).not.toContain("called");
  expect(install("local", "accept", "--clients=codex").status).toBe(0);
  const text = readFileSync(codex, "utf8");
  expect(text).not.toContain("monday");
  expect(text).toContain("[other]\nkeep = true");
  expect(text).toContain("zenith-cloud-mcp");
  expect(readFileSync(cursor, "utf8")).toBe("{bad");
  const repeat = install("local", "accept", "--clients=codex");
  expect(JSON.parse(repeat.stdout).updatedConfigs).toEqual([]);
  expect(readdirSync(join(home, ".codex"))).toHaveLength(2);
});

it("supports keeping the existing JSON servers and refuses cleanup without verification", () => {
  expect(install("hosted", "accept", "--cleanup-legacy-folders", "--skip-preflight").status).toBe(1);
  const result = install("hosted", "accept", "--clients=cursor", "--keep-legacy");
  expect(result.status).toBe(0);
  const servers = JSON.parse(readFileSync(cursor, "utf8")).mcpServers;
  expect(servers.wordpress).toEqual({});
  expect(servers["zenith-cloud-mcp"].url).toBe("https://example.test/mcp");
  expect(readFileSync(codex, "utf8")).toBe(previous);
});

it("restores earlier client files after a later write fails", () => {
  const result = install("hosted", "write-failure");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Previous settings retained");
  expect(readFileSync(codex, "utf8")).toBe(previous);
  expect(JSON.parse(readFileSync(cursor, "utf8")).mcpServers).toHaveProperty("wordpress");
});
