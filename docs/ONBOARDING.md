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

### Try these questions

- "Which team messages and Monday tasks need a reply today?" Use `zenith_latest_brief` with `view: "team"`.
- "What changed in my Amare Work, Gmail and Drive?" Use `view: "personal"`.
- "What changed on our pages, checkout and campaigns?" Use `view: "sites"`.
- "Are any pages down or slow?" Use `zenith_site_health`.
- "How recently did each source sync?" Use `zenith_sync_verify`. Check the evidence on each row. Some checks use saved records.

### Set up a coding app

Use Node 24 for the repository command. Check which apps already have configuration files.

```bash
node scripts/setup-team-client.mjs --detect-only
node scripts/setup-team-client.mjs --clients=codex,cursor --keep-legacy --dry-run
```

Choose the IDs printed by the first command. The preview works offline. T3 Code manages its own MCP settings.

Create a personal token under **For coding agents** in [Connections](https://zenith-auth.zeian.cc/connections). Set it in your shell as `ZENITH_MCP_TOKEN` through your usual secret manager. Run the command for the apps you chose.

```bash
node scripts/setup-team-client.mjs --clients=codex,cursor --keep-legacy
```

The installer checks the token with the onboarding tool before editing files. It backs up each config it changes. Restart the app. Ask for today's team brief to check the connection.

The hosted [installer](https://zenith-auth.zeian.cc/install.mjs) accepts the same options. Replace `scripts/setup-team-client.mjs` with the downloaded file path.

### Replace an old setup

Omit `--keep-legacy` to replace old local Zenith entries in the selected apps. Omitting `--clients` selects every supported config found. Use `--cleanup-legacy-folders` only for a verified replacement across all apps. Preview the affected paths first with `--dry-run`.
