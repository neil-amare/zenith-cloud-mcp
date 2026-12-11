# Agent Instructions: Zenith Cloud MCP Team Onboarding

When a Zenith or Amare teammate asks you to set up Zenith Cloud MCP on their machine or AI tools, follow this exact workflow.

## Core rules

1. **Zero Bitwarden / password-manager assumptions**: Never assume the user has Bitwarden, 1Password CLI, or any password manager configured. Never ask them to paste passwords into chat when a hosted login button exists.
2. **Zero owner permissions required**: Teammates do not need owner or developer permissions on Monday, Pumble, or Zenith CMS. Shared company reads work automatically right after signup, and personal accounts connect via hosted OAuth, 1-click SMS, hosted Monday browser login, or 1-click browser bookmarklet sync on `https://zenith-auth.zeian.cc/connections`.
3. **Never print secrets**: Never echo personal `zmcp_...` tokens or cookies into terminal output or chat.
4. **Philippine time default**: Always display times in Philippine time (`Asia/Manila`, GMT+8) using the `*PH` fields.

## Step-by-step onboarding workflow

### Step 1: Detect before asking
If you have local shell/filesystem access, run a read-only detection pass first (do not edit anything yet):
```bash
node scripts/setup-team-client.mjs --detect-only
```
(Or inspect `~/.codex/config.toml`, `~/.claude.json`, Claude Desktop config, `~/.cursor/mcp.json`, Devin, and OpenCode configs directly.)
Note which AI clients are installed, whether legacy local MCP servers (`pumble`, `monday`, `checkout`, `wordpress`, `amare-work`) exist, and whether old `zenith-*` local profile folders exist.

### Step 2: Grill the user in ONE interactive batch
Ask all needed questions at once using multiple-choice prompts (prefer interactive question tool when available):
1. **Which AI tools to configure**: All detected coding agents, web clients (ChatGPT/Claude), or specific apps.
2. **Access level**: Shared Zenith company reads only (already active after signup, 0 extra logins) OR also connect personal logins for private DMs/Gmail/Drive and personal writes.
3. **Legacy local MCP cutover** (tailor to Step 1 findings):
   - If legacy local MCPs were found: ask whether to remove them and delete old local `zenith-*` browser folders (Recommended) or keep them alongside.
   - If none were found: confirm clean fresh setup.

### Step 3: Guide account creation + token (only if not yet connected)
- Direct them to `https://zenith-auth.zeian.cc/signup` with their `@amaregroup.ph` email (30 seconds).
- **For ChatGPT web / Claude web / Claude Desktop**: Give them the single URL `https://zenith-mcp.zeian.cc/mcp` (OAuth 2.1 auto-discovers, zero token needed).
- **For Codex / Claude Code / Cursor / Devin / OpenCode**: Have them click **Create token** on `https://zenith-auth.zeian.cc/connections` and set `ZENITH_MCP_TOKEN` in their environment (or pass it securely), then run:
```bash
ZENITH_MCP_URL=https://zenith-mcp.zeian.cc/mcp node scripts/setup-team-client.mjs --cleanup-legacy-folders
```
(Omit `--cleanup-legacy-folders` if they chose to keep old folders or had none.)

### Step 4: Connect optional personal accounts (only what they picked)
Walk them through only the hosted buttons they need on `https://zenith-auth.zeian.cc/connections`:
- **Zenith CMS**: Click **Sign in with Zenith CMS** (1-click OAuth).
- **Amare Work**: Enter email + password -> click **1. Send SMS code** -> enter 6-digit SMS code.
- **Monday.com**: Enter email + password -> **Sign in to Monday** (or drag **Sync Monday Session** bookmarklet if using Google Sign-In).
- **Pumble**: Drag **Drag to bookmarks: Sync Pumble** to bookmarks bar -> open `app.pumble.com` -> click it once.
- **Google Workspace**: Click **Sign in with Google** (when enabled by admin).
- **WordPress / Checkout / Klaviyo / GitHub**: Follow the 30-second dropdown link right on the card.

### Step 5: Verify end-to-end
Call `zenith_onboarding_guide`, `gateway_status`, and `zenith_latest_brief({ hours: 24 })` and show the teammate their live brief in Philippine time to confirm everything works.
