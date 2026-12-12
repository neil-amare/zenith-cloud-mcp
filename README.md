# Zenith Cloud MCP

Official multi-user Cloudflare Workers MCP gateway for the Zenith team. Runs background sync on Cloudflare cron during Manila work hours (chat every 5 min, CMS/Monday/WordPress/Klaviyo/Google every 30 min, Amare Checkout every 4 hr) and serves every AI tool over Streamable HTTP + OAuth 2.1 with Philippine Time (`Asia/Manila`, GMT+8) defaults.

- **Team rollout proposal**: [PROPOSAL.md](./PROPOSAL.md)
- **Multi-user architecture & schema**: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- **Team onboarding (ChatGPT, Claude, Codex, Cursor, Devin)**: [docs/ONBOARDING.md](./docs/ONBOARDING.md)

## Deploying to Cloudflare (Staging or Official Amare Account)

1. Copy the example wrangler configs and fill in your Cloudflare `account_id`, D1 `database_id`, KV `id`, and domain routes:

```bash
cp wrangler.auth.jsonc.example wrangler.auth.jsonc
cp wrangler.mcp.jsonc.example wrangler.mcp.jsonc
```

2. Create Cloudflare resources (one-time):

```bash
npx wrangler d1 create zenith-cloud-mcp
npx wrangler kv namespace create ZENITH_MCP_KV
npx wrangler r2 bucket create zenith-cloud-mcp-artifacts
```

3. Apply all 9 D1 migrations in order:

```bash
for f in migrations/0001_init.sql migrations/0002_intelligence.sql migrations/0003_always_on_sync.sql migrations/0004_locks_and_reliability.sql migrations/0005_amare_pumble_reliability.sql migrations/0006_multi_user.sql migrations/0007_fts_and_feed_isolation.sql migrations/0008_v2_turbo_search_and_indexes.sql migrations/0009_multi_user_isolation_and_sessions.sql; do
  npx wrangler d1 execute zenith-cloud-mcp --remote -c wrangler.mcp.jsonc --file="$f"
done
```

4. Set required Worker secrets:

```bash
# Shared across both workers
npx wrangler secret put VAULT_KEY -c wrangler.auth.jsonc
npx wrangler secret put VAULT_KEY -c wrangler.mcp.jsonc
npx wrangler secret put INGEST_TOKEN -c wrangler.auth.jsonc
npx wrangler secret put INGEST_TOKEN -c wrangler.mcp.jsonc

# Auth worker only
npx wrangler secret put SESSION_SECRET -c wrangler.auth.jsonc
# Optional invite gate for signup
npx wrangler secret put TEAM_INVITE_CODE -c wrangler.auth.jsonc

# Optional direct Google OAuth (Gmail + Drive directly via Google Cloud, zero third-party middleware)
npx wrangler secret put GOOGLE_CLIENT_ID -c wrangler.auth.jsonc
npx wrangler secret put GOOGLE_CLIENT_SECRET -c wrangler.auth.jsonc
npx wrangler secret put GOOGLE_CLIENT_ID -c wrangler.mcp.jsonc
npx wrangler secret put GOOGLE_CLIENT_SECRET -c wrangler.mcp.jsonc
```

5. Verify locally and deploy both Workers:

```bash
npm run typecheck && npm test
npm run deploy
```

6. Sign up with your admin `@amaregroup.ph` email at `/signup`, switch to the **Workspace Shared Sync Vault** tab on `/connections`, connect the shared company read accounts, and verify live with `zenith_sync_verify`.
