# Architecture: Zenith Cloud MCP

## System overview

Zenith Cloud MCP consists of three Cloudflare Workers connected through private service bindings.

1. **`zenith-cloud-mcp-auth`** (`src/auth/index.ts`):
   - Multi-user `@amaregroup.ph` signup/login with PBKDF2-SHA256 password hashing (100,000 iterations) and HMAC-signed HttpOnly cookies.
   - OAuth 2.1 Authorization Server with PKCE S256 and Dynamic Client Registration (`/.well-known/oauth-authorization-server`, `/oauth/register`, `/authorize`, `/oauth/token`) for ChatGPT, Claude, and Composio.
   - Personal API token management (`zmcp_...`, stored as SHA-256 hashes in `user_api_tokens`) for CLI/coding agents.
   - Per-user `/connections` web portal for AES-256-GCM encrypted credentials, plus an admin tab for the shared `__workspace__` sync vault.
2. **`zenith-cloud-mcp-gateway`** (`src/mcp/index.ts`):
   - Stateless Streamable HTTP MCP server (`POST /mcp`) plus authenticated `GET /api/brief/latest`.
   - Resolves the caller from OAuth 2.1 bearer token (via Service Binding to `AUTH_SERVER`) OR personal `zmcp_...` token.
   - Instantiates every connector scoped to the caller's `userId`.
   - Runs the tiered background sync cron (`*/5 * * * *`) under `__workspace__` with atomic D1 distributed locks (`distributed_locks`).
   - Enriches every tool response automatically with Philippine Time (`Asia/Manila`, GMT+8) `*PH` sibling fields and relative ages via `src/shared/timePh.ts`, while keeping D1 storage and cursors strictly UTC/epoch ms.

3. **`zenith-watchdog`** (`src/watchdog/index.ts`) reads the site inventory from the sync database. It queues page checks and records results in a separate health database. Auth and the gateway read results through `WATCHDOG`.

## Two-layer credential resolution

Defined in `src/shared/vault.ts` (`resolveCredentialForActor`):

| Service | Read behavior | Write behavior |
| --- | --- | --- |
| `zenith_cms` | User personal -> `__workspace__` | User personal only |
| `wordpress` | User personal -> `__workspace__` | User personal only |
| `checkout` | User personal -> `__workspace__` | User personal only |
| `monday` | User personal -> `__workspace__` | User personal only |
| `pumble` | User personal -> `__workspace__` | User personal only |
| `klaviyo_amare` | User personal -> `__workspace__` | User personal (or `__workspace__` if `ALLOW_SHARED_KLAVIYO_WRITE=true`) |
| `amare_work_web` / `amare_work_oauth` | User personal only (isolated) | User personal only |
| `github_amare` / `cloudflare_*` | User personal only (isolated) | User personal only |
| Composio (Gmail / Drive / Sheets) | Scoped by caller's `email` | Scoped by caller's `email` |

## D1 schema migrations

Run in order on a fresh D1 database:

1. `migrations/0001_init.sql` - Core normalized stores (Pumble, Monday, Checkout, `sync_state`, `audit_log`).
2. `migrations/0002_intelligence.sql` - `amare_posts`, `monday_updates`, `open_asks`, `source_snapshots`, `search_fts` (FTS5).
3. `migrations/0003_always_on_sync.sql` - `gmail_messages`, `drive_files`, `change_feed`.
4. `migrations/0004_locks_and_reliability.sql` - Atomic `distributed_locks` table.
5. `migrations/0005_amare_pumble_reliability.sql` - Soft-delete column on `amare_posts`.
6. `migrations/0006_multi_user.sql` - `users`, `user_api_tokens`, `user_credentials` (composite PK `(user_id, service)`), and `owner_user_id` columns on private tables.
7. `migrations/0007_fts_and_feed_isolation.sql` - `owner_user_id` isolation on `change_feed` and `search_fts` so private user docs never leak into another teammate's search or brief.
8. `0008_v2_turbo_search_and_indexes.sql` adds search tables, indexes and reply tracking.
9. `0009_multi_user_isolation_and_sessions.sql` adds session versions and per-user Gmail and Drive keys.
10. `0010_amare_pk_and_channel_policies.sql` adds per-user Amare keys and shared channel rules.

Watchdog has its own migration history in `migrations-watchdog/`. See the [deployment instructions](../README.md) for both databases.

## Tiered sync schedule (Manila work hours)

Defined in `selectScheduledTiers` (`src/shared/syncEngine.ts`):

- **Chat tier (Pumble, Amare Work)**: every 5 min from 09:00 to 02:00 PHT, every 15 min overnight.
- **Core tier (Gmail, Drive, Monday, WordPress, CMS, Klaviyo)**: every 30 min during active hours, every 60 min overnight.
- **Checkout Browser Run tier**: every 4 hours at minute `:10` (staggered off `:00`).
- **Daily reconcile, FTS rebuild, R2 prune, health alerts**: `00:15 UTC` (`08:15 PHT`).
