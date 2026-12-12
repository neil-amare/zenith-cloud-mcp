import { skippedSharedSyncs, visibleOwnerSql, visibleSyncStates } from "../shared/syncScope.js";
import { OAuthResourceServer, type AuthorizationServerBinding } from "@cloudflare/workers-oauth-provider";
import { CheckoutConnector } from "../connectors/checkout.js";
import { MondayConnector, type MondayIngestPayload } from "../connectors/monday.js";
import { PumbleConnector, type PumbleIngestPayload } from "../connectors/pumble.js";
import { sha256Hex, timingSafeEqual } from "../shared/crypto.js";
import { listAllSyncStates, rebuildFtsFromStore, searchRepairPending, updateSyncState } from "../shared/intelligence.js";
import { attachPhTimestamps, formatPhDateStamp } from "../shared/timePh.js";
import { getUserById, listActiveUsersWithService, resolveUserByApiToken, WORKSPACE_USER_ID } from "../shared/users.js";
import {
  rebuildCloudDigest,
  runSyncSources,
  selectScheduledTiers,
  type SyncEngineDeps,
  type SyncSourceName,
} from "../shared/syncEngine.js";
import { listVaultSummaries, logAudit } from "../shared/vault.js";
import { runInPortalNotificationTick } from "../shared/portalInbox.js";
import {
  createEngineDeps,
  GATEWAY_VERSION,
  handleMcpRequest,
  invalidateMcpReadCaches,
  resetMcpHandlerCaches,
  type ActorContext,
  type GatewayDepsEnv,
} from "./handler.js";
export { SyncCoordinatorDO } from "../shared/syncCoordinator.js";

export interface AuthProps {
  userId: string;
  email?: string;
  role?: "admin" | "member";
  scopes: string[];
  sessionVersion?: number;
}

export interface McpEnv extends GatewayDepsEnv {
  AUTH_SERVER: AuthorizationServerBinding<AuthProps>;
  INGEST_TOKEN: string;
}

const TOKEN_VERIFY_TTL_MS = 60_000;
type CachedTokenAuth = { expiresAtMs: number; result: Awaited<ReturnType<AuthorizationServerBinding<AuthProps>["validateToken"]>> };
const tokenVerifyCache = new Map<string, CachedTokenAuth>();
const patActorCache = new Map<string, { expiresAtMs: number; actor: ActorContext }>();
type CachedBriefPack = { updatedAt?: string; etag?: string; markdown?: string; openAsks?: unknown[]; sourceHealth?: unknown[] };
const BRIEF_L1_TTL_MS = 15_000;
const BRIEF_L1_SWR_MS = 45_000;
const l1BriefByUser = new Map<string, { expiresAtMs: number; staleUntilMs: number; pack: CachedBriefPack }>();
const inflightBriefByUser = new Map<string, Promise<CachedBriefPack | null>>();
let cachedResourceServer: OAuthResourceServer<McpEnv, AuthProps> | null = null;
let cachedResourceServerKey = "";

export function resetGatewayIsolateCaches(): void {
  resetMcpHandlerCaches();
  tokenVerifyCache.clear();
  patActorCache.clear();
  l1BriefByUser.clear();
  inflightBriefByUser.clear();
  cachedResourceServer = null;
  cachedResourceServerKey = "";
}

