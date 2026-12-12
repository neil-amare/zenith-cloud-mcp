/**
 * Serves a zero-clone, cross-platform Node installer at GET /install.mjs so teammates
 * (or their AI coding agents) can run one command to configure Codex, Claude Code,
 * Claude Desktop, Cursor, Devin, OpenCode, and T3 Code without cloning the repo.
 */
export function renderInstallerScript(mcpUrl: string, issuer: string): string {
  return String.raw`#!/usr/bin/env node
// Zenith Cloud MCP Universal Installer (hosted at ${issuer}/install.mjs)
// Usage:
//   node install.mjs --detect-only
//   ZENITH_MCP_TOKEN=zmcp_... node install.mjs [--keep-legacy] [--cleanup-legacy-folders] [--dry-run] [--skip-preflight]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mcpUrl = (process.env.ZENITH_MCP_URL || "${mcpUrl}").trim();
const token = (process.env.ZENITH_MCP_TOKEN || "").trim();
const serverName = (process.env.ZENITH_MCP_NAME || "zenith-cloud-mcp").trim();
const detectOnly = process.argv.includes("--detect-only");
const dryRun = process.argv.includes("--dry-run");
const keepLegacy = process.argv.includes("--keep-legacy");
const cleanupFolders = process.argv.includes("--cleanup-legacy-folders");
const skipPreflight = process.argv.includes("--skip-preflight");

const LEGACY_KEYS = [
  "pumble", "pumble-reader", "monday", "monday-reader",
  "checkout", "checkout-reader", "wordpress", "wordpress-reader",
  "amare-work", "amare-work-mcp",
];

const home = os.homedir();
const isWin = process.platform === "win32";
const isMac = process.platform === "darwin";

const CODEX_FILES = [".codex", ".codex_api", ".codex_cliproxy", ".codex_devin", ".codex_livekit"]
  .map((d) => path.join(home, d, "config.toml"));

const JSON_TARGETS = [
  { label: "Claude Code", file: path.join(home, ".claude.json"), rootKey: "mcpServers", kind: "http" },
  ...(isWin && process.env.APPDATA ? [{ label: "Claude Desktop", file: path.join(process.env.APPDATA, "Claude", "claude_desktop_config.json"), rootKey: "mcpServers", kind: "http" }] : []),
  ...(isMac ? [{ label: "Claude Desktop", file: path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"), rootKey: "mcpServers", kind: "http" }] : []),
  { label: "Cursor", file: path.join(home, ".cursor", "mcp.json"), rootKey: "mcpServers", kind: "http" },
  { label: "Devin", file: path.join(home, ".devin", "mcp_config.json"), rootKey: "mcpServers", kind: "http" },
  ...(isWin && process.env.APPDATA ? [{ label: "Devin (Windows AppData)", file: path.join(process.env.APPDATA, "Devin", "mcp_config.json"), rootKey: "mcpServers", kind: "http" }] : []),
  { label: "OpenCode", file: path.join(home, ".config", "opencode", "opencode.json"), rootKey: "mcp", kind: "opencode" },
];

const T3_SETTINGS = path.join(home, ".t3", "userdata", "settings.json");

const LEGACY_PROFILE_DIRS = [
  ...(isWin && process.env.LOCALAPPDATA ? ["zenith-pumble", "zenith-monday", "zenith-checkout", "zenith-amare-work"].map((d) => path.join(process.env.LOCALAPPDATA, d)) : []),
  ...["zenith-pumble", "zenith-monday", "zenith-checkout", "zenith-amare-work"].map((d) => path.join(home, ".local", "share", d)),
  ...(isMac ? ["zenith-pumble", "zenith-monday", "zenith-checkout", "zenith-amare-work"].map((d) => path.join(home, "Library", "Application Support", d)) : []),
];

function detectState() {
  const clients = [];
  for (const file of CODEX_FILES) {
    if (!fs.existsSync(file)) continue;
    const txt = fs.readFileSync(file, "utf8");
    const legacyFound = LEGACY_KEYS.filter((k) => new RegExp("\\[mcp_servers\\.(?:\"" + k + "\"|"+ k + ")\\]").test(txt));
    clients.push({ client: "Codex", file, hasCloud: txt.includes(mcpUrl), legacyFound });
  }
  for (const t of JSON_TARGETS) {
    if (!fs.existsSync(t.file)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(t.file, "utf8"));
      const servers = data[t.rootKey] && typeof data[t.rootKey] === "object" ? data[t.rootKey] : {};
      clients.push({ client: t.label, file: t.file, hasCloud: JSON.stringify(servers).includes(mcpUrl), legacyFound: LEGACY_KEYS.filter((k) => k in servers) });
    } catch {
      clients.push({ client: t.label, file: t.file, parseError: true, legacyFound: [] });
    }
  }
  if (fs.existsSync(T3_SETTINGS)) {
    const txt = fs.readFileSync(T3_SETTINGS, "utf8");
    clients.push({ client: "T3 Code", file: T3_SETTINGS, hasCloud: txt.includes(mcpUrl), legacyFound: LEGACY_KEYS.filter((k) => txt.includes('"' + k + '"')) });
  }
  return { clients, legacyFoldersFound: LEGACY_PROFILE_DIRS.filter((d) => fs.existsSync(d)) };
}

const detected = detectState();
if (detectOnly) {
  console.log(JSON.stringify({ mode: "detect-only", mcpUrl, ...detected }, null, 2));
  process.exit(0);
}
if (!token) {
  console.error("Set ZENITH_MCP_TOKEN (create one at ${issuer}/connections) before installing.");
  process.exit(1);
}

// Preflight verify the cloud MCP token BEFORE touching any local config or removing legacy servers
let preflight = { ok: true, status: 0, skipped: skipPreflight };
if (!skipPreflight && !dryRun) {
  try {
    const probe = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer " + token },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "zenith_onboarding_guide", arguments: {} } }),
    });
    const bodyText = await probe.text();
    let jsonRpcOk = false;
    try {
      const parsed = JSON.parse(bodyText);
      jsonRpcOk = Boolean(parsed && parsed.result && !parsed.error && !parsed.result.isError);
    } catch {}
    preflight = { ok: probe.status === 200 && jsonRpcOk, status: probe.status, skipped: false };
    if (!preflight.ok) {
      console.error(JSON.stringify({ ok: false, error: "Preflight failed before modifying any files. Verify your ZENITH_MCP_TOKEN and try again.", preflight }, null, 2));
      process.exit(1);
    }
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: "Could not reach " + mcpUrl + " during preflight. No local files were modified.", detail: String(err) }, null, 2));
    process.exit(1);
  }
}

const updated = [];
const removedLegacy = [];
function backupAndWrite(filePath, nextContent) {
  if (dryRun) { updated.push("[dry-run] " + filePath); return; }
  if (fs.existsSync(filePath)) fs.copyFileSync(filePath, filePath + ".bak-" + Date.now());
  else fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, nextContent, "utf8");
  updated.push(filePath);
}

for (const file of CODEX_FILES) {
  if (!fs.existsSync(file)) continue;
  let text = fs.readFileSync(file, "utf8");
  for (const key of keepLegacy ? [serverName] : [...LEGACY_KEYS, serverName]) {
    const re = new RegExp("\\n?\\[mcp_servers\\.(?:\"" + key + "\"|"+ key + ")\\][\\s\\S]*?(?=\\n\\[|$)", "g");
    if (!keepLegacy && key !== serverName && re.test(text)) removedLegacy.push("Codex:" + key);
    text = text.replace(re, "");
  }
  const block = ["", '[mcp_servers."' + serverName + '"]', 'url = "' + mcpUrl + '"', 'http_headers = { Authorization = "Bearer ' + token + '" }', "startup_timeout_sec = 20", "tool_timeout_sec = 180", ""].join("\n");
  backupAndWrite(file, text.trimEnd() + "\n" + block);
}

for (const t of JSON_TARGETS) {
  if (!fs.existsSync(t.file)) continue;
  const data = JSON.parse(fs.readFileSync(t.file, "utf8"));
  const servers = data[t.rootKey] && typeof data[t.rootKey] === "object" ? { ...data[t.rootKey] } : {};
  if (!keepLegacy) {
    for (const k of LEGACY_KEYS) { if (k in servers) { delete servers[k]; removedLegacy.push(t.label + ":" + k); } }
  }
  servers[serverName] = t.kind === "opencode"
    ? { type: "remote", url: mcpUrl, headers: { Authorization: "Bearer " + token } }
    : { type: "http", url: mcpUrl, headers: { Authorization: "Bearer " + token } };
  data[t.rootKey] = servers;
  backupAndWrite(t.file, JSON.stringify(data, null, 2) + "\n");
}

if (fs.existsSync(T3_SETTINGS)) {
  try {
    const data = JSON.parse(fs.readFileSync(T3_SETTINGS, "utf8"));
    if (data && typeof data === "object" && data.mcpServers && typeof data.mcpServers === "object") {
      if (!keepLegacy) {
        for (const k of LEGACY_KEYS) { if (k in data.mcpServers) { delete data.mcpServers[k]; removedLegacy.push("T3 Code:" + k); } }
      }
      data.mcpServers[serverName] = { type: "http", url: mcpUrl, headers: { Authorization: "Bearer " + token } };
      backupAndWrite(T3_SETTINGS, JSON.stringify(data, null, 2) + "\n");
    }
  } catch {}
}

const removedFolders = [];
if (cleanupFolders && !dryRun) {
  for (const dir of detected.legacyFoldersFound) {
    fs.rmSync(dir, { recursive: true, force: true });
    removedFolders.push(dir);
  }
}

console.log(JSON.stringify({ ok: preflight.ok, mcpUrl, preflight, updatedConfigs: updated, removedLegacyServers: removedLegacy, removedLegacyFolders: removedFolders }, null, 2));
`;
}
