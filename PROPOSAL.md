# Proposal: Official Zenith Cloud MCP

**Prepared for**: Reinart Bacalso and Zenith Leadership  
**Prepared by**: Neil Daquioag  
**Live pilot ready for testing**: `https://zenith-auth.zeian.cc/setup` (MCP endpoint: `https://zenith-mcp.zeian.cc/mcp`)  
**Source repo**: `https://github.com/neil-amare/zenith-cloud-mcp`

---

## Executive summary

Most of the Zenith marketing, copy, media buying, and engineering team now rely on AI tools daily (ChatGPT, Claude, Codex, Claude Code, Cursor, Devin). Today those AI agents either run without live Zenith context or rely on separate local browser scripts that stall, truncate at page 1, burn 40,000+ tokens per catch-up, and feed agents stale prices, schedules, and messages.

**Zenith Cloud MCP** replaces all 5 legacy local readers with one hosted, always-on Cloudflare Workers gateway that runs on Cloudflare cron during Manila work hours (9 AM to 2 AM PHT): chat sources (Pumble and Amare Work) every 5 minutes, structured systems (Zenith CMS, Monday, WordPress, Klaviyo, Gmail, Drive) every 30 minutes, and Amare Checkout every 4 hours. It is built, stress-tested end-to-end, verified **9/9 live against production systems**, and fits inside Amare's existing **$5/month Cloudflare Workers Paid plan** with zero extra cost.

**What we are asking to approve**:
1. Move the verified deployment onto Amare Group's Cloudflare account under `mcp.tryzenith.ph` and `auth.tryzenith.ph` ($0 incremental hosting cost on Amare's existing Workers Paid plan).
2. Create one Google Cloud Web OAuth Client ID for `@amaregroup.ph` so teammates get a 1-click **Sign in with Google** button for private Gmail and Drive (zero third-party middleware).
3. Roll out `https://auth.tryzenith.ph/setup` to the Zenith team so both non-technical marketers (ChatGPT / Claude web) and engineers (Codex / Claude Code / Cursor / Devin / T3 Code) connect in under 2 minutes.

---

## Measured performance: legacy local MCPs vs Zenith Cloud MCP

All numbers below were measured directly in production (5-run medians on Cloudflare Workers vs legacy local stdio browser sync).

| Metric | Legacy separate local MCPs | Official Zenith Cloud MCP | Measured improvement |
| --- | --- | --- | --- |
| Agent catch-up speed | ~90+ seconds (local Chrome scroll) | **35 ms warm / 125 ms cold** | **~700x+ faster** |
| AI tokens burned per catch-up | ~40,000+ tokens across 5 tools | **2,218 tokens** in one compact brief | **~18x fewer tokens** |
| Background sync AI token cost | Burned tokens on every manual sync | **0 AI tokens** (Cloudflare cron every 5 min) | **100% free on AI tokens** |
| Amare Checkout coverage | 20 pages, 20 offers (page 1 only) | **282 / 282 pages, 144 / 144 offers, 3 split tests** | **14.1x / 7.2x coverage** |
| Zenith CMS landing pages | 30 pages, ended Christmas sale marked active | **96 / 96 pages, exact live window counts** (4 live, 1 draft) | **3.2x + exact status** |
| Klaviyo coverage | 100 campaigns, 10 lists, 10 segments | **226 email campaigns, 20 flows, 13 lists, 45 segments** | **2.3x to 4.5x coverage** |
| Monday.com coverage | Blank owner/due columns, corrupted comments | **729 / 729 visible items, all columns, 0 corrupted updates** | **Complete and clean** |
| WordPress coverage | Naive local timestamps, no delete events | **103 / 103 pages, UTC-normalized + PH time display** | **Complete and accurate** |
| Cross-source search (FTS5 v2) | None (search 5 separate tools manually) | **38 ms warm** across all 9 systems in one call | **All-in-one search** |
| Accuracy audit and error honesty | Silent failures marked complete | Built-in live **`zenith_sync_verify` (9/9 passing)** | **Zero silent drift** |
| Timezone output | Mixed UTC, PH local, and raw epoch numbers | **Philippine time (Asia/Manila, GMT+8)** everywhere | **Zero mental math** |

---

## Security, privacy, and multi-user isolation (stress-tested live)

Zenith Cloud MCP uses a strict **two-layer data model** designed specifically for a company team where every employee has different permissions:

1. **Shared company layer (`__workspace__`)**: Synced once in the background for everyone (Zenith CMS, WordPress, Amare Checkout, Klaviyo, public Monday boards, public Pumble channels). Teammates get instant, accurate reads on Day 1 without sharing or pasting company keys.
2. **Per-user private layer (`user_id` scoped)**: Strictly isolated in D1 per `@amaregroup.ph` account. Holds each person's AES-256-GCM encrypted credentials, private Amare Work DMs, personal Gmail, personal Google Drive, and personal open asks.
   - **Live isolation proof**: Tested with a second teammate account. Private search across Amare Work, Gmail, and Drive returned **0 leaks** while shared Pumble/Monday search returned **14 hits**.