async function sendOwnerAlert(env: McpEnv, deps: SyncEngineDeps, subject: string, body: string): Promise<{ sent: boolean; channel: string; error?: string }> {
  const alertEmail = (env.ALERT_EMAIL || "").trim().toLowerCase();
  if (!alertEmail) {
    return { sent: false, channel: "none", error: "ALERT_EMAIL is not configured" };
  }
  const accts = await deps.composio.listConnectedAccounts("gmail", alertEmail).catch(() => null);
  const acct = accts?.accounts?.find(
    (a) => a.status === "ACTIVE" && a.toolkit === "gmail" && String(a.userId || "").toLowerCase() === alertEmail,
  );
  if (acct) {
    try {
      await deps.composio.executeTool({
        toolSlug: "GMAIL_SEND_EMAIL",
        connectedAccountId: String(acct.id),
        userId: String(acct.userId),
        arguments: {
          recipient_email: alertEmail,
          subject,
          body,
          is_html: false,
        },
      });
      return { sent: true, channel: "composio_gmail" };
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      await logAudit(deps.db, "scheduler", "alert", "owner_alert_failed", false, 0, { channel: "composio_gmail", subject, error: errMsg });
      await updateSyncState(deps.db, "alerts", {
        status: "error",
        lastError: `Alert delivery failed (${subject}): ${errMsg}`,
        summary: { subject, channel: "composio_gmail", error: errMsg },
      }).catch(() => {});
      return { sent: false, channel: "composio_gmail", error: errMsg };
    }
  }
  const errMsg = `No active Composio Gmail account for ${alertEmail}`;
  await logAudit(deps.db, "scheduler", "alert", "owner_alert_failed", false, 0, { channel: "composio_gmail", subject, error: errMsg });
  await updateSyncState(deps.db, "alerts", {
    status: "error",
    lastError: `Alert delivery failed (${subject}): ${errMsg}`,
    summary: { subject, error: errMsg },
  }).catch(() => {});
  return { sent: false, channel: "none", error: errMsg };
}

function readBearer(req: Request): string | null {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const tok = auth.slice(7).trim();
  return tok || null;
}

function matchSecret(candidate: string | null, secret: string | undefined): boolean {
  const dummy = "0000000000000000000000000000000000000000";
  const matched = timingSafeEqual(candidate || "", secret || dummy);
  return Boolean(candidate && secret && matched);
}

function isIngestAuthorized(req: Request, env: McpEnv): boolean {
  return matchSecret(readBearer(req), env.INGEST_TOKEN);
}

