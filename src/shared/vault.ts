import { decryptJson, encryptJson } from "./crypto.js";
import { scrubSecrets } from "./redaction.js";
import { WORKSPACE_USER_ID } from "./users.js";

export type ServiceId =
  | "wordpress"
  | "zenith_cms"
  | "amare_work_oauth"
  | "amare_work_web"
  | "monday"
  | "pumble"
  | "checkout"
  | "google_workspace"
  | "cloudflare_amare"
  | "cloudflare_personal"
  | "klaviyo_amare"
  | "github_amare";

export interface VaultSummary {
  service: ServiceId;
  kind: string;
  connected: boolean;
  scope: "personal" | "workspace" | "none";
  meta: Record<string, unknown>;
  expiresAt: string | null;
  updatedAt: string | null;
}

export interface StoredCredential<T = Record<string, unknown>> {
  userId: string;
  service: ServiceId;
  kind: string;
  data: T;
  meta: Record<string, unknown>;
  expiresAt: string | null;
  updatedAt: string;
}

// Shared company services that allow falling back to __workspace__ credentials for READS
export const SHARED_READ_SERVICES: ReadonlySet<ServiceId> = new Set<ServiceId>([
  "zenith_cms",
  "wordpress",
  "checkout",
  "klaviyo_amare",
  "monday",
  "pumble",
]);

// Single-key company services where an admin may opt in to allowing shared writes when a user lacks a personal key
export const SHARED_WRITE_OPT_IN_SERVICES: ReadonlySet<ServiceId> = new Set<ServiceId>([
  "klaviyo_amare",
]);

const VAULT_L1_TTL_MS = 60_000;
type CachedCredEntry = { expiresAtMs: number; value: StoredCredential<unknown> | null; gen: number };
const vaultCacheByDb = new WeakMap<object, Map<string, CachedCredEntry>>();
const vaultInflightByDb = new WeakMap<object, Map<string, Promise<StoredCredential<unknown> | null>>>();
const vaultGenByDb = new WeakMap<object, Map<string, number>>();
let vaultGlobalGen = 0;

function getDbGenMap(db: D1Database): Map<string, number> {
  let map = vaultGenByDb.get(db as unknown as object);
  if (!map) {
    map = new Map();
    vaultGenByDb.set(db as unknown as object, map);
  }
  return map;
}

function genKey(userId: string, service: ServiceId): string {
  return `${userId}\0${service}`;
}

function getEntryGen(db: D1Database, userId: string, service: ServiceId): number {
  return getDbGenMap(db).get(genKey(userId, service)) ?? 0;
}

function bumpEntryGen(db: D1Database, userId?: string, service?: ServiceId): void {
  const gens = getDbGenMap(db);
  vaultGlobalGen++;
  if (!userId && !service) {
    for (const k of gens.keys()) gens.set(k, vaultGlobalGen);
    gens.set("__all__", vaultGlobalGen);
    return;
  }
  if (userId && service) {
    gens.set(genKey(userId, service), vaultGlobalGen);
    return;
  }
  for (const k of gens.keys()) {
    if ((userId && k.startsWith(userId + "\0")) || (service && k.endsWith("\0" + service))) {
      gens.set(k, vaultGlobalGen);
    }
  }
  gens.set("__all__", vaultGlobalGen);
}

function getDbCache(db: D1Database): Map<string, CachedCredEntry> {
  let map = vaultCacheByDb.get(db as unknown as object);
  if (!map) {
    map = new Map();
    vaultCacheByDb.set(db as unknown as object, map);
  }
  return map;
}

function getDbInflight(db: D1Database): Map<string, Promise<StoredCredential<unknown> | null>> {
  let map = vaultInflightByDb.get(db as unknown as object);
  if (!map) {
    map = new Map();
    vaultInflightByDb.set(db as unknown as object, map);
  }
  return map;
}

