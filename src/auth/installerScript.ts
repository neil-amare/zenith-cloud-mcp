/**
 * Serves a zero-clone, cross-platform Node installer at GET /install.mjs so teammates
 * (or their AI coding agents) can run one command to configure Codex, Claude Code,
 * Claude Desktop, Cursor, Devin, and OpenCode without cloning the repo.
 */
export function renderInstallerScript(mcpUrl: string, issuer: string): string {
  return String.raw`#!/usr/bin/env node
// Zenith Cloud MCP Universal Installer (hosted at ${issuer}/install.mjs)
// Usage:
//   node install.mjs --detect-only
//   ZENITH_MCP_TOKEN=zmcp_... node install.mjs [--clients=codex,cursor] [--keep-legacy] [--cleanup-legacy-folders] [--dry-run] [--skip-preflight]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mcpUrl = (process.env.ZENITH_MCP_URL || ${JSON.stringify(mcpUrl)}).trim();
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

function fail(message) {
  console.error(JSON.stringify({ ok: false, error: message }));
  process.exit(1);
}

const targets = [
  ...CODEX_FILES.map((file) => ({ id: "codex", label: "Codex", file, kind: "toml" })),
  ...JSON_TARGETS.map((t) => ({ ...t, id: t.label.split(" (")[0].toLowerCase().replaceAll(" ", "-") })),
];
const selected = process.argv.find((arg) => arg.startsWith("--clients="))?.slice(10).split(",");
const allowed = ["--detect-only", "--dry-run", "--keep-legacy", "--cleanup-legacy-folders", "--skip-preflight"];
const flags = process.argv.slice(2).filter((arg) => !allowed.includes(arg));
if (flags.length !== (selected ? 1 : 0) || selected?.some((id) => !targets.some((t) => t.id === id))) {
  fail("Unknown option or client. Run --detect-only for client IDs. Use --clients=codex,cursor to select apps.");
}
if (cleanupFolders && (keepLegacy || skipPreflight || selected)) {
  fail("Folder cleanup requires a verified cutover of all clients without --keep-legacy.");
}
if (!/^[a-zA-Z0-9_.-]+$/.test(serverName) || serverName === "__proto__") fail("Invalid server name.");

function codexSections(text) {
  const sections = text.split(/(?=^[ \t]*\[\[?[^\r\n]+\]\]?[ \t]*(?:#.*)?\r?$)/m);
  return sections.map((content) => {
    const match = content.match(/^[ \t]*\[\[?\s*mcp_servers\s*\.\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*(?:\.|\])/);
    return { name: match && (match[1] || match[2] || match[3]), content };
  });
}

const clients = [];
const planned = [];
const removedLegacy = [];
for (const { id, file, label, kind, rootKey } of targets) {
  if (selected && !selected.includes(id)) continue;
  if (!fs.existsSync(file)) continue;
  try {
    const original = fs.readFileSync(file, "utf8");
    let next, legacyFound, hasCloud;
    if (kind === "toml") {
      const sections = codexSections(original);
      hasCloud = sections.some((s) => s.name && s.content.includes(mcpUrl));
      legacyFound = LEGACY_KEYS.filter((key) => sections.some((s) => s.name === key));
      const remove = new Set(keepLegacy ? [serverName] : [serverName, ...legacyFound]);
      const kept = sections.filter((s) => !remove.has(s.name)).map((s) => s.content).join("");
      next = [
        kept.trimEnd(), "", "[mcp_servers." + JSON.stringify(serverName) + "]",
        "url = " + JSON.stringify(mcpUrl),
        "http_headers = { Authorization = " + JSON.stringify("Bearer " + token) + " }",
        "startup_timeout_sec = 20", "tool_timeout_sec = 180", "",
      ].join(original.includes("\r\n") ? "\r\n" : "\n");
    } else {
      const data = JSON.parse(original.replace(/^\uFEFF/, ""));
      const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
      if (!isObject(data) || (rootKey in data && !isObject(data[rootKey]))) throw new Error("Invalid config");
      const servers = data[rootKey] ??= {};
      hasCloud = Object.values(servers).some((server) => server?.url === mcpUrl);
      legacyFound = LEGACY_KEYS.filter((key) => Object.hasOwn(servers, key));
      if (!keepLegacy) for (const key of legacyFound) delete servers[key];
      servers[serverName] = {
        type: kind === "opencode" ? "remote" : "http",
        url: mcpUrl,
        headers: { Authorization: "Bearer " + token },
      };
      next = JSON.stringify(data, null, 2) + "\n";
    }
    clients.push({ id, client: label, file, hasCloud, legacyFound });
    if (!keepLegacy) for (const key of legacyFound) removedLegacy.push(label + ":" + key);
    if (original !== next) planned.push({ file, original, next });
  } catch {
    clients.push({ id, client: label, file, parseError: true, legacyFound: [] });
  }
}

const manual = fs.existsSync(T3_SETTINGS) ? "Use T3 Code's MCP settings to manage this connection." : null;
const legacyFoldersFound = LEGACY_PROFILE_DIRS.filter((dir) => fs.existsSync(dir));
if (detectOnly) {
  if (manual) clients.push({ client: "T3 Code", file: T3_SETTINGS, manual, legacyFound: [] });
  console.log(JSON.stringify({ mode: "detect-only", mcpUrl, clients, legacyFoldersFound }, null, 2));
  process.exit(0);
}
const unreadable = clients.find((c) => c.parseError);
if (unreadable) fail("Check the config format before installing: " + unreadable.file);
const missing = selected?.find((id) => !clients.some((c) => c.id === id));
if (missing) fail("No existing configuration for " + missing + ". Open the app and set up its config first.");
if (!clients.length) fail(manual || "No supported configuration found. Open your app first.");
if (!token && !dryRun) fail("Set ZENITH_MCP_TOKEN after creating a token at ${issuer}/connections.");

const preflight = { ok: false, status: 0, skipped: skipPreflight || dryRun };
if (!preflight.skipped) {
  try {
    const response = await fetch(mcpUrl, {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "zenith_onboarding_guide", arguments: {} } }),
    });
    preflight.status = response.status;
    const body = await response.json();
    preflight.ok = response.ok && body.jsonrpc === "2.0" && body.id === 1 &&
      !body.error && !body.result?.isError && Array.isArray(body.result?.content) &&
      body.result.content.some((item) => item.type === "text" && item.text?.trim());
  } catch {}
  if (!preflight.ok) fail("Zenith could not verify this token. Check your connection and token. No files changed.");
}

const updatedConfigs = [];
const removedLegacyFolders = [];
if (!dryRun) {
  const backups = [];
  const written = [];
  try {
    for (const change of planned) {
      const backup = change.file + ".bak-" + Date.now();
      fs.copyFileSync(change.file, backup, fs.constants.COPYFILE_EXCL);
      backups.push({ ...change, backup });
    }
    for (const change of backups) {
      if (fs.readFileSync(change.file, "utf8") !== change.original) throw new Error("Config changed");
      written.push(change);
      fs.writeFileSync(change.file, change.next, "utf8");
      updatedConfigs.push(change.file);
    }
  } catch {
    const restore = [];
    for (const { file, backup } of written.reverse()) {
      try { fs.copyFileSync(backup, file); } catch { restore.push(backup); }
    }
    fail(restore.length ? "Restore these backups manually: " + restore.join(", ") : "Could not update configs. Previous settings retained.");
  }
  if (cleanupFolders && preflight.ok) {
    for (const dir of legacyFoldersFound) {
      if (fs.lstatSync(dir).isSymbolicLink() || fs.realpathSync(dir) !== path.resolve(dir)) {
        fail("Installed. Skipped linked profile folder: " + dir);
      }
      fs.rmSync(dir, { recursive: true, force: true });
      removedLegacyFolders.push(dir);
    }
  }
}

console.log(JSON.stringify({
  ok: true, mcpUrl, preflight, manual, updatedConfigs,
  liveCheck: preflight.skipped ? "skipped" : "HTTP " + preflight.status,
  removedLegacyServers: dryRun ? [] : removedLegacy,
  removedLegacyFolders,
  ...(dryRun ? { mode: "dry-run", wouldUpdate: planned.map((p) => p.file), wouldRemoveServers: removedLegacy, wouldRemoveFolders: cleanupFolders ? legacyFoldersFound : [] } : {}),
}, null, 2));
`;
}
