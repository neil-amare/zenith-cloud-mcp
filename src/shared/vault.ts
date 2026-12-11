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
}

export async function getCredential<T = Record<string, unknown>>(
  db: D1Database,
  vaultKey: string,
  service: ServiceId,
  userId: string = WORKSPACE_USER_ID,
  opts: { allowWorkspaceFallback?: boolean } = {},
): Promise<StoredCredential<T> | null> {
  const queryOne = (uid: string) =>
    db
      .prepare("SELECT user_id, service, kind, ciphertext, iv, meta_json, expires_at, updated_at FROM user_credentials WHERE user_id = ?1 AND service = ?2")
      .bind(uid, service)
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

  let row = await queryOne(userId);
  // Two-layer fallback: when a teammate reads a shared company service without a personal key, fall back to __workspace__
  if (!row && userId !== WORKSPACE_USER_ID && opts.allowWorkspaceFallback && SHARED_READ_SERVICES.has(service)) {
    row = await queryOne(WORKSPACE_USER_ID);
  }
  if (!row) return null;
  const data = await decryptJson<T>(vaultKey, row.ciphertext, row.iv);
  return {
    userId: row.user_id,
    service: row.service,
    kind: row.kind,
    data,
    meta: JSON.parse(row.meta_json || "{}") as Record<string, unknown>,
    expiresAt: row.expires_at,
    updatedAt: row.updated_at,
  };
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
): Promise<StoredCredential<T> | null> {
  if (userId === WORKSPACE_USER_ID) {
    return getCredential<T>(db, vaultKey, service, WORKSPACE_USER_ID);
  }
  const personal = await getCredential<T>(db, vaultKey, service, userId, { allowWorkspaceFallback: false });
  if (personal) return personal;
  if (mode === "read" && SHARED_READ_SERVICES.has(service)) {
    return getCredential<T>(db, vaultKey, service, WORKSPACE_USER_ID);
  }
  if (mode === "write" && allowSharedWrite && SHARED_WRITE_OPT_IN_SERVICES.has(service)) {
    return getCredential<T>(db, vaultKey, service, WORKSPACE_USER_ID);
  }
  return null;
}

export async function deleteCredential(db: D1Database, service: ServiceId, userId: string = WORKSPACE_USER_ID): Promise<void> {
  await db.prepare("DELETE FROM user_credentials WHERE user_id = ?1 AND service = ?2").bind(userId, service).run();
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

