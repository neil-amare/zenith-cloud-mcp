import { extractSetCookies, mergeSetCookies } from "../shared/cookies.js";
import { humanHeaders, humanPause } from "../shared/human.js";
import { deleteFtsDocKeys, normalizeIsoUtc, safeJsonParse, upsertFtsDocs } from "../shared/intelligence.js";
import { upsertVerifiedIdentityLink } from "../shared/identityLinks.js";
import { scrubSecrets } from "../shared/redaction.js";
import { assertSameOriginPath } from "../shared/urlGuard.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import { getCredential, putCredential, resolveCredentialForActor } from "../shared/vault.js";

const BOARD_SYNC_VERSION = "2026-04";
const ITEM_FIELDS = `
  id name state created_at updated_at
  creator { name }
  parent_item { id }
  group { id title }
  column_values(capabilities: [CALCULATED]) { id text value type ... on MirrorValue { display_value } ... on BoardRelationValue { display_value } }
`;

export function stripHtmlTags(s: string): string {
  return s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export interface NormalizedMondayColumn {
  id: string;
  title: string;
  type: string;
  doneLabels?: string[];
}

/** Parse Monday status column settings_str (`done_colors` + `labels`) into done label titles. Returns undefined when metadata is absent. */
export function extractDoneLabelsFromSettings(settingsStr: unknown): string[] | undefined {
  if (typeof settingsStr !== "string" || !settingsStr.trim()) return undefined;
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(settingsStr) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object") return undefined;
  const rawDone = parsed.done_colors;
  const rawLabels = parsed.labels;
  if (!Array.isArray(rawDone) || !rawLabels || typeof rawLabels !== "object") return undefined;
  const labelMap = rawLabels as Record<string, unknown>;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const idx of rawDone) {
    const key = String(idx);
    const rawTitle = labelMap[key];
    if (typeof rawTitle !== "string") continue;
    const title = rawTitle.trim();
    if (!title) continue;
    const lower = title.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(title);
  }
  return out;
}

/** Extract linked subitem board IDs from Monday subtasks column settings_str (`boardIds`). */
export function extractSubitemBoardIds(columns: unknown[]): string[] {
  const ids = new Set<string>();
  for (const raw of columns) {
    if (!raw || typeof raw !== "object") continue;
    const col = raw as { type?: string; settings_str?: unknown };
    if (String(col.type || "").toLowerCase() !== "subtasks") continue;
    if (typeof col.settings_str !== "string" || !col.settings_str.trim()) continue;
    try {
      const parsed = JSON.parse(col.settings_str) as { boardIds?: unknown[] };
      if (Array.isArray(parsed?.boardIds)) {
        for (const bid of parsed.boardIds) {
          const clean = String(bid ?? "").trim();
          if (/^\d+$/.test(clean)) ids.add(clean);
        }
      }
    } catch {}
  }
  return [...ids];
}

/** Normalize Monday board columns for storage in monday_boards.columns_json, attaching doneLabels on status columns when available. */
export function normalizeBoardColumns(columns: unknown[]): NormalizedMondayColumn[] {
  const out: NormalizedMondayColumn[] = [];
  for (const raw of columns) {
    if (!raw || typeof raw !== "object") continue;
    const col = raw as { id?: unknown; title?: unknown; type?: unknown; settings_str?: unknown; doneLabels?: unknown };
    const id = String(col.id || "").trim();
    if (!id) continue;
    const title = String(col.title || id).trim();
    const type = String(col.type || "").trim();
    const entry: NormalizedMondayColumn = { id, title, type };
    const isStatusCol = type.toLowerCase() === "status" || type.toLowerCase() === "color";
    if (isStatusCol) {
      if (typeof col.settings_str === "string") {
        const doneLabels = extractDoneLabelsFromSettings(col.settings_str);
        if (doneLabels !== undefined) entry.doneLabels = doneLabels;
      } else if (Array.isArray(col.doneLabels)) {
        entry.doneLabels = col.doneLabels.map((x) => String(x || "").trim()).filter(Boolean);
      }
    }
    out.push(entry);
  }
  return out;
}

function compactColumns(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null || v === undefined || v === "") continue;
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed && trimmed !== "{}" && trimmed !== "[]") out[k] = trimmed.slice(0, 240);
    } else if (typeof v === "object") {
      const rec = v as { text?: string; label?: string; value?: string };
      const txt = String(rec.text || rec.label || rec.value || "").trim();
      if (txt) out[k] = txt.slice(0, 240);
    } else {
      out[k] = String(v);
    }
  }
  return out;
}

export interface MondayCreds {
  cookieHeader?: string;
  baseUrl?: string;
  apiToken?: string;
  csrfToken?: string;
  email?: string;
  password?: string;
}

export interface MondayIngestPayload {
  boards?: Array<{
    id: string;
    name: string;
    state?: string;
    kind?: string;
    description?: string;
    itemsCount?: number;
    workspaceId?: string;
    groups?: unknown[];
    columns?: unknown[];
  }>;
  items?: Array<{
    id: string;
    boardId: string;
    name: string;
    group?: string | { id?: string; title?: string };
    creator?: string;
    parentId?: string | null;
    archived?: boolean;
    deleted?: boolean;
    createdAt?: string;
    updatedAt?: string;
    columnValues?: Record<string, unknown>;
  }>;
  summary?: Record<string, unknown>;
}