function matchesIfNoneMatch(headerVal: string | null, currentEtag: string): boolean {
  if (!headerVal) return false;
  const stripWeak = (t: string) => t.trim().replace(/^W\//i, "");
  const target = stripWeak(currentEtag);
  for (const part of headerVal.split(",")) {
    const clean = part.trim();
    if (clean === "*" || stripWeak(clean) === target) return true;
  }
  return false;
}

async function resolveDirectActor(req: Request, env: McpEnv): Promise<ActorContext | null> {
  const tok = readBearer(req);
  if (!tok) return null;
  if (matchSecret(tok, env.INGEST_TOKEN)) {
    return { userId: WORKSPACE_USER_ID, actor: "workspace-admin-token", email: env.ALERT_EMAIL, role: "admin" };
  }
  if (tok.startsWith("zmcp_")) {
    const cacheKey = await sha256Hex(tok);
    const nowMs = Date.now();
    const hit = patActorCache.get(cacheKey);
    if (hit && hit.expiresAtMs > nowMs) return hit.actor;
    const user = await resolveUserByApiToken(env.DB, tok);
    if (user) {
      const actor: ActorContext = { userId: user.id, actor: user.email, email: user.email, role: user.role };
      if (patActorCache.size > 256) patActorCache.clear();
      patActorCache.set(cacheKey, { expiresAtMs: nowMs + 30_000, actor });
      return actor;
    }
  }
  return null;
}

function createResourceServer(env: McpEnv) {
  const key = `${env.MCP_SERVER_URL}|${env.AUTH_SERVER_URL}`;
  if (cachedResourceServer && cachedResourceServerKey === key) return cachedResourceServer;
  cachedResourceServerKey = key;
  cachedResourceServer = new OAuthResourceServer<McpEnv, AuthProps>({
    resourceMetadata: {
      resource: env.MCP_SERVER_URL,
      authorization_servers: [env.AUTH_SERVER_URL],
    },
    requiredScopes: ["mcp:read"],
    validateToken: (e) => async (resource: string, token: string) => {
      const cacheKey = await sha256Hex(`${resource}:${token}`);
      const nowMs = Date.now();
      const hit = tokenVerifyCache.get(cacheKey);
      const result = hit && hit.expiresAtMs > nowMs
        ? hit.result
        : await e.AUTH_SERVER.validateToken(resource, token);
      if (result) {
        const uid = (result.props as AuthProps | undefined)?.userId || result.userId;
        if (uid && uid !== WORKSPACE_USER_ID) {
          const u = await getUserById(e.DB, uid).catch(() => null);
          const tokenSv = (result.props as AuthProps | undefined)?.sessionVersion;
          if (!u || u.status !== "active" || (typeof tokenSv === "number" && u.sessionVersion !== tokenSv)) {
            tokenVerifyCache.delete(cacheKey);
            return null;
          }
          if (result.props) {
            result.props = { ...result.props, role: u.role };
          }
        }
        if (!hit || hit.expiresAtMs <= nowMs) {
          if (tokenVerifyCache.size > 256) tokenVerifyCache.clear();
          tokenVerifyCache.set(cacheKey, { expiresAtMs: nowMs + 15_000, result });
        }
      }
      return result;
    },
    handler: {
      fetch(request, e, ctx) {
        const userId = ctx.props?.userId || ctx.auth.userId || WORKSPACE_USER_ID;
        const email = ctx.props?.email;
        const role = ctx.props?.role || "member";
        const scopes = Array.isArray(ctx.props?.scopes) ? ctx.props.scopes : ctx.auth.scope;
        return handleMcpRequest(
          request,
          e,
          { userId, actor: email || userId, email, role, scopes },
          (p) => ctx.waitUntil(p),
        );
      },
    },
  });
  return cachedResourceServer;
}

async function loadBriefPack(env: McpEnv, userId: string): Promise<CachedBriefPack> {
  const existing = inflightBriefByUser.get(userId);
  if (existing) {
    const res = await existing;
    if (res) return res;
  }
  const promise = (async (): Promise<CachedBriefPack> => {
    const [latestObj, openAsks, states] = await Promise.all([
      env.ARTIFACTS.get("digests/latest.md"),
      env.DB
        .prepare(
          `SELECT id, source, source_ref, ask_text, owner, due_date, status, evidence_url, updated_at FROM open_asks WHERE status = 'open' AND ${visibleOwnerSql} ORDER BY updated_at DESC LIMIT 30`,
        )
        .bind(userId, WORKSPACE_USER_ID)
        .all(),
      listAllSyncStates(env.DB),
    ]);
    const markdown = latestObj ? await latestObj.text() : "";
    const updatedAt = latestObj?.uploaded?.toISOString() ?? new Date().toISOString();
    const sourceHealth = visibleSyncStates(states, userId);
    const hash = await sha256Hex(JSON.stringify([userId, updatedAt, markdown, openAsks.results, sourceHealth]));
    const etag = `"brief-${hash}"`;
    const pack: CachedBriefPack = { updatedAt, etag, markdown, openAsks: openAsks.results, sourceHealth };
    const nowMs = Date.now();
    if (l1BriefByUser.size > 64) l1BriefByUser.clear();
    l1BriefByUser.set(userId, { expiresAtMs: nowMs + BRIEF_L1_TTL_MS, staleUntilMs: nowMs + BRIEF_L1_SWR_MS, pack });
    return pack;
  })().finally(() => {
    inflightBriefByUser.delete(userId);
  });
  inflightBriefByUser.set(userId, promise);
  return promise;
}

export default {
  async fetch(request: Request, env: McpEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "zenith-cloud-mcp-gateway", version: GATEWAY_VERSION, multiUser: true, alwaysOnSync: true, mcpUrl: env.MCP_SERVER_URL, authUrl: env.AUTH_SERVER_URL });
    }

    if (url.pathname === "/.well-known/oauth-protected-resource") {
      return Response.json({
        resource: env.MCP_SERVER_URL,
        authorization_servers: [env.AUTH_SERVER_URL],
        scopes_supported: ["mcp:full", "mcp:read", "mcp:write"],
        bearer_methods_supported: ["header"],
      });
    }

    // Lightweight authenticated HTTP endpoint with ETag 304 + L1 SWR caching (scoped per userId)
    if (url.pathname === "/api/brief/latest" && request.method === "GET") {
      const briefActor = await resolveDirectActor(request, env);
      if (!briefActor) return new Response("Unauthorized", { status: 401 });
      const format = url.searchParams.get("format") || "markdown";
      const nowMs = Date.now();
      const hit = l1BriefByUser.get(briefActor.userId);
      let pack: CachedBriefPack;
      if (hit && hit.expiresAtMs > nowMs) {
        pack = hit.pack;
      } else if (hit && hit.staleUntilMs > nowMs) {
        ctx.waitUntil(loadBriefPack(env, briefActor.userId).catch(() => {}));
        pack = hit.pack;
      } else {
        pack = await loadBriefPack(env, briefActor.userId);
      }
      if (pack.etag && matchesIfNoneMatch(request.headers.get("if-none-match"), pack.etag)) {
        return new Response(null, { status: 304, headers: { ETag: pack.etag, "Cache-Control": "private, max-age=15" } });
      }
      if (format === "json") {
        return Response.json(
          attachPhTimestamps({
            updatedAt: pack.updatedAt ?? null,
            markdown: pack.markdown || "",
            openAsks: pack.openAsks || [],
            sourceHealth: pack.sourceHealth || [],
          }),
          { headers: { ...(pack.etag ? { ETag: pack.etag } : {}), "Cache-Control": "private, max-age=15" } },
        );
      }
      return new Response(pack.markdown || "No cloud digest generated yet.", {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          ...(pack.etag ? { ETag: pack.etag } : {}),
          "Cache-Control": "private, max-age=15",
        },
      });
    }

    if (url.pathname.startsWith("/api/ingest/") && request.method === "POST") {
      if (!isIngestAuthorized(request, env)) return new Response("Unauthorized", { status: 401 });
      const target = url.pathname.slice("/api/ingest/".length);
      if (target === "pumble") {
        const pumble = new PumbleConnector(env.DB, env.VAULT_KEY, env.PUMBLE_API_BASE_URL, env.BROWSER);
        const body = (await request.json()) as PumbleIngestPayload;
        const res = await pumble.ingestSnapshot(body);
        ctx.waitUntil(logAudit(env.DB, "ingest-bridge", "pumble", "ingest", true, 0, res));
        return Response.json({ ok: true, ...res });
      }
      if (target === "monday") {
        const monday = new MondayConnector(env.DB, env.VAULT_KEY, env.MONDAY_BASE_URL, env.BROWSER);
        const body = (await request.json()) as MondayIngestPayload;
        const res = await monday.ingestSnapshot(body);
        ctx.waitUntil(logAudit(env.DB, "ingest-bridge", "monday", "ingest", true, 0, res));
        return Response.json({ ok: true, ...res });
      }
      if (target === "checkout") {
        const checkout = new CheckoutConnector(env.DB, env.VAULT_KEY, env.BROWSER, env.AMARE_CHECKOUT_URL, env.AMARE_CHECKOUT_BRAND);
        const body = (await request.json()) as { kind: string; payload: unknown };
        const res = await checkout.ingestSnapshot(body.kind, body.payload);
        ctx.waitUntil(logAudit(env.DB, "ingest-bridge", "checkout", "ingest", true, 0, { kind: body.kind }));
        return Response.json(res);
      }
      return new Response("Unknown ingest target", { status: 404 });
    }

    // Admin-only single-source safe retry through the existing scheduler with DO lease and audit log
    if (url.pathname === "/api/admin/sync/retry" && request.method === "POST") {
      if (!isIngestAuthorized(request, env)) return new Response("Unauthorized", { status: 401 });
      const body = (await request.json().catch(() => null)) as { source?: string; actorEmail?: string; ownerUserId?: string } | null;
      const sharedSources: SyncSourceName[] = ["pumble", "monday", "wordpress", "checkout", "cms", "klaviyo"];
      const personalSources: SyncSourceName[] = ["amare", "gmail", "drive"];
      const src = String(body?.source || "").trim() as SyncSourceName;
      const isShared = sharedSources.includes(src);
      const isPersonal = personalSources.includes(src);
      if (!isShared && !isPersonal) return Response.json({ ok: false, error: "Invalid sync source" }, { status: 400 });
      const actorEmail = String(body?.actorEmail || "admin").trim().slice(0, 120);
      let targetOwner = WORKSPACE_USER_ID;
      if (isPersonal) {
        const reqOwner = String(body?.ownerUserId || "").trim();
        if (!reqOwner || reqOwner === WORKSPACE_USER_ID) {
          return Response.json({ ok: false, error: "Personal source retry requires a verified user ownerUserId" }, { status: 400 });
        }
        const ownerRec = await getUserById(env.DB, reqOwner).catch(() => null);
        if (!ownerRec || ownerRec.status !== "active") {
          return Response.json({ ok: false, error: "Unknown or inactive ownerUserId" }, { status: 404 });
        }
        targetOwner = ownerRec.id;
      } else if (body?.ownerUserId && body.ownerUserId !== WORKSPACE_USER_ID) {
        return Response.json({ ok: false, error: "Shared sources must run under workspace scope" }, { status: 400 });
      }
      const deps = createEngineDeps(env, targetOwner);
      const res = await runSyncSources(deps, [src], { keyword: "zenith", refreshLive: true, useLease: true, triggerKind: "admin_retry", actor: actorEmail });
      invalidateMcpReadCaches();
      l1BriefByUser.clear();
      const raw = (res[src] || {}) as Record<string, unknown>;
      const status = String(raw.status || "error");
      const safeSummary = {
        status,
        fetchedCount: typeof raw.fetchedCount === "number" ? raw.fetchedCount : null,
        expectedCount: typeof raw.expectedCount === "number" ? raw.expectedCount : null,
        feedInserted: typeof raw.feedInserted === "number" ? raw.feedInserted : 0,
        reason: typeof raw.reason === "string" ? raw.reason.slice(0, 120) : null,
        error: typeof raw.error === "string" ? raw.error.slice(0, 200) : typeof raw.lastError === "string" ? raw.lastError.slice(0, 200) : null,
      };
      const succeeded = status === "complete";
      await logAudit(env.DB, actorEmail, src, "admin_sync_retry", succeeded, 0, { source: src, scope: isShared ? "shared" : "personal", ...safeSummary });
      return Response.json({ ok: succeeded, source: src, result: safeSummary });
    }

    if (url.pathname === "/mcp") {
      const directActor = await resolveDirectActor(request, env);
      if (directActor) {
        return handleMcpRequest(request, env, directActor, (p) => ctx.waitUntil(p));
      }
    }

    const resourceServer = createResourceServer(env);
    return resourceServer.fetch(request, env, ctx);
  },

  async scheduled(controller: ScheduledController, env: McpEnv, _ctx: ExecutionContext): Promise<void> {
    const deps = createEngineDeps(env);
    const now = new Date(controller.scheduledTime || Date.now());
    const { runChat, runHourly, runCheckout, runDaily, toRun } = selectScheduledTiers(now);
    const recSources: SyncSourceName[] = runDaily ? ["monday", "wordpress", "cms", "klaviyo"] : [];
    const skipped = await skippedSharedSyncs(env.DB).catch(async error => {
      await logAudit(env.DB, "scheduler", "sync", "retry_lookup_failed", false, 0, { error: String(error) });
      return [];
    });
    for (const source of [...skipped, ...recSources]) {
      if (!toRun.includes(source)) toRun.push(source);
    }

    const results = await runSyncSources(deps, toRun, { keyword: "zenith", refreshLive: true, maxGmailPages: 4, useLease: true });
    if (toRun.length > 0) {
      const totalInserted = Object.values(results).reduce((acc, r) => acc + Number((r as { feedInserted?: number }).feedInserted || 0), 0);
      if (totalInserted > 0 && env.CACHE_KV) {
        await env.CACHE_KV.put("search:version", String(Date.now())).catch(() => {});
      }
      invalidateMcpReadCaches();
      l1BriefByUser.clear();

      // Rebuild digests/latest.md + daily digest whenever new changes arrived or on the hourly tick
      if (totalInserted > 0 || runHourly || runCheckout) {
        await rebuildCloudDigest(deps, 24).catch(async (e) => {
          await logAudit(env.DB, "scheduler", "digest", "rebuild_failed", false, 0, { error: String(e) });
        });
      }
    }

    // In-portal scheduled digests & due/escalation reminders (strictly opt-in, PH quiet-hours & dedupe enforced; zero external messages)
    await runInPortalNotificationTick(env.DB, now.getTime()).catch(() => {});

    // Per-user private background sync (strictly scoped by owner_user_id so no cross-user data leaks)
    if (runChat) {
      const amareUsers = await listActiveUsersWithService(env.DB, ["amare_work_web", "amare_work_oauth"]).catch(() => []);
      const batchSize = 15;
      const tickBucket = Math.floor(now.getTime() / (5 * 60_000));
      const startIdx = amareUsers.length > batchSize ? (tickBucket * batchSize) % amareUsers.length : 0;
      const amareBatch = amareUsers.length <= batchSize
        ? amareUsers
        : [...amareUsers.slice(startIdx), ...amareUsers.slice(0, startIdx)].slice(0, batchSize);
      for (const u of amareBatch) {
        const userDeps = createEngineDeps(env, u.id);
        const uRes = await runSyncSources(userDeps, ["amare"], { refreshLive: true, useLease: true }).catch(() => ({} as Record<string, Record<string, unknown>>));
        // Check 30-day Amare Work SMS deadline alert for this user (0..3 days remaining)
        const awRes = uRes.amare as { daysUntilFullSignIn?: number | null; fullSignInBy?: string | null } | undefined;
        if (
          awRes?.daysUntilFullSignIn !== null &&
          awRes?.daysUntilFullSignIn !== undefined &&
          awRes.daysUntilFullSignIn >= 0 &&
          awRes.daysUntilFullSignIn <= 3 &&
          env.CACHE_KV &&
          u.email.toLowerCase() === (env.ALERT_EMAIL || "").trim().toLowerCase()
        ) {
          const deadlineKey = (awRes.fullSignInBy || now.toISOString()).slice(0, 10);
          const alertKey = `alert:aw:fullsignin:${u.id}:${deadlineKey}:${Math.max(0, Math.floor(awRes.daysUntilFullSignIn))}`;
          if (!(await env.CACHE_KV.get(alertKey))) {
            const sent = await sendOwnerAlert(
              env,
              deps,
              `[${env.BRAND_NAME || "Zenith"} Cloud MCP] Amare Work 30-day SMS renewal due in ${awRes.daysUntilFullSignIn}d`,
              `Amare Work's 30-day full sign-in cap (${awRes.fullSignInBy}) is coming up. Open ${env.AUTH_SERVER_URL}/connections, click "1. Send SMS code", and enter the 6-digit code to renew both web and OAuth for another 30 days.`,
            );
            if (sent.sent) {
              await env.CACHE_KV.put(alertKey, "sent", { expirationTtl: 7 * 86400 });
            }
          }
        }
      }
    }

    if (runHourly) {
      const googleUsers = await listActiveUsersWithService(env.DB, ["google_workspace"]).catch(() => []);
      const batchSize = 15;
      const hourBucket = Math.floor(now.getTime() / (30 * 60_000));
      const startIdx = googleUsers.length > batchSize ? (hourBucket * batchSize) % googleUsers.length : 0;
      const googleBatch = googleUsers.length <= batchSize
        ? googleUsers
        : [...googleUsers.slice(startIdx), ...googleUsers.slice(0, startIdx)].slice(0, batchSize);
      for (const u of googleBatch) {
        const userDeps = createEngineDeps(env, u.id);
        await runSyncSources(userDeps, ["gmail", "drive"], { refreshLive: true, useLease: true }).catch(() => {});
      }
    }

    if (runDaily) {
      // Nightly full reconcile: refresh structured sources + rebuild FTS5 index and record lastFullReconcileAt
      const reconcileAt = now.toISOString();
      const postRecStates = await listAllSyncStates(env.DB).catch(() => []);
      for (const source of recSources) {
        const s = postRecStates.find(state => state.source === source);
        if (results[source]?.status !== "complete" || s?.status !== "complete") continue;
        const drift =
          s.expectedCount !== null && s.fetchedCount !== null ? Math.abs(s.expectedCount - s.fetchedCount) : 0;
        await env.DB.prepare(`UPDATE sync_state SET cursor_meta_json=json_set(cursor_meta_json,
          '$.lastFullReconcileAt',?1,'$.reconcileDrift',?2)
          WHERE source=?3 AND last_sync_at=?4 AND status='complete'`)
          .bind(reconcileAt, drift, s.source, s.lastSyncAt).run();
      }

      // Prune audit_log > 30d and change_feed > 60d
      const auditCutoff = new Date(Date.now() - 30 * 86400_000).toISOString();
      const feedCutoff = new Date(Date.now() - 60 * 86400_000).toISOString();
      await Promise.allSettled([
        env.DB.prepare("DELETE FROM audit_log WHERE ts < ?1").bind(auditCutoff).run(),
        env.DB.prepare("DELETE FROM change_feed WHERE ts < ?1").bind(feedCutoff).run(),
      ]);

      // Prune old timestamped JSON artifacts in R2 older than 14 days with cursor pagination (SE-29)
      const jsonCutoffMs = Date.now() - 14 * 86400_000;
      let listCursor: string | undefined;
      for (let page = 0; page < 15; page++) {
        const listed = await env.ARTIFACTS.list({ prefix: "digests/", limit: 200, ...(listCursor ? { cursor: listCursor } : {}) }).catch(() => null);
        if (!listed) break;
        const oldKeys = listed.objects
          .filter((o) => o.key.endsWith(".json") && o.key !== "digests/state.json" && o.uploaded.getTime() < jsonCutoffMs)
          .map((o) => o.key);
        if (oldKeys.length > 0) {
          await env.ARTIFACTS.delete(oldKeys).catch(async (e) => {
            await logAudit(env.DB, "scheduler", "r2_prune", "delete_failed", false, 0, { error: String(e), count: oldKeys.length });
          });
        }
        if (!listed.truncated || !listed.cursor) break;
        listCursor = listed.cursor;
      }

      // Send 1 daily digest alert if any source has >= 2 failures, count mismatch, stale sync, or vault entry expiring within 5d
      const states = await listAllSyncStates(env.DB).catch(() => []);
      const vaultRows = await listVaultSummaries(env.DB, WORKSPACE_USER_ID).catch(() => []);
      const issues: string[] = [];
      for (const s of states) {
        const expectedInterval = s.source === "checkout" ? 240 : s.source === "pumble" || s.source === "amare" ? 15 : 60;
        if (s.consecutiveFailures >= 2) {
          issues.push(`- ${s.source}: ${s.consecutiveFailures} consecutive failures (${s.lastError || s.status})`);
        } else if (s.expectedCount !== null && s.fetchedCount !== null && s.fetchedCount !== s.expectedCount) {
          issues.push(`- ${s.source}: count mismatch (fetched ${s.fetchedCount} vs expected ${s.expectedCount})`);
        } else if (s.ageMinutes !== null && s.ageMinutes > expectedInterval * 2) {
          issues.push(`- ${s.source}: stale (${s.ageMinutes}m old, limit ${expectedInterval * 2}m)`);
        }
      }
      for (const v of vaultRows) {
        if (!v.expiresAt) continue;
        const daysLeft = (Date.parse(v.expiresAt) - Date.now()) / 86400_000;
        if (Number.isFinite(daysLeft) && daysLeft <= 5) {
          issues.push(`- vault/${v.service}: expires in ${Math.max(0, Math.round(daysLeft * 10) / 10)}d (${v.expiresAt})`);
        }
      }
      if (issues.length > 0 && env.CACHE_KV) {
        const errAlertKey = `alert:sources:broken:${formatPhDateStamp(now)}`;
        if (!(await env.CACHE_KV.get(errAlertKey))) {
          const sent = await sendOwnerAlert(
            env,
            deps,
            `[${env.BRAND_NAME || "Zenith"} Cloud MCP] ${issues.length} sync health issue(s) need attention`,
            `Always-on sync health check flagged:\n\n${issues.join("\n")}\n\nInspect ${env.AUTH_SERVER_URL}/connections or run zenith_sync_verify.`,
          );
          if (sent.sent) {
            await env.CACHE_KV.put(errAlertKey, "sent", { expirationTtl: 86400 });
          }
        }
      }
    }

    if (runDaily || await searchRepairPending(env.DB)) {
      const completed = await rebuildFtsFromStore(env.DB, 12);
      invalidateMcpReadCaches();
      if (completed) await env.CACHE_KV?.put("search:version", String(Date.now()));
    }
  },
};
