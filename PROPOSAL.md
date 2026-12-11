# Proposal: Official Zenith Cloud MCP

## 1. Why we need this

Most of the Zenith and Amare marketing, copy, and engineering team now use AI tools daily (ChatGPT, Claude, Codex, Claude Code, Cursor, Devin). Today every person faces the same three problems:

1. **Stale context and silent errors**: Local browser-based sync scripts stall on Chrome profile locks, miss pages beyond the first table page, or quietly fail without telling the user. Agents then draft copy, prices, or campaign schedules using outdated information.
2. **Slow catch-up and high token burn**: Pulling context across Pumble, Monday, Amare Work, WordPress, Zenith CMS, Checkout, Klaviyo, Gmail, and Google Drive takes 90+ seconds locally and burns ~40,000+ AI tokens every time someone starts a new thread.
3. **High setup friction**: Non-technical marketers cannot run Node, Playwright, or local stdio MCP servers on their laptops, so only engineers get live workspace context.

## 2. What Zenith Cloud MCP solves

Zenith Cloud MCP is one shared Cloudflare Worker gateway that syncs all 9 Zenith systems in the background every 5 minutes during Manila work hours (9 AM to 2 AM PHT) and serves every AI tool over standard Streamable HTTP MCP with OAuth 2.1.

### Measured before vs after (production benchmark)

| Metric | Legacy local MCP | Zenith Cloud MCP | Improvement |
| --- | --- | --- | --- |
| Agent catch-up latency | ~90+ seconds (local Chrome) | ~150 ms median | ~600x faster |
| AI tokens per catch-up | ~40,000+ tokens | ~2,200 tokens | ~18x cheaper |
| Background sync AI token cost | Burned tokens on every manual sync | 0 AI tokens (Cloudflare cron) | Free on AI tokens |
| Checkout pages and offers | 20 pages, 20 offers (page 1 only) | 282 pages, 144 offers, 3 split tests | 14.1x coverage |
| Zenith CMS landing pages | 30 pages, wrong active count | 96 pages, exact live window counts | 3.2x coverage |
| Klaviyo coverage | 100 campaigns, 10 lists, 10 segments | 226 campaigns, 20 flows, 13 lists, 45 segments | 2.3x to 4.5x coverage |
| Live accuracy audit | None | `zenith_sync_verify` checks all 9/9 sources live | Full visibility |
| Default timezone | Mixed UTC / local | Philippine Time (Asia/Manila, GMT+8) everywhere | Zero mental math |

## 3. Architecture: Two-layer shared + private model

To keep cost low while protecting every teammate's privacy, data is split into two layers inside Cloudflare D1:

- **Shared company layer (`__workspace__`)**: Synced once in the background for the entire team. Covers Zenith CMS, WordPress, Amare Checkout (pages, offers, split tests), Klaviyo, public Monday boards, and public Pumble channels. Every teammate gets instant reads and briefs on Day 1 without pasting any API keys.
- **Per-user private layer (`user_id` scoped)**: Strictly isolated per `@amaregroup.ph` account. Holds each person's own AES-256-GCM encrypted credentials, personal Gmail, Google Drive, Amare Work DMs/channels, private Pumble DMs, GitHub PAT, and personal open asks. No teammate can ever read another teammate's private DMs, emails, or cookies.

### Shared reads + personal attribution for writes

- **Reads** check the teammate's personal credential first, then fall back to `__workspace__` for shared company services.
- **Writes** (editing a WordPress page, updating CMS content, moving a Monday card, posting in Pumble or Amare Work) require the teammate's own connected account so every change is attributed to them personally and governed by their real upstream permissions.
- **Full CRUD enabled** across tools with redacted write-argument audit logging in D1.

## 4. Universal AI client support

- **Non-technical marketers (ChatGPT web, Claude web, Claude Desktop)**: Zero CLI, zero tokens to copy. Paste one MCP URL (`https://mcp.tryzenith.ph/mcp`), sign in with your `@amaregroup.ph` account via OAuth 2.1, and start asking questions.
- **Engineers and power users (Codex, Claude Code, Cursor, Devin, OpenCode)**: Mint a personal `zmcp_...` token in the web portal and run one setup script (or paste one prompt to their agent) that wires Zenith Cloud MCP and removes all legacy local MCP configs automatically.

## 5. Infrastructure cost

Runs entirely on a single Cloudflare Workers Paid plan ($5/month base, zero overages expected even for a 15-person team because shared sources sync once):

- Cloudflare Workers Paid base: **$5 / month**
- Browser Run (Checkout admin paging every 4h): ~1.9 hours / month (10 hours included)
- Cloudflare D1 storage and writes: ~10 MB / ~5M writes (5 GB / 50M writes included)
- Cloudflare KV & R2: <2% of monthly included limits
- Total expected hosting cost: **$5 / month** for the whole team

## 6. Rollout plan

1. **Phase 1 (Staging validation)**: Deploy from this private repo to staging, connect shared `__workspace__` credentials, verify `zenith_sync_verify` passes 9/9, and test both OAuth (ChatGPT/Claude) and personal API tokens (Codex/Claude Code) with 2 pilot users.
2. **Phase 2 (Official Amare Cloudflare deploy)**: Move deployment to Amare's Cloudflare account on `mcp.tryzenith.ph` and `auth.tryzenith.ph`, transfer or mirror the repo under `amaregroupph`, and set `ALLOWED_EMAIL_DOMAINS=amaregroup.ph`.
3. **Phase 3 (Team onboarding & legacy retirement)**: Share `docs/ONBOARDING.md` with marketing and engineering. Marketers connect via 1 URL in 2 minutes; coding-agent users run `scripts/setup-team-client.mjs` to remove legacy local MCPs cleanly.