export class MondayConnector {
  private reloginPromise: Promise<MondayCreds | null> | null = null;

  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly defaultBaseUrl: string,
    private readonly browserBinding?: Fetcher,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly authPortalUrl = "",
  ) {}

  async reLoginViaBrowser(): Promise<MondayCreds | null> {
    if (this.reloginPromise) return this.reloginPromise;
    this.reloginPromise = this.reLoginViaBrowserImpl().finally(() => {
      this.reloginPromise = null;
    });
    return this.reloginPromise;
  }

  async loginWithCredentials(email: string, password: string, expectedAccountEmail?: string): Promise<{ ok: boolean; userName?: string; error?: string; identityLinked?: boolean }> {
    if (!this.browserBinding) return { ok: false, error: "Cloudflare Browser Run binding is not configured" };
    const baseUrl = this.defaultBaseUrl.replace(/\/+$/, "");
    const { launch } = await import("@cloudflare/playwright");
    const browser = await launch(this.browserBinding as never);
    try {
      const context = await browser.newContext({
        viewport: { width: 1366, height: 900 },
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      });
      const page = await context.newPage();
      await page.goto(`${baseUrl}/auth/login_monday`, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await humanPause(700, 1200);
      const emailInp = page.locator('input[type="email"], input[name="email"], input#user_email').first();
      if ((await emailInp.count()) > 0) {
        await emailInp.fill(email);
        const nextBtn = page.locator('button[type="submit"], button:has-text("Next")').first();
        if ((await nextBtn.count()) > 0) await nextBtn.click();
        await humanPause(900, 1400);
      }
      const pwInp = page.locator('input[type="password"]').first();
      if ((await pwInp.count()) > 0) {
        await pwInp.fill(password);
        const submitBtn = page.locator('button[type="submit"]').first();
        if ((await submitBtn.count()) > 0) await submitBtn.click();
        await humanPause(2600, 3600);
      }
      const cookies = await context.cookies([baseUrl, "https://monday.com", "https://auth.monday.com"]);
      const relevant = cookies.filter((c) => /monday\.com$/i.test(c.domain) && c.name && c.value);
      if (relevant.length === 0) return { ok: false, error: "No Monday session cookies returned (check email/password or if your account uses Google Sign-In)" };
      const map = new Map<string, string>();
      for (const c of relevant) map.set(c.name, c.value);
      const cookieHeader = [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
      const verifyRes = await fetch(`${baseUrl}/v2`, {
        method: "POST",
        headers: humanHeaders(baseUrl, { Cookie: cookieHeader, "Content-Type": "application/json", "api-version": "2025-04" }),
        body: JSON.stringify({ query: "query { me { id name email } }" }),
        signal: AbortSignal.timeout(15_000),
      }).catch(() => null);
      const verifyJson = verifyRes && verifyRes.ok
        ? ((await verifyRes.json().catch(() => null)) as { data?: { me?: { id?: string; name?: string; email?: string } }; errors?: unknown[] } | null)
        : null;
      if (!verifyJson?.data?.me?.id || (Array.isArray(verifyJson.errors) && verifyJson.errors.length > 0)) {
        return { ok: false, error: "Monday login did not complete (wrong password, 2FA, or Google Sign-In required). Use Browser Session Sync below if you sign in with Google." };
      }
      const providerEmail = String(verifyJson.data.me.email || "").trim().toLowerCase();
      const expected = String(expectedAccountEmail || "").trim().toLowerCase();
      if (this.userId !== WORKSPACE_USER_ID && expected && (!providerEmail || providerEmail !== expected)) {
        return { ok: false, error: "Signed-in Monday account email does not match your Zenith account." };
      }
      const updated: MondayCreds = { email, password, baseUrl, cookieHeader, csrfToken: undefined };
      await putCredential(
        this.db,
        this.vaultKey,
        "monday",
        "session_cookie",
        updated,
        { email, userName: verifyJson.data.me.name, connectedVia: "hosted_browser_login", cookieCount: relevant.length },
        null,
        this.userId,
      );
      let identityLinked = false;
      if (this.userId !== WORKSPACE_USER_ID && providerEmail && (!expected || providerEmail === expected)) {
        identityLinked = await upsertVerifiedIdentityLink(this.db, {
          userId: this.userId,
          service: "monday",
          externalId: String(verifyJson.data.me.id),
          externalEmail: providerEmail,
          displayName: verifyJson.data.me.name || "",
          verifiedBy: "provider_api",
        });
      }
      return { ok: true, userName: verifyJson.data.me.name || email, identityLinked };
    } finally {
      await browser.close().catch(() => {});
    }
  }

  private async reLoginViaBrowserImpl(): Promise<MondayCreds | null> {
    if (!this.browserBinding) return null;
    const cred = await resolveCredentialForActor<MondayCreds>(this.db, this.vaultKey, "monday", this.userId, "read");
    if (!cred?.data.email || !cred?.data.password) return null;
    const baseUrl = (cred.data.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const { launch } = await import("@cloudflare/playwright");
    const browser = await launch(this.browserBinding as never);
    try {
      const context = await browser.newContext({
        viewport: { width: 1366, height: 900 },
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      });
      const page = await context.newPage();
      await page.goto(`${baseUrl}/auth/login_monday`, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await humanPause(700, 1200);
      const emailInp = page.locator('input[type="email"], input[name="email"], input#user_email').first();
      if ((await emailInp.count()) > 0) {
        await emailInp.fill(cred.data.email);
        const nextBtn = page.locator('button[type="submit"], button:has-text("Next")').first();
        if ((await nextBtn.count()) > 0) await nextBtn.click();
        await humanPause(900, 1400);
      }
      const pwInp = page.locator('input[type="password"]').first();
      if ((await pwInp.count()) > 0) {
        await pwInp.fill(cred.data.password);
        const submitBtn = page.locator('button[type="submit"]').first();
        if ((await submitBtn.count()) > 0) await submitBtn.click();
        await humanPause(2500, 3500);
      }
      const cookies = await context.cookies([baseUrl, "https://monday.com", "https://auth.monday.com"]);
      const relevant = cookies.filter((c) => /monday\.com$/i.test(c.domain) && c.name && c.value);
      if (relevant.length === 0) return null;
      const map = new Map<string, string>();
      for (const c of relevant) map.set(c.name, c.value);
      const cookieHeader = [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
      // Verify the cookie represents a signed-in session before saving over vault
      const verifyRes = await fetch(`${baseUrl}/v2`, {
        method: "POST",
        headers: humanHeaders(baseUrl, { Cookie: cookieHeader, "Content-Type": "application/json", "api-version": "2025-04" }),
        body: JSON.stringify({ query: "query { me { id name } }" }),
        signal: AbortSignal.timeout(15_000),
      }).catch(() => null);
      const verifyJson = verifyRes && verifyRes.ok ? ((await verifyRes.json().catch(() => null)) as { data?: { me?: { id?: string } }; errors?: unknown[] } | null) : null;
      if (!verifyJson?.data?.me?.id || (Array.isArray(verifyJson.errors) && verifyJson.errors.length > 0)) {
        return null;
      }
      const updated: MondayCreds = { ...cred.data, cookieHeader, csrfToken: undefined };
      await putCredential(
        this.db,
        this.vaultKey,
        "monday",
        "session_cookie",
        updated,
        { ...cred.meta, reLoggedAt: new Date().toISOString(), cookieCount: relevant.length },
        null,
        cred.userId,
      );
      return updated;
    } finally {
      await browser.close().catch(() => {});
    }
  }

  async webRequest(path: string, opts: { method?: string; body?: unknown; extraHeaders?: Record<string, string>; mode?: "read" | "write" } = {}) {
    const method = (opts.method || "GET").toUpperCase();
    const inferredMode: "read" | "write" = opts.mode || (method === "GET" || method === "HEAD" ? "read" : "write");
    const cred = await resolveCredentialForActor<MondayCreds>(this.db, this.vaultKey, "monday", this.userId, inferredMode);
    if (!cred?.data.cookieHeader) {
      const portal = this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
      throw new Error(
        inferredMode === "write"
          ? `Connect your personal Monday session at ${portal} to create or edit Monday items under your own name.`
          : `Monday session cookie is not configured. Save it at ${portal}.`,
      );
    }
    const baseUrl = (cred.data.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    if (method !== "GET") await humanPause(180, 460);
    let csrfToken = cred.data.csrfToken;
    if (method !== "GET" && !csrfToken) {
      csrfToken = await this.fetchCsrfToken(baseUrl, cred.data.cookieHeader);
      if (csrfToken) {
        await putCredential(this.db, this.vaultKey, "monday", "session_cookie", { ...cred.data, csrfToken }, cred.meta, cred.expiresAt, cred.userId);
      }
    }
    const targetUrl = assertSameOriginPath(baseUrl, path);
    const send = (csrf?: string) =>
      fetch(targetUrl, {
        method,
        headers: humanHeaders(baseUrl, {
          Cookie: cred.data.cookieHeader!,
          "Content-Type": "application/json",
          ...(csrf ? { "x-csrf-token": csrf } : {}),
          ...(opts.extraHeaders || {}),
        }),
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(25_000),
      });
    let res = await send(csrfToken);
    if (method !== "GET" && (res.status === 401 || res.status === 403 || res.status === 422)) {
      const freshCsrf = await this.fetchCsrfToken(baseUrl, cred.data.cookieHeader);
      if (freshCsrf && freshCsrf !== csrfToken) {
        csrfToken = freshCsrf;
        await putCredential(this.db, this.vaultKey, "monday", "session_cookie", { ...cred.data, csrfToken }, cred.meta, cred.expiresAt, cred.userId);
        res = await send(csrfToken);
      }
    }
    const setCookies = extractSetCookies(res.headers);
    if (setCookies.length > 0 && res.ok) {
      const merged = mergeSetCookies(cred.data.cookieHeader, setCookies);
      if (merged.changed) {
        await putCredential(
          this.db,
          this.vaultKey,
          "monday",
          "session_cookie",
          { ...cred.data, csrfToken, cookieHeader: merged.header },
          { ...cred.meta, rolledAt: new Date().toISOString() },
          cred.expiresAt,
          cred.userId,
        );
      }
    }
    const raw = await res.text();
    if (res.status === 401 || res.status === 403) {
      const reLogged = await this.reLoginViaBrowser().catch(() => null);
      if (reLogged?.cookieHeader) {
        const freshCsrf = method !== "GET" ? await this.fetchCsrfToken(baseUrl, reLogged.cookieHeader) : undefined;
        const retryRes = await fetch(targetUrl, {
          method,
          headers: humanHeaders(baseUrl, {
            Cookie: reLogged.cookieHeader,
            "Content-Type": "application/json",
            ...(freshCsrf ? { "x-csrf-token": freshCsrf } : {}),
            ...(opts.extraHeaders || {}),
          }),
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: AbortSignal.timeout(25_000),
        });
        const retryRaw = await retryRes.text();
        if (retryRes.ok) {
          try { return { status: retryRes.status, data: retryRaw ? JSON.parse(retryRaw) : null }; } catch { return { status: retryRes.status, data: { raw: retryRaw } }; }
        }
      }
    }
    if (!res.ok) throw new Error(`Monday HTTP ${res.status}: ${raw.slice(0, 300)}`);
    try {
      return { status: res.status, data: raw ? JSON.parse(raw) : null };
    } catch {
      return { status: res.status, data: { raw } };
    }
  }

  private async fetchCsrfToken(baseUrl: string, cookieHeader: string): Promise<string | undefined> {
    const res = await fetch(`${baseUrl}/`, {
      headers: humanHeaders(baseUrl, { Cookie: cookieHeader, Accept: "text/html" }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return undefined;
    const html = await res.text();
    const m =
      html.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i) ||
      html.match(/<meta\s+content=["']([^"']+)["']\s+name=["']csrf-token["']/i) ||
      html.match(/"csrf_token"\s*:\s*"([^"]+)"/i);
    return m?.[1];
  }

  async graphql(query: string, variables?: Record<string, unknown>, operationName?: string, apiVersion = "2025-04") {
    const isMutation = /^\s*mutation\b/i.test(query);
    const mode: "read" | "write" = isMutation ? "write" : "read";
    // Support official Monday Personal API v2 Token directly against https://api.monday.com/v2 (no cookie extraction needed)
    const cred = typeof (this.db as { prepare?: unknown })?.prepare === "function"
      ? await resolveCredentialForActor<MondayCreds>(this.db, this.vaultKey, "monday", this.userId, mode).catch(() => null)
      : null;
    if (cred?.data.apiToken) {
      const res = await fetch("https://api.monday.com/v2", {
        method: "POST",
        headers: {
          Authorization: cred.data.apiToken,
          "Content-Type": "application/json",
          "API-Version": apiVersion,
        },
        body: JSON.stringify({ query, ...(variables ? { variables } : {}), ...(operationName ? { operationName } : {}) }),
        signal: AbortSignal.timeout(25_000),
      });
      const raw = await res.text();
      if (!res.ok) throw new Error(`Monday API v2 HTTP ${res.status}: ${raw.slice(0, 300)}`);
      const data = raw ? (JSON.parse(raw) as { errors?: Array<{ message?: string }>; error_message?: string }) : null;
      if (Array.isArray(data?.errors) && data.errors.length > 0) {
        throw new Error(`Monday GraphQL error: ${data.errors.map((e) => e.message || JSON.stringify(e)).join("; ").slice(0, 300)}`);
      }
      if (typeof data?.error_message === "string" && data.error_message) {
        throw new Error(`Monday GraphQL error: ${data.error_message.slice(0, 300)}`);
      }
      return { status: res.status, data };
    }
    const res = await this.webRequest("/v2", {
      method: "POST",
      mode,
      extraHeaders: {
        "x-app-name": "vulcan-client",
        "x-api-internal-client": "true",
        "x-schema-type": "public-internal",
        "api-version": apiVersion,
      },
      body: { query, ...(variables ? { variables } : {}), ...(operationName ? { operationName } : {}) },
    });
    const payload = res.data as { errors?: Array<{ message?: string }>; error_message?: string } | null;
    if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
      const msgs = payload.errors.map((e) => e.message || JSON.stringify(e)).join("; ").slice(0, 300);
      throw new Error(`Monday GraphQL error: ${msgs}`);
    }
    if (typeof payload?.error_message === "string" && payload.error_message) {
      throw new Error(`Monday GraphQL error: ${payload.error_message.slice(0, 300)}`);
    }
    return res;
  }

  async createItem(args: { boardId: string; itemName: string; groupId?: string; columnValues?: Record<string, unknown> }) {
    const query = `mutation ($boardId: ID!, $itemName: String!, $groupId: String, $columnValues: JSON) {
      create_item(board_id: $boardId, item_name: $itemName, group_id: $groupId, column_values: $columnValues) { id name }
    }`;
    return this.graphql(query, {
      boardId: args.boardId,
      itemName: args.itemName,
      groupId: args.groupId,
      columnValues: args.columnValues ? JSON.stringify(args.columnValues) : undefined,
    });
  }

  async updateItem(args: { boardId: string; itemId: string; columnValues: Record<string, unknown> }) {
    const query = `mutation ($boardId: ID!, $itemId: ID!, $columnValues: JSON!) {
      change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $columnValues) { id name }
    }`;
    return this.graphql(query, {
      boardId: args.boardId,
      itemId: args.itemId,
      columnValues: JSON.stringify(args.columnValues),
    });
  }

  async createUpdate(args: { itemId: string; body: string }) {
    const query = `mutation ($itemId: ID!, $body: String!) {
      create_update(item_id: $itemId, body: $body) { id body created_at }
    }`;
    return this.graphql(query, { itemId: args.itemId, body: args.body });
  }

  async deleteItem(args: { itemId: string }) {
    const query = `mutation ($itemId: ID!) { delete_item(item_id: $itemId) { id } }`;
    return this.graphql(query, { itemId: args.itemId });
  }

  async ingestSnapshot(payload: MondayIngestPayload): Promise<{ boards: number; items: number }> {
    const now = new Date().toISOString();
    const clean = scrubSecrets(payload);
    const stmts: D1PreparedStatement[] = [];
    let boardCount = 0;
    let itemCount = 0;

    for (const b of clean.boards || []) {
      if (!b.id) continue;
      boardCount++;
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO monday_boards (id, name, state, kind, description, items_count, workspace_id, groups_json, columns_json, captured_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
               name = COALESCE(NULLIF(excluded.name, ''), monday_boards.name),
               state = COALESCE(NULLIF(excluded.state, ''), monday_boards.state),
               kind = COALESCE(NULLIF(excluded.kind, ''), monday_boards.kind),
               description = COALESCE(NULLIF(excluded.description, ''), monday_boards.description),
               items_count = COALESCE(excluded.items_count, monday_boards.items_count),
               workspace_id = COALESCE(excluded.workspace_id, monday_boards.workspace_id),
               groups_json = CASE WHEN excluded.groups_json != '[]' THEN excluded.groups_json ELSE monday_boards.groups_json END,
               columns_json = CASE WHEN excluded.columns_json != '[]' THEN excluded.columns_json ELSE monday_boards.columns_json END,
               captured_at = excluded.captured_at`,
          )
          .bind(
            String(b.id),
            String(b.name || b.id),
            String(b.state || "active"),
            b.kind ?? null,
            b.description ?? null,
            b.itemsCount ?? null,
            b.workspaceId ? String(b.workspaceId) : null,
            JSON.stringify(b.groups || []),
            JSON.stringify(b.columns || []),
            now,
          ),
      );
    }

    for (const it of clean.items || []) {
      if (!it.id || !it.boardId) continue;
      itemCount++;
      const groupId = typeof it.group === "object" && it.group ? String(it.group.id || "") : null;
      const groupTitle = typeof it.group === "object" && it.group ? String(it.group.title || "") : typeof it.group === "string" ? it.group : null;
      const colJson = JSON.stringify(it.columnValues || {});
      const hasCols = it.columnValues !== undefined;
      const hasArchived = typeof it.archived === "boolean";
      const hasDeleted = typeof it.deleted === "boolean";
      const searchText = [it.name, groupTitle || "", it.creator || "", colJson].join(" ").slice(0, 4000);
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO monday_items (id, board_id, name, group_id, group_title, creator, parent_id, archived, deleted, created_at, updated_at, columns_json, search_text, captured_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT(id) DO UPDATE SET
               board_id = excluded.board_id,
               name = COALESCE(NULLIF(excluded.name, ''), monday_items.name),
               group_id = CASE WHEN ?15 = 1 THEN excluded.group_id ELSE monday_items.group_id END,
               group_title = CASE WHEN ?15 = 1 THEN excluded.group_title ELSE monday_items.group_title END,
               creator = COALESCE(excluded.creator, monday_items.creator),
               parent_id = CASE WHEN ?19 = 1 THEN excluded.parent_id ELSE monday_items.parent_id END,
               archived = CASE WHEN ?16 = 1 THEN excluded.archived ELSE monday_items.archived END,
               deleted = CASE WHEN ?17 = 1 THEN excluded.deleted ELSE monday_items.deleted END,
               updated_at = COALESCE(excluded.updated_at, monday_items.updated_at),
               columns_json = CASE WHEN ?18 = 1 THEN excluded.columns_json ELSE monday_items.columns_json END,
               search_text = excluded.search_text,
               captured_at = excluded.captured_at`,
          )
          .bind(
            String(it.id),
            String(it.boardId),
            String(it.name || it.id),
            groupId,
            groupTitle,
            it.creator ?? null,
            it.parentId ? String(it.parentId) : null,
            it.archived ? 1 : 0,
            it.deleted ? 1 : 0,
            normalizeIsoUtc(it.createdAt ?? null) ?? it.createdAt ?? null,
            normalizeIsoUtc(it.updatedAt ?? null) ?? it.updatedAt ?? null,
            colJson,
            searchText,
            now,
            it.group !== undefined ? 1 : 0,
            hasArchived ? 1 : 0,
            hasDeleted ? 1 : 0,
            hasCols ? 1 : 0,
            it.parentId !== undefined ? 1 : 0,
          ),
      );
    }

    for (let i = 0; i < stmts.length; i += 80) {
      await this.db.batch(stmts.slice(i, i + 80));
    }

    // Immediately index newly ingested active Monday items into search_docs/FTS5 v2 so searches never lag
    const boardNameById = new Map((clean.boards || []).map((b) => [String(b.id), String(b.name || b.id)]));
    const liveItems = (clean.items || []).filter((it) => it.id && it.boardId && !it.deleted && !it.archived);
    if (liveItems.length > 0) {
      await upsertFtsDocs(
        this.db,
        liveItems.map((it) => {
          const gTitle = typeof it.group === "object" && it.group ? String(it.group.title || "") : typeof it.group === "string" ? it.group : "";
          return {
            docKey: `monday:${it.id}`,
            ownerUserId: WORKSPACE_USER_ID,
            source: "monday",
            refId: String(it.id),
            container: boardNameById.get(String(it.boardId)) || String(it.boardId),
            author: String(it.creator || ""),
            ts: normalizeIsoUtc(it.updatedAt ?? null) || now,
            title: String(it.name || it.id),
            body: [it.name || "", gTitle, it.creator || "", JSON.stringify(it.columnValues || {})].join(" "),
          };
        }),
      ).catch(() => {});
    }
    const removedItems = (clean.items || []).filter((it) => it.id && (it.deleted || it.archived)).map((it) => `monday:${it.id}`);
    if (removedItems.length > 0) {
      await deleteFtsDocKeys(this.db, removedItems).catch(() => {});
    }

    return { boards: boardCount, items: itemCount };
  }

  async syncLive(boardIds?: string[]) {
    const cred = await getCredential<MondayCreds>(this.db, this.vaultKey, "monday", this.userId, { allowWorkspaceFallback: true });
    if (!cred?.data.cookieHeader && !cred?.data.apiToken) {
      return { mode: "snapshot_only", complete: false, message: "No live Monday token or cookie in vault yet; serving D1 snapshot store." };
    }
    let leftBoards: Array<Record<string, unknown>> = [];
    let discoveryCapped = false;
    if (cred.data.apiToken) {
      const seenBoardIds = new Set<string>();
      const maxDiscoveryPages = 5;
      for (let bp = 1; bp <= maxDiscoveryPages; bp++) {
        const bRes = await this.graphql(`query ($page: Int!) { boards(limit: 50, page: $page, state: active) { id name state board_kind workspace_id } }`, { page: bp });
        const pageBoards = ((bRes.data as { data?: { boards?: Array<Record<string, unknown>> } } | null)?.data?.boards || []).filter((b) => b.id);
        for (const b of pageBoards) {
          const id = String(b.id);
          if (seenBoardIds.has(id)) continue;
          seenBoardIds.add(id);
          leftBoards.push(b);
        }
        if (pageBoards.length < 50) break;
        if (bp === maxDiscoveryPages) discoveryCapped = true;
      }
    } else {
      const init = await this.webRequest("/leftpane/initial_entities");
      leftBoards = ((init.data as { boards?: Array<Record<string, unknown>> } | null)?.boards || []).filter((b) => b.id && !b.deleted);
    }
    // On shared __workspace__ sync, skip private boards so personal boards never leak to teammates
    if (this.userId === WORKSPACE_USER_ID && !boardIds?.length) {
      leftBoards = leftBoards.filter((b) => {
        const kind = String(b.board_kind || b.kind || "").toLowerCase();
        return kind !== "private";
      });
    }
    const boards: MondayIngestPayload["boards"] = [];
    const items: MondayIngestPayload["items"] = [];
    const boardErrors: Array<{ boardId: string; error: string }> = [];
    const boardCoverage: Array<{
      boardId: string;
      name: string;
      expected: number | null;
      visible: number;
      active: number;
      archived: number;
      fetched: number;
      pages: number;
      complete: boolean;
      unlinkedRows: number;
      subitemBoardIds: string[];
    }> = [];
    let totalPagesFetched = 0;
    let anyIncomplete = false;
    let boardsPolled = 0;

    if (leftBoards.length === 0 && !boardIds?.length) {
      return {
        mode: "cloud_graphql_v2",
        boardsPolled: 0,
        complete: false,
        expectedCount: 0,
        fetchedCount: 0,
        pagesFetched: 0,
        boardCoverage: [],
        boardErrors: [{ boardId: "discovery", error: "Zero boards discovered from /leftpane/initial_entities" }],
        boards: 0,
        items: 0,
      };
    }

    const queue: string[] = [];
    const queuedSet = new Set<string>();
    const enqueueBoard = (id: string) => {
      const clean = String(id || "").trim();
      if (!clean || queuedSet.has(clean)) return;
      queuedSet.add(clean);
      queue.push(clean);
    };
    for (const id of boardIds?.length ? boardIds : leftBoards.map((b) => String(b.id))) {
      enqueueBoard(id);
    }
    const discoveredSubitemParents = new Map<string, string[]>();
    const discoveredSubitemIds = new Set<string>();
    const allowAutoSubitemDiscovery = !boardIds?.length;
    const polledBoardIds = new Set<string>();
    const failedBoardIds = new Set<string>();

    for (let qi = 0; qi < queue.length; qi++) {
      const bid = queue[qi];
      const seenIdsOnBoard = new Set<string>();
      let parentlessRows = 0;
      let activeOnBoard = 0;
      let archivedOnBoard = 0;
      let subitemBoardIdsOnBoard: string[] = [];
      let boardPages = 0;
      let expectedCount: number | null = null;
      let boardName = bid;
      let boardComplete = true;
      try {
        await humanPause(80, 180);
        const q = `query ($ids: [ID!]) {
          boards(ids: $ids) {
            id name state board_kind workspace_id items_count
            workspace { id }
            groups { id title color }
            columns { id title type settings_str }
            items_page(limit: 200) {
              cursor
              items { ${ITEM_FIELDS} }
            }
          }
        }`;
        const gqlRes = await this.graphql(q, { ids: [bid] }, undefined, BOARD_SYNC_VERSION);
        boardsPolled++;
        const rawBoards = (gqlRes.data as { data?: { boards?: Array<Record<string, unknown>> } } | null)?.data?.boards;
        if (!Array.isArray(rawBoards) || rawBoards.length === 0) {
          boardComplete = false;
          anyIncomplete = true;
          failedBoardIds.add(bid);
          boardErrors.push({ boardId: bid, error: "Monday GraphQL returned no board data" });
        }
        const gBoards = Array.isArray(rawBoards) ? rawBoards : [];
        const statusLabels = new Map<string, Record<string, string>>();
        const absorbItems = (boardId: string, pageItems: Array<Record<string, unknown>>) => {
          for (const it of pageItems) {
            const itemId = String(it.id || "");
            if (!itemId || seenIdsOnBoard.has(itemId)) continue;
            seenIdsOnBoard.add(itemId);
            const cvMap: Record<string, unknown> = {};
            const assigneeIds = new Set<string>();
            const teamIds = new Set<string>();
            const peopleByCol: Record<string, string[]> = {};
            for (const cv of (Array.isArray(it.column_values) ? it.column_values : []) as Array<Record<string, unknown>>) {
              const columnId = String(cv.id || "");
              if (!columnId) continue;
              const people = cv.type === "people" || cv.type === "multiple_person" || columnId.includes("person");
              const labels = statusLabels.get(columnId);
              let display = cv.display_value || cv.text;
              if (!display && labels && typeof cv.value === "string") {
                const value = safeJsonParse<{ index?: number } | null>(cv.value, null).value;
                display = labels[String(value?.index)];
              }
              cvMap[columnId] = display || (people || labels ? "" : cv.value || "");
              if (people && typeof cv.value === "string" && cv.value.startsWith("{")) {
                try {
                  const pv = JSON.parse(cv.value) as { personsAndTeams?: Array<{ id?: string | number; kind?: string }> };
                  const colPersonIds: string[] = [];
                  for (const entry of pv.personsAndTeams || []) {
                    if (entry?.id === undefined || entry?.id === null) continue;
                    if (String(entry.kind || "person").toLowerCase() === "team") teamIds.add(String(entry.id));
                    else {
                      const pid = String(entry.id);
                      assigneeIds.add(pid);
                      colPersonIds.push(pid);
                    }
                  }
                  if (cv.id && colPersonIds.length > 0) peopleByCol[String(cv.id)] = colPersonIds;
                } catch {}
              }
            }
            if (Object.keys(peopleByCol).length > 0) cvMap.__peopleByCol = peopleByCol;
            if (assigneeIds.size > 0) cvMap.__assigneeIds = [...assigneeIds];
            if (teamIds.size > 0) cvMap.__teamIds = [...teamIds];
            const stateStr = String(it.state || "active").toLowerCase();
            const isArchived = stateStr === "archived";
            const isDeleted = stateStr === "deleted";
            if (isArchived) archivedOnBoard++;
            else if (!isDeleted) activeOnBoard++;
            const creatorObj = it.creator as { name?: string } | null | undefined;
            const parentObj = it.parent_item as { id?: string } | null | undefined;
            if (!parentObj?.id) parentlessRows++;
            items.push({
              id: itemId,
              boardId,
              name: String(it.name || itemId),
              group: it.group as { id?: string; title?: string } | undefined,
              creator: creatorObj?.name || undefined,
              parentId: parentObj?.id ? String(parentObj.id) : null,
              archived: isArchived,
              deleted: isDeleted,
              createdAt: normalizeIsoUtc(typeof it.created_at === "string" ? it.created_at : null) ?? undefined,
              updatedAt: normalizeIsoUtc(typeof it.updated_at === "string" ? it.updated_at : null) ?? undefined,
              columnValues: cvMap,
            });
          }
        };

        for (const gb of gBoards) {
          boardName = String(gb.name || gb.id);
          const boardKind = String(gb.board_kind || "").toLowerCase() || null;
          if (this.userId === WORKSPACE_USER_ID && boardKind === "private") {
            continue;
          }
          polledBoardIds.add(String(gb.id));
          expectedCount = typeof gb.items_count === "number" ? gb.items_count : null;
          let rawCols = Array.isArray(gb.columns) ? gb.columns : [];
          subitemBoardIdsOnBoard = extractSubitemBoardIds(rawCols);
          if (subitemBoardIdsOnBoard.includes(bid)) {
            // The calculated-values API omits rollup status definitions from the board schema.
            const metadata = await this.graphql(`query ($ids: [ID!]) {
              boards(ids: $ids) { id columns { id title type settings_str } }
            }`, { ids: [bid] });
            const definitions = (metadata.data as { data?: { boards?: Array<{ id: string; columns?: unknown[] }> } } | null)
              ?.data?.boards?.find(board => String(board.id) === bid)?.columns;
            if (!Array.isArray(definitions)) throw new Error("Missing multi-level board column definitions");
            rawCols = definitions;
          }
          for (const column of rawCols) {
            if (column?.type !== "status" && column?.type !== "color") continue;
            const settings = safeJsonParse<{ labels?: Record<string, string> } | null>(column.settings_str, null).value;
            statusLabels.set(String(column.id), settings?.labels ?? {});
          }
          const normalizedCols = normalizeBoardColumns(rawCols);
          if (allowAutoSubitemDiscovery && subitemBoardIdsOnBoard.length > 0) {
            discoveredSubitemParents.set(String(gb.id), subitemBoardIdsOnBoard);
            for (const subBid of subitemBoardIdsOnBoard) {
              if (subBid === bid) continue;
              discoveredSubitemIds.add(subBid);
              enqueueBoard(subBid);
            }
          }
          const wsObj = gb.workspace as { id?: string | number } | null | undefined;
          const wsIdRaw = gb.workspace_id ?? wsObj?.id;
          boards.push({
            id: String(gb.id),
            name: boardName,
            state: String(gb.state || "active"),
            kind: boardKind || undefined,
            workspaceId: wsIdRaw !== undefined && wsIdRaw !== null && String(wsIdRaw).trim() ? String(wsIdRaw).trim() : undefined,
            itemsCount: expectedCount ?? undefined,
            groups: Array.isArray(gb.groups) ? (gb.groups as unknown[]) : [],
            columns: normalizedCols,
          });
          const firstPage = gb.items_page as { cursor?: string | null; items?: Array<Record<string, unknown>> } | null | undefined;
          if (!firstPage || !Array.isArray(firstPage.items)) {
            boardComplete = false;
            anyIncomplete = true;
            failedBoardIds.add(String(gb.id));
            boardErrors.push({ boardId: String(gb.id), error: "Missing items_page payload in board response" });
            continue;
          }
          boardPages++;
          totalPagesFetched++;
          absorbItems(String(gb.id), firstPage.items);

          let cursor = firstPage.cursor || null;
          const maxPagesPerBoard = 25;
          while (cursor && boardPages < maxPagesPerBoard) {
            await humanPause(60, 140);
            const nextQ = `query ($cursor: String!) {
              next_items_page(limit: 200, cursor: $cursor) {
                cursor
                items { ${ITEM_FIELDS} }
              }
            }`;
            const nextRes = await this.graphql(nextQ, { cursor }, undefined, BOARD_SYNC_VERSION);
            const np = (nextRes.data as { data?: { next_items_page?: { cursor?: string | null; items?: Array<Record<string, unknown>> } } } | null)?.data?.next_items_page;
            if (!np || !Array.isArray(np.items)) {
              boardComplete = false;
              anyIncomplete = true;
              failedBoardIds.add(String(gb.id));
              boardErrors.push({ boardId: String(gb.id), error: `Missing next_items_page payload on page ${boardPages + 1}` });
              cursor = null;
              break;
            }
            boardPages++;
            totalPagesFetched++;
            absorbItems(String(gb.id), np.items);
            cursor = np.cursor || null;
          }
          if (cursor) {
            boardComplete = false;
            anyIncomplete = true;
            failedBoardIds.add(String(gb.id));
            boardErrors.push({ boardId: String(gb.id), error: `Pagination hit page cap (${maxPagesPerBoard}) before cursor completed` });
          }
          // On multi-level boards items_page only returns roots. Each root exposes its descendants.
          if (boardComplete && subitemBoardIdsOnBoard.includes(bid)) {
            const rootIds = [...seenIdsOnBoard];
            for (let i = 0; i < rootIds.length; i += 25) {
              const ids = rootIds.slice(i, i + 25);
              const response = await this.graphql(`query ($ids: [ID!]) {
                items(ids: $ids) { id subitems { board { id } ${ITEM_FIELDS} } }
              }`, { ids }, undefined, BOARD_SYNC_VERSION);
              const roots = (response.data as { data?: { items?: Array<{ id: string; subitems?: Array<Record<string, unknown>> }> } } | null)?.data?.items;
              if (!Array.isArray(roots) || ids.some(id => !roots.some(root => String(root.id) === id))) {
                throw new Error("Missing parent items while loading Monday subitems");
              }
              for (const root of roots) {
                if (!Array.isArray(root.subitems) || root.subitems.some(child => !child.id || !(child.board as { id?: string })?.id)) {
                  throw new Error("Incomplete Monday subitem data");
                }
                absorbItems(bid, root.subitems.filter(child => String((child.board as { id: string }).id) === bid));
              }
            }
          }
          // Never retire local items if the fetch was incomplete OR if Monday reported more items than returned (unexplained shortfall)
          const hasUnexplainedShortfall = expectedCount !== null && seenIdsOnBoard.size < expectedCount;
          if (boardComplete && !hasUnexplainedShortfall && (seenIdsOnBoard.size > 0 || expectedCount === 0)) {
            const existingRows = await this.db
              .prepare("SELECT id FROM monday_items WHERE board_id = ?1 AND deleted = 0")
              .bind(String(gb.id))
              .all<{ id: string }>();
            const removedIds = existingRows.results.map((r) => r.id).filter((id) => !seenIdsOnBoard.has(id));
            if (removedIds.length > 0) {
              const delStmts: D1PreparedStatement[] = [];
              for (const id of removedIds) {
                delStmts.push(this.db.prepare("UPDATE monday_items SET deleted = 1 WHERE id = ?1").bind(id));
              }
              for (let i = 0; i < delStmts.length; i += 60) {
                await this.db.batch(delStmts.slice(i, i + 60));
              }
              await deleteFtsDocKeys(this.db, removedIds.map((id) => `monday:${id}`)).catch(() => {});
            }
          }
        }
      } catch (e) {
        boardComplete = false;
        anyIncomplete = true;
        failedBoardIds.add(bid);
        boardErrors.push({ boardId: bid, error: e instanceof Error ? e.message : String(e) });
      }
      boardCoverage.push({
        boardId: bid,
        name: boardName,
        expected: expectedCount,
        visible: seenIdsOnBoard.size,
        active: activeOnBoard,
        archived: archivedOnBoard,
        fetched: seenIdsOnBoard.size,
        pages: boardPages,
        complete: boardComplete,
        unlinkedRows: parentlessRows,
        subitemBoardIds: subitemBoardIdsOnBoard,
      });
    }

    const counts = await this.ingestSnapshot({ boards, items, summary: { mode: "cloud_graphql_v2", boardsPolled } });
    const coverageByBoardId = new Map(boardCoverage.map((b) => [b.boardId, b]));
    // Reconcile per-board reported items_count against fetched rows (accounting for linked subitem boards where Monday rolls up counts)
    const countDiscrepancies: Array<{
      boardId: string;
      name: string;
      reportedItemsCount: number;
      fetchedItems: number;
      subitemFetched: number;
      gap: number;
      kind: "missing_items" | "extra_rows";
    }> = [];
    let reportedItemsTotal = 0;
    let reconciledExpectedTotal = 0;
    let fetchedTotal = 0;
    let activeTotal = 0;
    let archivedTotal = 0;
    for (const board of boardCoverage) {
      if (!discoveredSubitemIds.has(board.boardId) || board.subitemBoardIds.includes(board.boardId)) {
        board.unlinkedRows = 0;
      }
    }
    for (const b of boardCoverage) {
      fetchedTotal += b.fetched;
      activeTotal += b.active;
      archivedTotal += b.archived;
      if (b.expected === null) {
        reconciledExpectedTotal += b.fetched;
        continue;
      }
      reportedItemsTotal += b.expected;
      const subFetched = b.subitemBoardIds
        .filter(id => id !== b.boardId)
        .reduce((sum, id) => sum + (coverageByBoardId.get(id)?.fetched ?? 0), 0);
      const subitemsMatchReported = subFetched > 0 && b.fetched + subFetched === b.expected;
      if (b.expected > b.fetched && !subitemsMatchReported) {
        // Unexplained shortfall: keep reported count so sync never reports 100% complete while missing items
        reconciledExpectedTotal += b.expected;
        countDiscrepancies.push({
          boardId: b.boardId,
          name: b.name,
          reportedItemsCount: b.expected,
          fetchedItems: b.fetched,
          subitemFetched: subFetched,
          gap: b.expected - b.fetched,
          kind: "missing_items",
        });
      } else {
        reconciledExpectedTotal += b.fetched;
        const linkedCountMatches = b.expected > 0 && b.fetched - b.unlinkedRows === b.expected;
        if (b.fetched > b.expected && !linkedCountMatches) {
          countDiscrepancies.push({
            boardId: b.boardId,
            name: b.name,
            reportedItemsCount: b.expected,
            fetchedItems: b.fetched,
            subitemFetched: subFetched,
            gap: b.fetched - b.expected,
            kind: "extra_rows",
          });
        }
      }
    }
    const hasDiscrepancies = countDiscrepancies.length > 0;
    const subitemFailed = [...discoveredSubitemIds].some((sid) => failedBoardIds.has(sid) || !polledBoardIds.has(sid));
    // Preserve historical boards that disappeared from full workspace discovery by marking them archived (never deleting rows)
    // Guard strictly: skip whenever discovery was capped, any board/subitem failed, or any discrepancy exists
    if (allowAutoSubitemDiscovery && !discoveryCapped && !anyIncomplete && !subitemFailed && boardErrors.length === 0 && !hasDiscrepancies && polledBoardIds.size > 0) {
      const storedBoards = await this.db
        .prepare("SELECT id FROM monday_boards WHERE state = 'active'")
        .all<{ id: string }>()
        .catch(() => ({ results: [] as Array<{ id: string }> }));
      const staleBoardIds = (storedBoards.results || []).map((r) => r.id).filter((id) => !polledBoardIds.has(id));
      if (staleBoardIds.length > 0) {
        const staleStmts = staleBoardIds.map((id) => this.db.prepare("UPDATE monday_boards SET state = 'archived' WHERE id = ?1").bind(id));
        for (let i = 0; i < staleStmts.length; i += 60) {
          await this.db.batch(staleStmts.slice(i, i + 60));
        }
      }
    }
    return {
      mode: "cloud_graphql_v2",
      boardsPolled,
      complete: !discoveryCapped && !anyIncomplete && !subitemFailed && boardErrors.length === 0 && !hasDiscrepancies,
      discoveryCapped,
      expectedCount: reconciledExpectedTotal,
      reportedItemsCount: reportedItemsTotal,
      fetchedCount: fetchedTotal,
      activeCount: activeTotal,
      archivedCount: archivedTotal,
      pagesFetched: totalPagesFetched,
      boardCoverage,
      countDiscrepancies,
      discoveredSubitemParents: Object.fromEntries(discoveredSubitemParents),
      boardErrors,
      ...counts,
    };
  }

  async status() {
    const [cred, syncRow, bCount, iCount] = await Promise.all([
      resolveCredentialForActor<MondayCreds>(this.db, this.vaultKey, "monday", this.userId, "read"),
      this.db.prepare("SELECT status, last_sync_at, whats_new_cursor FROM sync_state WHERE source='monday'").first<Record<string, unknown>>(),
      this.db.prepare("SELECT COUNT(*) as c FROM monday_boards").first<{ c: number }>(),
      this.db.prepare("SELECT COUNT(*) as c FROM monday_items WHERE deleted=0 AND archived=0").first<{ c: number }>(),
    ]);
    return {
      credentialConnected: Boolean(cred),
      writesEnabled: true,
      lastSyncAt: syncRow?.last_sync_at ?? null,
      status: syncRow?.status ?? "never_synced",
      whatsNewCursor: syncRow?.whats_new_cursor ?? null,
      store: { boards: bCount?.c ?? 0, items: iCount?.c ?? 0 },
    };
  }

  async listBoards() {
    const rows = await this.db
      .prepare(
        `SELECT b.id, b.name, b.state, b.items_count, b.captured_at,
                (SELECT COUNT(*) FROM monday_items i WHERE i.board_id = b.id AND i.deleted = 0 AND i.archived = 0) as items_stored
         FROM monday_boards b ORDER BY b.name ASC`,
      )
      .all();
    return { boards: rows.results };
  }

  async readBoard(boardQuery: string, limit = 50, compact = true) {
    const b = await this.db
      .prepare("SELECT * FROM monday_boards WHERE id = ?1 OR lower(name) = lower(?1) OR lower(name) LIKE lower(?2) LIMIT 1")
      .bind(boardQuery, `%${boardQuery}%`)
      .first<Record<string, unknown>>();
    if (!b) return { found: false, query: boardQuery, items: [] };
    const cap = Math.min(Math.max(limit, 1), 500);
    const items = await this.db
      .prepare("SELECT id, name, group_title, creator, parent_id, updated_at, columns_json FROM monday_items WHERE board_id = ?1 AND deleted = 0 AND archived = 0 ORDER BY updated_at DESC LIMIT ?2")
      .bind(b.id, cap)
      .all<Record<string, unknown>>();
    return {
      found: true,
      board: { id: b.id, name: b.name, state: b.state, itemsCount: b.items_count },
      itemCount: items.results.length,
      items: items.results.map((r) => {
        const parsed = JSON.parse(String(r.columns_json || "{}"));
        return {
          id: r.id,
          name: r.name,
          group: r.group_title,
          updatedAt: r.updated_at,
          cols: compact ? compactColumns(parsed) : parsed,
        };
      }),
    };
  }

  async readItem(itemQuery: string, boardQuery?: string) {
    const sql = boardQuery
      ? `SELECT i.*, b.name as board_name FROM monday_items i LEFT JOIN monday_boards b ON b.id = i.board_id
         WHERE (i.id = ?1 OR lower(i.name) LIKE lower(?2)) AND (b.id = ?3 OR lower(b.name) LIKE lower(?4)) LIMIT 1`
      : `SELECT i.*, b.name as board_name FROM monday_items i LEFT JOIN monday_boards b ON b.id = i.board_id
         WHERE i.id = ?1 OR lower(i.name) LIKE lower(?2) LIMIT 1`;
    const row = boardQuery
      ? await this.db.prepare(sql).bind(itemQuery, `%${itemQuery}%`, boardQuery, `%${boardQuery}%`).first<Record<string, unknown>>()
      : await this.db.prepare(sql).bind(itemQuery, `%${itemQuery}%`).first<Record<string, unknown>>();
    if (!row) return { found: false };
    return { found: true, item: { ...row, columnValues: JSON.parse(String(row.columns_json || "{}")), columns_json: undefined } };
  }

  async search(query: string, boardQuery?: string, limit = 25, compact = true) {
    const cap = Math.min(Math.max(limit, 1), 200);
    const like = `%${query}%`;
    const sql = boardQuery
      ? `SELECT i.id, i.board_id, b.name as board_name, i.name, i.group_title, i.updated_at, i.columns_json
         FROM monday_items i LEFT JOIN monday_boards b ON b.id = i.board_id
         WHERE i.deleted = 0 AND i.archived = 0 AND lower(i.search_text) LIKE lower(?1) AND (b.id = ?2 OR lower(b.name) LIKE lower(?3))
         ORDER BY i.updated_at DESC LIMIT ?4`
      : `SELECT i.id, i.board_id, b.name as board_name, i.name, i.group_title, i.updated_at, i.columns_json
         FROM monday_items i LEFT JOIN monday_boards b ON b.id = i.board_id
         WHERE i.deleted = 0 AND i.archived = 0 AND lower(i.search_text) LIKE lower(?1)
         ORDER BY i.updated_at DESC LIMIT ?2`;
    const rows = boardQuery
      ? await this.db.prepare(sql).bind(like, boardQuery, `%${boardQuery}%`, cap).all<Record<string, unknown>>()
      : await this.db.prepare(sql).bind(like, cap).all<Record<string, unknown>>();
    return {
      count: rows.results.length,
      items: rows.results.map((r) => ({
        id: r.id,
        boardId: r.board_id,
        board: r.board_name,
        name: r.name,
        group: r.group_title,
        updatedAt: r.updated_at,
        cols: compact ? compactColumns(JSON.parse(String(r.columns_json || "{}"))) : JSON.parse(String(r.columns_json || "{}")),
      })),
    };
  }

  async whatsNew(peek = true, limit = 100) {
    const syncRow = await this.db
      .prepare("SELECT whats_new_cursor FROM sync_state WHERE source='monday'")
      .first<{ whats_new_cursor: string | null }>();
    const since = syncRow?.whats_new_cursor || "1970-01-01T00:00:00.000Z";
    const cap = Math.min(Math.max(limit, 1), 200);
    const [rows, totalRow] = await Promise.all([
      this.db
        .prepare(
          `SELECT i.id, i.board_id, b.name as board_name, i.name, i.group_title, i.updated_at
           FROM monday_items i LEFT JOIN monday_boards b ON b.id = i.board_id
           WHERE i.deleted = 0 AND i.archived = 0 AND i.updated_at >= ?1 ORDER BY i.updated_at ASC LIMIT ?2`,
        )
        .bind(since, cap)
        .all<{ id: string; board_id: string; board_name: string; name: string; group_title: string; updated_at: string }>(),
      this.db
        .prepare("SELECT COUNT(*) as c FROM monday_items WHERE deleted = 0 AND archived = 0 AND updated_at >= ?1")
        .bind(since)
        .first<{ c: number }>(),
    ]);
    const total = totalRow?.c ?? rows.results.length;
    const truncated = total > rows.results.length;
    const newest = rows.results[rows.results.length - 1]?.updated_at || since;
    if (!peek && rows.results.length > 0 && newest > since) {
      await this.db
        .prepare("UPDATE sync_state SET whats_new_cursor = ?1 WHERE source = 'monday'")
        .bind(newest)
        .run();
    }
    return { since, newest, peek, count: rows.results.length, total, truncated, items: rows.results };
  }

  async itemsSince(sinceIso: string, limit: number | null = 100) {
    const cap = limit === null ? -1 : Math.min(Math.max(limit, 1), 200);
    const rows = await this.db
      .prepare(
        `SELECT i.id, i.board_id, b.name as board_name, i.name, i.group_title, i.updated_at, i.columns_json
         FROM monday_items i LEFT JOIN monday_boards b ON b.id = i.board_id
         WHERE i.deleted = 0 AND i.archived = 0 AND i.updated_at >= ?1 ORDER BY i.updated_at DESC LIMIT ?2`,
      )
      .bind(sinceIso, cap)
      .all<{ id: string; board_id: string; board_name: string | null; name: string; group_title: string | null; updated_at: string; columns_json: string }>();
    return rows.results.map((r) => ({
      id: r.id,
      boardId: r.board_id,
      board: r.board_name,
      name: r.name,
      group: r.group_title,
      updatedAt: r.updated_at,
      cols: compactColumns(JSON.parse(String(r.columns_json || "{}"))),
    }));
  }

  async syncRecentUpdates(hoursBack = 168, maxItems: number | null = null) {
    const sinceIso = new Date(Date.now() - hoursBack * 3600_000).toISOString();
    const recentItems = await this.itemsSince(sinceIso, maxItems);
    if (recentItems.length === 0) return { itemsChecked: 0, updatesSaved: 0, errors: [] as string[], recentUpdates: [] as Array<Record<string, unknown>> };
    const validIds = recentItems.map((i) => i.id).filter((id) => /^\d+$/.test(id));
    const items: Array<Record<string, unknown>> = [];
    const errors: string[] = [];
    for (let i = 0; i < validIds.length; i += 25) {
      const batchIds = validIds.slice(i, i + 25);
      try {
        const resp = await this.graphql(
          `query ($ids: [ID!]) {
            items(ids: $ids) {
              id name board { id }
              updates(limit: 25) {
                id text_body body created_at creator { name }
                replies { id text_body body created_at creator { name } }
              }
            }
          }`,
          { ids: batchIds },
        );
        const got = ((resp.data as { data?: { items?: Array<Record<string, unknown>> } })?.data?.items || []);
        items.push(...got);
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }
    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];
    const saved: Array<{ id: string; itemId: string; itemName: string; boardId: string; authorName: string; body: string; createdAt: string }> = [];

    for (const it of items) {
      const itemId = String(it.id || "");
      const itemName = String(it.name || "");
      const boardId = String((it.board as { id?: string } | undefined)?.id || "");
      const updates = Array.isArray(it.updates) ? (it.updates as Array<Record<string, unknown>>) : [];
      for (const u of updates) {
        const uid = String(u.id || "");
        const body = stripHtmlTags(String(u.text_body || u.body || ""));
        const authorName = String((u.creator as { name?: string } | undefined)?.name || "");
        const createdAt = normalizeIsoUtc(String(u.created_at || now)) || now;
        if (uid && body) {
          saved.push({ id: uid, itemId, itemName, boardId, authorName, body: body.slice(0, 2000), createdAt });
        }
        const replies = Array.isArray(u.replies) ? (u.replies as Array<Record<string, unknown>>) : [];
        for (const r of replies) {
          const rid = String(r.id || "");
          const rbody = stripHtmlTags(String(r.text_body || r.body || ""));
          const rauthor = String((r.creator as { name?: string } | undefined)?.name || "");
          const rcreated = normalizeIsoUtc(String(r.created_at || createdAt)) || createdAt;
          if (rid && rbody) {
            saved.push({ id: rid, itemId, itemName, boardId, authorName: rauthor, body: rbody.slice(0, 2000), createdAt: rcreated });
          }
        }
      }
    }

    for (const u of saved) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO monday_updates (id, item_id, item_name, board_id, author_name, body, created_at, captured_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET body = excluded.body, author_name = excluded.author_name, captured_at = excluded.captured_at`,
          )
          .bind(u.id, u.itemId, u.itemName, u.boardId, u.authorName, u.body, u.createdAt, now),
      );
    }
    // Reconcile deleted comments only on items whose updates did not hit the per-item limit of 25
    if (errors.length === 0 && items.length > 0) {
      const seenUpdateIds = new Set(saved.map((u) => u.id));
      const completeIds = items
        .filter(it => it.id && Array.isArray(it.updates) && it.updates.length < 25)
        .map(it => String(it.id));
      for (let i = 0; i < completeIds.length; i += 100) {
        const existingUpds = await this.db
          .prepare("SELECT id FROM monday_updates WHERE item_id IN (SELECT value FROM json_each(?1))")
          .bind(JSON.stringify(completeIds.slice(i, i + 100)))
          .all<{ id: string }>();
        for (const row of existingUpds.results) {
          if (!seenUpdateIds.has(row.id)) {
            stmts.push(this.db.prepare("DELETE FROM monday_updates WHERE id = ?1").bind(row.id));
            stmts.push(this.db.prepare("DELETE FROM search_docs WHERE doc_key = ?1").bind(`monday_update:${row.id}`));
            stmts.push(this.db.prepare("DELETE FROM search_fts WHERE doc_key = ?1").bind(`monday_update:${row.id}`));
          }
        }
      }
    }
    for (let i = 0; i < stmts.length; i += 60) {
      await this.db.batch(stmts.slice(i, i + 60));
    }
    if (saved.length > 0) {
      const ownerUid = this.userId || WORKSPACE_USER_ID;
      await upsertFtsDocs(
        this.db,
        saved.map((u) => ({
          docKey: ownerUid === WORKSPACE_USER_ID ? `monday_update:${u.id}` : `monday_update:${ownerUid}:${u.id}`,
          ownerUserId: ownerUid,
          source: "monday_update",
          refId: u.itemId,
          container: u.itemName,
          author: u.authorName,
          ts: u.createdAt,
          title: u.itemName,
          body: u.body,
        })),
      ).catch(() => {});
    }
    const recentOnly = saved.filter((u) => u.createdAt >= sinceIso).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { itemsChecked: items.length, updatesSaved: saved.length, errors, recentUpdates: recentOnly.slice(0, 25) };
  }

  async updatesSince(sinceIso: string, limit: number | null = 50) {
    const rows = await this.db
      .prepare(
        "SELECT id, item_id, item_name, board_id, author_name, body, created_at FROM monday_updates WHERE created_at >= ?1 ORDER BY created_at DESC LIMIT ?2",
      )
      .bind(sinceIso, limit === null ? -1 : Math.min(Math.max(limit, 1), 100))
      .all<{ id: string; item_id: string; item_name: string; board_id: string | null; author_name: string; body: string; created_at: string }>();
    return rows.results;
  }
}

