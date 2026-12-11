#!/usr/bin/env node
/**
 * Universal agent config installer for Zenith Cloud MCP.
 * Configures Codex, Claude Code, Cursor, Devin, and OpenCode to use the official
 * Zenith Cloud MCP endpoint and removes legacy local stdio MCP readers.
 *
 * Usage:
 *   ZENITH_MCP_URL=https://mcp.tryzenith.ph/mcp ZENITH_MCP_TOKEN=zmcp_... node scripts/setup-team-client.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mcpUrl = (process.env.ZENITH_MCP_URL || "https://mcp.tryzenith.ph/mcp").trim();
const token = (process.env.ZENITH_MCP_TOKEN || "").trim();
const serverName = (process.env.ZENITH_MCP_NAME || "zenith-cloud-mcp").trim();
const dryRun = process.argv.includes("--dry-run");

if (!token) {
  console.error("Set ZENITH_MCP_TOKEN (mint one at your /connections portal) before running this script.");
  process.exit(1);
}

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
const updated = [];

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

function patchJsonConfig(filePath, rootKey = "mcpServers") {
  if (!fs.existsSync(filePath)) return;
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const servers = (data[rootKey] && typeof data[rootKey] === "object") ? { ...data[rootKey] } : {};
  for (const k of LEGACY_KEYS) delete servers[k];
  servers[serverName] = {
    type: "http",
    url: mcpUrl,
    headers: { Authorization: `Bearer ${token}` },
  };
  data[rootKey] = servers;
  backupAndWrite(filePath, JSON.stringify(data, null, 2) + "\n");
}

function patchCodexToml(filePath) {
  if (!fs.existsSync(filePath)) return;
  let text = fs.readFileSync(filePath, "utf8");
  for (const key of [...LEGACY_KEYS, serverName]) {
    const re = new RegExp(`\\n?\\[mcp_servers\\.(?:"${key}"|${key})\\][\\s\\S]*?(?=\\n\\[|$)`, "g");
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

// Codex CLI profiles
for (const dir of [".codex", ".codex_api", ".codex_cliproxy", ".codex_devin", ".codex_livekit"]) {
  patchCodexToml(path.join(home, dir, "config.toml"));
}

// Claude Code, Cursor, Devin
patchJsonConfig(path.join(home, ".claude.json"), "mcpServers");
patchJsonConfig(path.join(home, ".cursor", "mcp.json"), "mcpServers");
patchJsonConfig(path.join(home, ".devin", "mcp_config.json"), "mcpServers");
patchJsonConfig(path.join(home, "AppData", "Roaming", "Devin", "mcp_config.json"), "mcpServers");

// Health check without printing the token
const res = await fetch(mcpUrl.replace(/\/mcp$/, "/health")).catch(() => null);
console.log("Updated configs:", updated.length ? updated : "(none found)");
console.log("Cloud health check:", res ? `HTTP ${res.status}` : "unreachable");