export function invalidateCredentialCache(db: D1Database, service?: ServiceId, userId?: string): void {
  bumpEntryGen(db, userId, service);
  const cache = vaultCacheByDb.get(db as unknown as object);
  if (!cache) return;
  if (!service && !userId) {
    cache.clear();
    return;
  }
  for (const key of [...cache.keys()]) {
    const [kUser, kSvc] = key.split("\0");
    if ((!userId || kUser === userId) && (!service || kSvc === service)) {
      cache.delete(key);
    }
  }
}

export async function putCredential(
  db: D1Database,
  vaultKey: string,
  service: ServiceId,
  kind: string,
  data: unknown,
  meta: Record<string, unknown> = {},
  expiresAt: string | null = null,
  userId: string = WORKSPACE_USER_ID,
): Promise<void> {
  const { ciphertext, iv } = await encryptJson(vaultKey, data);
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO user_credentials (user_id, service, kind, ciphertext, iv, meta_json, expires_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT(user_id, service) DO UPDATE SET
         kind = excluded.kind,
         ciphertext = excluded.ciphertext,
         iv = excluded.iv,
         meta_json = excluded.meta_json,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`,
    )
    .bind(userId, service, kind, ciphertext, iv, JSON.stringify(meta), expiresAt, now)
    .run();
  invalidateCredentialCache(db, service, userId);
}

async function fetchSingleUserCredential<T = Record<string, unknown>>(
  db: D1Database,
  vaultKey: string,
  service: ServiceId,
  userId: string,
  bypassCache = false,
): Promise<StoredCredential<T> | null> {
  const cacheKey = `${userId}\0${service}\0${vaultKey}`;
  const cache = getDbCache(db);
  if (!bypassCache) {
    const hit = cache.get(cacheKey);
    if (hit && hit.expiresAtMs > Date.now()) {
      return hit.value as StoredCredential<T> | null;
    }
  }
  const inflight = getDbInflight(db);
  if (!bypassCache) {
    const pending = inflight.get(cacheKey);
    if (pending) return (await pending) as StoredCredential<T> | null;
  }
  const loadPromise = (async (): Promise<StoredCredential<unknown> | null> => {
    const startGen = getEntryGen(db, userId, service);
    const startAllGen = getDbGenMap(db).get("__all__") ?? 0;
    const row = await db
      .prepare("SELECT user_id, service, kind, ciphertext, iv, meta_json, expires_at, updated_at FROM user_credentials WHERE user_id = ?1 AND service = ?2")
      .bind(userId, service)
      .first<{
        user_id: string;
        service: ServiceId;
        kind: string;
        ciphertext: string;
        iv: string;
        meta_json: string;
        expires_at: string | null;
        updated_at: string;
      }>();
    if (!row) {
      if (getEntryGen(db, userId, service) === startGen && (getDbGenMap(db).get("__all__") ?? 0) === startAllGen) {
        cache.set(cacheKey, { expiresAtMs: Date.now() + 5_000, value: null, gen: startGen });
      }
      return null;
    }
    const data = await decryptJson<T>(vaultKey, row.ciphertext, row.iv);
    const entry: StoredCredential<T> = {
      userId: row.user_id,
      service: row.service,
      kind: row.kind,
      data,
      meta: JSON.parse(row.meta_json || "{}") as Record<string, unknown>,
      expiresAt: row.expires_at,
      updatedAt: row.updated_at,
    };
    if (getEntryGen(db, userId, service) === startGen && (getDbGenMap(db).get("__all__") ?? 0) === startAllGen) {
      cache.set(cacheKey, { expiresAtMs: Date.now() + VAULT_L1_TTL_MS, value: entry, gen: startGen });
    }
    return entry;
  })();
  inflight.set(cacheKey, loadPromise);
  try {
    return (await loadPromise) as StoredCredential<T> | null;
  } finally {
    if (inflight.get(cacheKey) === loadPromise) inflight.delete(cacheKey);
  }
}

export async function getCredential<T = Record<string, unknown>>(
  db: D1Database,
  vaultKey: string,
  service: ServiceId,
  userId: string = WORKSPACE_USER_ID,
  opts: { allowWorkspaceFallback?: boolean; bypassCache?: boolean } = {},
): Promise<StoredCredential<T> | null> {
  const direct = await fetchSingleUserCredential<T>(db, vaultKey, service, userId, opts.bypassCache === true);
  if (direct) return direct;
  // Two-layer fallback: when a teammate reads a shared company service without a personal key, fall back to __workspace__
  if (userId !== WORKSPACE_USER_ID && opts.allowWorkspaceFallback && SHARED_READ_SERVICES.has(service)) {
    return fetchSingleUserCredential<T>(db, vaultKey, service, WORKSPACE_USER_ID, opts.bypassCache === true);
  }
  return null;
}

/**
 * Resolve a credential respecting the shared-read / own-login-for-writes policy:
 * - mode "read": uses the user's personal credential first, falling back to __workspace__ for shared company services.
 * - mode "write": requires the user's own credential so upstream edits attribute to them personally
 *   (optionally falling back to __workspace__ only for single-key services like Klaviyo when allowSharedWrite is true).
 */
export async function resolveCredentialForActor<T = Record<string, unknown>>(
  db: D1Database,
  vaultKey: string,
  service: ServiceId,
  userId: string,
  mode: "read" | "write",
  allowSharedWrite = false,
  opts: { bypassCache?: boolean } = {},
): Promise<StoredCredential<T> | null> {
  if (userId === WORKSPACE_USER_ID) {
    return getCredential<T>(db, vaultKey, service, WORKSPACE_USER_ID, opts);
  }
  const personal = await getCredential<T>(db, vaultKey, service, userId, { allowWorkspaceFallback: false, bypassCache: opts.bypassCache });
  if (personal) return personal;
  if (mode === "read" && SHARED_READ_SERVICES.has(service)) {
    return getCredential<T>(db, vaultKey, service, WORKSPACE_USER_ID, opts);
  }
  if (mode === "write" && allowSharedWrite && SHARED_WRITE_OPT_IN_SERVICES.has(service)) {
    return getCredential<T>(db, vaultKey, service, WORKSPACE_USER_ID, opts);
  }
  return null;
}

export async function deleteCredential(db: D1Database, service: ServiceId, userId: string = WORKSPACE_USER_ID): Promise<void> {
  await db.prepare("DELETE FROM user_credentials WHERE user_id = ?1 AND service = ?2").bind(userId, service).run();
  invalidateCredentialCache(db, service, userId);
}

/** Preload and decrypt a user's + workspace credentials into the L1 isolate cache in a single D1 roundtrip */
export async function preloadAllCredentials(db: D1Database, vaultKey: string, userId: string = WORKSPACE_USER_ID): Promise<number> {
  const cache = getDbCache(db);
  const gens = getDbGenMap(db);
  const startAllGen = gens.get("__all__") ?? 0;
  const startGens = new Map(gens);
  const rows = userId === WORKSPACE_USER_ID
    ? await db
        .prepare("SELECT user_id, service, kind, ciphertext, iv, meta_json, expires_at, updated_at FROM user_credentials WHERE user_id = ?1")
        .bind(WORKSPACE_USER_ID)
        .all<{
          user_id: string;
          service: ServiceId;
          kind: string;
          ciphertext: string;
          iv: string;
          meta_json: string;
          expires_at: string | null;
          updated_at: string;
        }>()
    : await db
        .prepare("SELECT user_id, service, kind, ciphertext, iv, meta_json, expires_at, updated_at FROM user_credentials WHERE user_id IN (?1, ?2)")
        .bind(userId, WORKSPACE_USER_ID)
        .all<{
          user_id: string;
          service: ServiceId;
          kind: string;
          ciphertext: string;
          iv: string;
          meta_json: string;
          expires_at: string | null;
          updated_at: string;
        }>();
  const exp = Date.now() + VAULT_L1_TTL_MS;
  let loaded = 0;
  await Promise.all(
    rows.results.map(async (row) => {
      try {
        const gk = genKey(row.user_id, row.service);
        const startSvcGen = startGens.get(gk) ?? 0;
        const data = await decryptJson<Record<string, unknown>>(vaultKey, row.ciphertext, row.iv);
        if ((gens.get(gk) ?? 0) !== startSvcGen || (gens.get("__all__") ?? 0) !== startAllGen) {
          return;
        }
        const entry: StoredCredential = {
          userId: row.user_id,
          service: row.service,
          kind: row.kind,
          data,
          meta: JSON.parse(row.meta_json || "{}") as Record<string, unknown>,
          expiresAt: row.expires_at,
          updatedAt: row.updated_at,
        };
        cache.set(`${row.user_id}\0${row.service}\0${vaultKey}`, { expiresAtMs: exp, value: entry, gen: startSvcGen });
        loaded++;
      } catch {
        // Skip corrupted row
      }
    }),
  );
  return loaded;
}

export async function listVaultSummaries(db: D1Database, userId: string = WORKSPACE_USER_ID): Promise<VaultSummary[]> {
  const allServices: ServiceId[] = [
    "zenith_cms",
    "wordpress",
    "amare_work_oauth",
    "amare_work_web",
    "monday",
    "pumble",
    "checkout",
    "google_workspace",
    "cloudflare_amare",
    "cloudflare_personal",
    "klaviyo_amare",
    "github_amare",
  ];
  const [personalRows, wsRows] = await Promise.all([
    db
      .prepare("SELECT service, kind, meta_json, expires_at, updated_at FROM user_credentials WHERE user_id = ?1")
      .bind(userId)
      .all<{ service: ServiceId; kind: string; meta_json: string; expires_at: string | null; updated_at: string }>(),
    userId === WORKSPACE_USER_ID
      ? Promise.resolve({ results: [] as Array<{ service: ServiceId; kind: string; meta_json: string; expires_at: string | null; updated_at: string }> })
      : db
          .prepare("SELECT service, kind, meta_json, expires_at, updated_at FROM user_credentials WHERE user_id = ?1")
          .bind(WORKSPACE_USER_ID)
          .all<{ service: ServiceId; kind: string; meta_json: string; expires_at: string | null; updated_at: string }>(),
  ]);
  const personalById = new Map(personalRows.results.map((r) => [r.service, r]));
  const wsById = new Map(wsRows.results.map((r) => [r.service, r]));
  return allServices.map((service) => {
    const pRow = personalById.get(service);
    if (pRow) {
      return {
        service,
        kind: pRow.kind,
        connected: true,
        scope: userId === WORKSPACE_USER_ID ? "workspace" : "personal",
        meta: JSON.parse(pRow.meta_json || "{}") as Record<string, unknown>,
        expiresAt: pRow.expires_at,
        updatedAt: pRow.updated_at,
      };
    }
    const wRow = SHARED_READ_SERVICES.has(service) ? wsById.get(service) : undefined;
    if (wRow) {
      return {
        service,
        kind: wRow.kind,
        connected: true,
        scope: "workspace",
        meta: JSON.parse(wRow.meta_json || "{}") as Record<string, unknown>,
        expiresAt: wRow.expires_at,
        updatedAt: wRow.updated_at,
      };
    }
    return { service, kind: "unconfigured", connected: false, scope: "none", meta: {}, expiresAt: null, updatedAt: null };
  });
}

export async function logAudit(
  db: D1Database,
  actor: string,
  service: string,
  action: string,
  ok: boolean,
  durationMs: number,
  detail: Record<string, unknown> = {},
): Promise<void> {
  try {
    const cleanDetail = scrubSecrets(detail);
    await db
      .prepare(
        "INSERT INTO audit_log (ts, actor, action, service, ok, duration_ms, detail_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      )
      .bind(new Date().toISOString(), actor, action, service, ok ? 1 : 0, Math.round(durationMs), JSON.stringify(cleanDetail))
      .run();
  } catch {
    // Audit write must not break primary tool execution
  }
}