3. **Personal attribution for writes**: Reading shared company systems works automatically, while editing a WordPress page, CMS entry, Monday card, or Pumble message requires the teammate's own connected login so every edit is attributed to them personally and governed by their real upstream permissions.
4. **Access controls**:
   - Signup restricted strictly to verified `@amaregroup.ph` admin invite links (nobody can spoof a company email or self-assign admin).
   - Admin Team tab on `/connections` lets leadership mint 7-day invite links, issue 1-time 30-minute password reset links, promote/demote admins, or disable a departing employee (immediately invalidating sessions, OAuth grants, and API tokens via `session_version`).
   - Shared background sync excludes personal 1:1 Pumble DMs and private Monday boards, and private sync artifacts are stored under per-user R2 prefixes.
   - Same-origin CSRF guards on all portal POST routes, bounded JSON-RPC batches (max 50), and scrubbed write-argument audit logs in D1.

---

## Zero-friction onboarding for non-technical marketers and engineers

No one on the team has to clone a repo, install Node, use Bitwarden, or have owner/admin permissions on Monday or Pumble.

- **Non-technical marketers (ChatGPT web, Claude web, Claude Desktop)**:
  1. Create an `@amaregroup.ph` account on `/signup` (30 seconds).
  2. Paste one MCP URL (`https://mcp.tryzenith.ph/mcp`) into Connectors and click Approve (standard OAuth 2.1).
  3. Ask *"Give me today's Zenith brief in Philippine time."*
- **Engineers and power users (Codex, Claude Code, Cursor, Devin, OpenCode, T3 Code)**:
  1. Mint a personal `zmcp_...` token on `/connections`.
  2. Run the hosted 1-line installer (`curl -fsSL https://auth.tryzenith.ph/install.mjs`) or paste the 1-click setup prompt into their agent. It scans for old legacy local MCPs, asks 3 quick multiple-choice questions in one batch, replaces the legacy configs cleanly, and verifies live.
- **Employee-ready personal connections (zero owner permissions required)**:
  - **Zenith CMS**: 1-click OAuth sign-in.
  - **Amare Work**: Hosted 1-click SMS login + automatic 30-day OAuth renewal.
  - **Monday.com**: Hosted browser login or 1-click Google-SSO bookmark sync.
  - **Pumble**: 1-click browser bookmark sync (no workspace owner API addon needed).
  - **Google Workspace (Gmail and Drive)**: Direct official Google OAuth 2.0 (zero Composio or third-party middleware).
  - Every card on `/connections` includes a live **Test live** button and shows the last sync time in Philippine time.

---

## Monthly hosting cost breakdown

Because shared company sources sync once for the entire team instead of once per employee, a 15-person team stays comfortably inside a single Cloudflare Workers Paid plan (**$5/month total, zero overages**):

| Cloudflare Resource | Monthly team usage | Workers Paid included | Share used |
| --- | --- | --- | --- |
| Browser Run (Checkout every 4h) | ~1.9 hours, 1 browser at a time | 10 hours, 10 concurrent | ~19% |
| D1 database writes | ~5M rows | 50M rows | ~10% |
| D1 database storage | ~10 MB | 5 GB | <1% |
| Workers KV writes/deletes | ~25k ops | 1M ops | ~2.5% |
| Worker CPU and requests | ~0.5M CPU ms, ~20k reqs | 30M CPU ms, 10M reqs | <2% |
| **Total monthly infrastructure cost** | **$5 / month (base plan)** | Already on Amare CF | **$0 extra** |

---

## Rollout checklist (once approved by Reinart)

1. **Cloudflare cutover (10 minutes)**: Deploy `zenith-auth` and `zenith-mcp` to Amare Group Cloudflare (`318515b6622b77875bd180c32ab8a7d8`) with custom domains `auth.tryzenith.ph` and `mcp.tryzenith.ph`, apply all 9 D1 migrations (`0001` through `0009`), run `zenith_rebuild_search_index`, and verify `zenith_sync_verify` passes **9/9**.
2. **Direct Google OAuth (5 minutes)**: Create one Google Cloud Web OAuth Client ID with redirect URI `https://auth.tryzenith.ph/connect/google/callback` and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
3. **Team launch (1 day)**: Share `https://auth.tryzenith.ph/setup` in Pumble with marketing and engineering. Marketers connect ChatGPT/Claude in 2 minutes; coding-agent users cut over from legacy local MCPs in one command.
