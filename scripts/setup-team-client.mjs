#!/usr/bin/env node
/**
 * Universal zero-Bitwarden installer & legacy-MCP cutover script for Zenith Cloud MCP.
 * Supports Codex, Claude Code, Claude Desktop, Cursor, Devin, and OpenCode on Windows, macOS, and Linux.
 *
 * Usage:
 *   1) Detect installed AI clients & legacy local MCPs (read-only, no token needed):
 *        node scripts/setup-team-client.mjs --detect-only
 *   2) Install Zenith Cloud MCP and cut over legacy local MCPs (backs up every edited config):
 *        ZENITH_MCP_TOKEN=zmcp_... node scripts/setup-team-client.mjs
 *   3) Also keep old legacy MCP entries alongside:
 *        ZENITH_MCP_TOKEN=zmcp_... node scripts/setup-team-client.mjs --keep-legacy
 *   4) Also remove old local zenith-* Chrome profile folders after cutover:
 *        ZENITH_MCP_TOKEN=zmcp_... node scripts/setup-team-client.mjs --cleanup-legacy-folders
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mcpUrl = (process.env.ZENITH_MCP_URL || "https://zenith-mcp.zeian.cc/mcp").trim();
const token = (process.env.ZENITH_MCP_TOKEN || "").trim();
const serverName = (process.env.ZENITH_MCP_NAME || "zenith-cloud-mcp").trim();
const detectOnly = process.argv.includes("--detect-only");
const dryRun = process.argv.includes("--dry-run");
const keepLegacy = process.argv.includes("--keep-legacy");
const cleanupFolders = process.argv.includes("--cleanup-legacy-folders");

const LEGACY_KEYS = [
  "pumble",
  "pumble-reader",
  "monday",
  "monday-reader",
  "checkout",
  "checkout-reader",
  "wordpress",
  "wordpress-reader",
  "amare-work",
  "amare-work-mcp",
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
  ...(isWin ? [{ label: "Devin (Windows AppData)", file: path.join(home, "AppData", "Roaming", "Devin", "mcp_config.json"), rootKey: "mcpServers", kind: "http" }] : []),
  { label: "OpenCode", file: path.join(home, ".config", "opencode", "opencode.json"), rootKey: "mcp", kind: "opencode" },
  { label: "T3 Code", file: path.join(home, ".t3", "userdata", "settings.json"), rootKey: "mcpServers", kind: "http" },
];

const LEGACY_PROFILE_DIRS = [
  ...(isWin && process.env.LOCALAPPDATA
    ? ["zenith-pumble", "zenith-monday", "zenith-checkout", "zenith-amare-work"].map((d) => path.join(process.env.LOCALAPPDATA, d))
    : []),
  ...["zenith-pumble", "zenith-monday", "zenith-checkout", "zenith-amare-work"].map((d) => path.join(home, ".local", "share", d)),
  ...(isMac
    ? ["zenith-pumble", "zenith-monday", "zenith-checkout", "zenith-amare-work"].map((d) => path.join(home, "Library", "Application Support", d))
    : []),
];

function detectState() {
  const clients = [];
  for (const file of CODEX_FILES) {
    if (!fs.existsSync(file)) continue;
    const txt = fs.readFileSync(file, "utf8");
    const legacyFound = LEGACY_KEYS.filter((k) => new RegExp(`\\[mcp_servers\\.(?:"${k}"|${k})\\]`).test(txt));
    const hasCloud = txt.includes(mcpUrl);
    clients.push({ client: "Codex", file, hasCloud, legacyFound });
  }
  for (const t of JSON_TARGETS) {
    if (!fs.existsSync(t.file)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(t.file, "utf8"));
      const servers = data[t.rootKey] && typeof data[t.rootKey] === "object" ? data[t.rootKey] : {};
      const legacyFound = LEGACY_KEYS.filter((k) => k in servers);
      const hasCloud = JSON.stringify(servers).includes(mcpUrl);
      clients.push({ client: t.label, file: t.file, hasCloud, legacyFound });
    } catch {
      clients.push({ client: t.label, file: t.file, parseError: true, legacyFound: [] });
    }
  }
  const legacyFoldersFound = LEGACY_PROFILE_DIRS.filter((d) => fs.existsSync(d));
  return { clients, legacyFoldersFound };
}

const detected = detectState();
if (detectOnly) {
  console.log(JSON.stringify({ mode: "detect-only", mcpUrl, ...detected }, null, 2));
  process.exit(0);
}

if (!token) {
  console.error("Set ZENITH_MCP_TOKEN (create one at https://zenith-auth.zeian.cc/connections) before installing.");
  process.exit(1);
}

const updated = [];
const removedLegacy = [];

function backupAndWrite(filePath, nextContent) {
  if (dryRun) {
    updated.push(`[dry-run] ${filePath}`);
    return;
  }
  if (fs.existsSync(filePath)) {
    fs.copyFileSync(filePath, `${filePath}.bak-${Date.now()}`);
  } else {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }
  fs.writeFileSync(filePath, nextContent, "utf8");
  updated.push(filePath);
}

function patchJsonConfig(target) {
  if (!fs.existsSync(target.file)) return;
  const data = JSON.parse(fs.readFileSync(target.file, "utf8"));
  const servers = data[target.rootKey] && typeof data[target.rootKey] === "object" ? { ...data[target.rootKey] } : {};
  if (!keepLegacy) {
    for (const k of LEGACY_KEYS) {
      if (k in servers) {
        delete servers[k];
        removedLegacy.push(`${target.label}:${k}`);
      }
    }
  }
  if (target.kind === "opencode") {
    servers[serverName] = {
      type: "remote",
      url: mcpUrl,
      headers: { Authorization: `Bearer ${token}` },
    };
  } else {
    servers[serverName] = {
      type: "http",
      url: mcpUrl,
      headers: { Authorization: `Bearer ${token}` },
    };
  }
  data[target.rootKey] = servers;
  backupAndWrite(target.file, JSON.stringify(data, null, 2) + "\n");
}

function patchCodexToml(filePath) {
  if (!fs.existsSync(filePath)) return;
  let text = fs.readFileSync(filePath, "utf8");
  const keysToStrip = keepLegacy ? [serverName] : [...LEGACY_KEYS, serverName];
  for (const key of keysToStrip) {
    const re = new RegExp(`\\n?\\[mcp_servers\\.(?:"${key}"|${key})\\][\\s\\S]*?(?=\\n\\[|$)`, "g");
    if (!keepLegacy && key !== serverName && re.test(text)) {
      removedLegacy.push(`Codex:${key}`);
    }
    text = text.replace(re, "");
  }
  const block = [
    "",
    `[mcp_servers."${serverName}"]`,
    `url = "${mcpUrl}"`,
    `http_headers = { Authorization = "Bearer ${token}" }`,
    "startup_timeout_sec = 20",
    "tool_timeout_sec = 180",
    "",
  ].join("\n");
  backupAndWrite(filePath, text.trimEnd() + "\n" + block);
}

for (const file of CODEX_FILES) patchCodexToml(file);
for (const t of JSON_TARGETS) patchJsonConfig(t);

// Verify live MCP endpoint BEFORE removing legacy folders so a broken token never destroys fallback configs
let mcpStatus = "unreachable";
let mcpVerified = false;
try {
  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "zenith_onboarding_guide", arguments: {} } }),
  });
  mcpStatus = `HTTP ${res.status}`;
  if (res.ok) {
    const bodyText = await res.text();
    mcpVerified = bodyText.includes('"result"') && !bodyText.includes('"error"');
  }
} catch {}

const removedFolders = [];
if (cleanupFolders && !dryRun && mcpVerified) {
  for (const dir of detected.legacyFoldersFound) {
    fs.rmSync(dir, { recursive: true, force: true });
    removedFolders.push(dir);
  }
}

console.log(JSON.stringify({
  ok: mcpVerified,
  mcpUrl,
  updatedConfigs: updated,
  removedLegacyServers: removedLegacy,
  removedLegacyFolders: removedFolders,
  liveCheck: mcpStatus,
}, null, 2));
