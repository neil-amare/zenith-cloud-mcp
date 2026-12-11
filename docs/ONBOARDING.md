# Team Onboarding Guide: Zenith Cloud MCP

Live production endpoints:
- **2-Minute Setup Wizard**: `https://zenith-auth.zeian.cc/setup`
- **Auth & Connections Portal**: `https://zenith-auth.zeian.cc`
- **Remote MCP Server URL**: `https://zenith-mcp.zeian.cc/mcp`

(When moved to a custom Amare domain later, simply swap in `https://mcp.tryzenith.ph/mcp` and `https://auth.tryzenith.ph`.)

---

## Step 1 (Everyone): Create your account (1 minute)

1. Open `https://zenith-auth.zeian.cc/setup` (or go straight to `/signup`).
2. Sign up with your `@amaregroup.ph` email and a strong password (10+ characters).
3. No Bitwarden, no password manager CLI, and no owner/admin permissions on Monday or Pumble are needed.
4. Right away you have read access to all shared Zenith company data (WordPress, Zenith CMS, Checkout split tests, Klaviyo, public Monday boards, public Pumble channels).
5. Optional: on `/connections`, connect any personal accounts you want your AI to write with or read privately (Zenith CMS 1-click OAuth, Amare Work 1-click SMS, Monday hosted login or Google-SSO bookmark sync, Pumble 1-click bookmark sync, Google Workspace OAuth, or WordPress Application Password).
6. Once connected to Claude, ChatGPT, Codex, Cursor, or Devin, just say **"Help me set up my Zenith workspace"** (or run the built-in `setup_my_zenith_workspace` prompt). Your AI inspects what you have, detects any old legacy local MCPs if you are on a coding agent, asks you 3 quick multiple-choice questions in one batch, automates your cutover or fresh install, and verifies everything live in Philippine time.

---

## Track A: Non-technical marketers (ChatGPT web, Claude web, Claude Desktop)

Zero terminal commands and zero tokens to copy.

### Claude web / Claude Desktop
1. Open **Settings -> Connectors -> Add custom connector**.
2. Name: `Zenith Cloud MCP`.
3. Remote MCP Server URL: `https://zenith-mcp.zeian.cc/mcp`.
4. Click **Connect**. A browser tab opens `zenith-auth.zeian.cc` where you sign in once and click **Approve Connection**.

### ChatGPT web (Plus / Team / Enterprise)
1. Open **Settings -> Connectors -> Create** (Developer Mode / MCP connector).
2. MCP Server URL: `https://zenith-mcp.zeian.cc/mcp`.
3. Authentication: **OAuth** (auto-discovered). Sign in with your `@amaregroup.ph` account and click **Approve Connection**.

### First prompts to try
- *"Give me the latest Zenith brief for today."* (calls `zenith_latest_brief`)
- *"Search everything for Core Body Lotion."* (calls `zenith_search_all`)
- *"Check if Zenith sync is healthy right now."* (calls `zenith_sync_verify`)

---

## Track B: Coding agents (Codex, Claude Code, Cursor, Devin, OpenCode)

### Option 1: 1-command installer (also removes legacy local MCPs)

1. In `https://zenith-auth.zeian.cc/connections`, enter a label (like `my-laptop`) and click **Create Personal Token**. Copy the `zmcp_...` token once.
2. Run:

```bash
ZENITH_MCP_URL=https://zenith-mcp.zeian.cc/mcp \
ZENITH_MCP_TOKEN=zmcp_your_token_here \
node scripts/setup-team-client.mjs
```

This updates Codex, Claude Code, Cursor, and Devin configs automatically, creates timestamped `.bak` backups, removes old legacy local MCP entries (`pumble-reader`, `monday-reader`, `checkout-reader`, `wordpress-reader`, `amare-work-mcp`), and checks live `/health`.

### Option 2: Paste this prompt directly to your AI coding agent

> Set up Zenith Cloud MCP on my machine using URL `https://zenith-mcp.zeian.cc/mcp` and my personal token from `ZENITH_MCP_TOKEN`. Remove any legacy local stdio MCP servers (`pumble`, `monday`, `checkout`, `wordpress`, `amare-work`) from my Codex, Claude Code, Cursor, and Devin configs, add `zenith-cloud-mcp` as an HTTP MCP server with `Authorization: Bearer <token>`, and verify by calling `gateway_status` and `zenith_latest_brief`. Never print my token.

### Optional: Delete old local browser profile folders
After confirming `zenith_latest_brief` works, you can safely delete old local folders (`%LOCALAPPDATA%\zenith-*` on Windows or `~/.local/share/zenith-*` on macOS).
