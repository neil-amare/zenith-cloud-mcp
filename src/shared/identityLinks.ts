import { humanHeaders } from "./human.js";
import { WORKSPACE_USER_ID } from "./users.js";

export async function upsertVerifiedIdentityLink(
  db: D1Database,
  args: {
    userId: string;
    service: string;
    workspaceRef?: string;
    externalId: string;
    externalEmail?: string;
    displayName?: string;
    verifiedBy?: "provider_api" | "admin_confirmed" | "user_confirmed";
  },
): Promise<boolean> {
  if (!args.userId || args.userId === WORKSPACE_USER_ID || !args.externalId) return false;
  const now = new Date().toISOString();
  try {
    const res = await db
      .prepare(
        `INSERT INTO user_identity_links (user_id, service, workspace_ref, external_id, external_email, display_name, verified_by, status, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'confirmed', ?8)
         ON CONFLICT(user_id, service, workspace_ref) DO UPDATE SET
           external_id = excluded.external_id,
           external_email = COALESCE(NULLIF(excluded.external_email, ''), user_identity_links.external_email),
           display_name = COALESCE(NULLIF(excluded.display_name, ''), user_identity_links.display_name),
           verified_by = excluded.verified_by,
           status = 'confirmed',
           updated_at = excluded.updated_at`,
      )
      .bind(
        args.userId,
        args.service,
        args.workspaceRef || "",
        String(args.externalId).trim(),
        String(args.externalEmail || "").trim().toLowerCase(),
        String(args.displayName || "").trim(),
        args.verifiedBy || "provider_api",
        now,
      )
      .run();
    return (res as { success?: boolean } | null | undefined)?.success !== false;
  } catch {
    return false;
  }
}

export async function revokeIdentityLink(db: D1Database, userId: string, service: string): Promise<void> {
  if (!userId || userId === WORKSPACE_USER_ID) return;
  await db
    .prepare("DELETE FROM user_identity_links WHERE user_id = ?1 AND service = ?2")
    .bind(userId, service)
    .run()
    .catch(() => {});
}

export interface ProviderIdentityCheckResult {
  ok: boolean;
  linked: boolean;
  externalId?: string;
  email?: string;
  name?: string;
  error?: string;
}

/** Verify a personal Monday credential directly against Monday /v2 me and link only on exact verified email match. */
export async function verifyAndLinkPersonalMonday(
  db: D1Database,
  args: {
    userId: string;
    expectedEmail: string;
    baseUrl: string;
    cred: { apiToken?: string; cookieHeader?: string; baseUrl?: string } | null;
    fetchImpl?: typeof fetch;
  },
): Promise<ProviderIdentityCheckResult> {
  if (!args.userId || args.userId === WORKSPACE_USER_ID) {
    return { ok: false, linked: false, error: "Personal user account required" };
  }
  if (!args.cred || (!args.cred.apiToken && !args.cred.cookieHeader)) {
    return { ok: false, linked: false, error: "No personal Monday login saved. Connect your own Monday account first." };
  }
  const useApiToken = Boolean(args.cred.apiToken);
  const base = (args.cred.baseUrl || args.baseUrl || "https://tryzenith.monday.com").replace(/\/+$/, "");
  const endpoint = useApiToken ? "https://api.monday.com/v2" : `${base}/v2`;
  const headers: Record<string, string> = humanHeaders(base, {
    "Content-Type": "application/json",
    "api-version": "2025-04",
    ...(useApiToken ? { Authorization: args.cred.apiToken! } : {}),
    ...(!useApiToken && args.cred.cookieHeader ? { Cookie: args.cred.cookieHeader } : {}),
  });
  const f = args.fetchImpl || fetch;
  const res = await f(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ query: "query { me { id name email } }" }),
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null);
  if (!res || !res.ok) {
    return { ok: false, linked: false, error: `Monday session rejected (${res ? `HTTP ${res.status}` : "network error"})` };
  }
  const json = (await res.json().catch(() => null)) as { data?: { me?: { id?: string | number; name?: string; email?: string } }; errors?: unknown[] } | null;
  const me = json?.data?.me;
  if (!me?.id || (Array.isArray(json?.errors) && json.errors.length > 0)) {
    return { ok: false, linked: false, error: "Monday session did not return a verified user identity" };
  }
  const providerId = String(me.id).trim();
  const providerEmail = String(me.email || "").trim().toLowerCase();
  const providerName = String(me.name || "").trim();
  const expected = args.expectedEmail.trim().toLowerCase();
  if (!providerEmail || providerEmail !== expected) {
    return {
      ok: false,
      linked: false,
      externalId: providerId,
      email: providerEmail || undefined,
      name: providerName || undefined,
      error: providerEmail
        ? "Signed-in Monday account email does not match your Zenith account. Identity was not linked."
        : "Monday did not return a verified email address. Identity was not linked.",
    };
  }
  const saved = await upsertVerifiedIdentityLink(db, {
    userId: args.userId,
    service: "monday",
    externalId: providerId,
    externalEmail: providerEmail,
    displayName: providerName,
    verifiedBy: "provider_api",
  });
  if (!saved) {
    return { ok: false, linked: false, error: "Monday session verified, but saving the identity link failed. Try again." };
  }
  return { ok: true, linked: true, externalId: providerId, email: providerEmail, name: providerName || providerEmail };
}

/** Verify a personal Pumble credential directly against Pumble workspaceUsers/me and link only on exact verified email match. Never trusts submitted IDs. */
export async function verifyAndLinkPersonalPumble(
  db: D1Database,
  args: {
    userId: string;
    expectedEmail: string;
    apiBaseUrl?: string;
    cred: { workspaceId?: string; authToken?: string; cookieHeader?: string } | null;
    fetchImpl?: typeof fetch;
  },
): Promise<ProviderIdentityCheckResult> {
  if (!args.userId || args.userId === WORKSPACE_USER_ID) {
    return { ok: false, linked: false, error: "Personal user account required" };
  }
  const ws = String(args.cred?.workspaceId || "").trim();
  const authToken = String(args.cred?.authToken || "").trim();
  const cookieHeader = String(args.cred?.cookieHeader || "").trim();
  if (!args.cred || !ws || (!authToken && !cookieHeader)) {
    return { ok: false, linked: false, error: "No personal Pumble login saved. Connect your own Pumble account first." };
  }
  const apiBase = (args.apiBaseUrl || "https://api-ga.pumble.com").replace(/\/+$/, "");
  const f = args.fetchImpl || fetch;
  const res = await f(`${apiBase}/workspaces/${encodeURIComponent(ws)}/workspaceUsers/me`, {
    headers: {
      ...humanHeaders("https://app.pumble.com"),
      ...(authToken ? { authtoken: authToken } : {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null);
  if (!res || !res.ok) {
    return { ok: false, linked: false, error: `Pumble session rejected (${res ? `HTTP ${res.status}` : "network error"})` };
  }
  const raw = (await res.json().catch(() => null)) as {
    id?: string;
    email?: string;
    name?: string;
    displayName?: string;
    workspaceUser?: { id?: string; email?: string; name?: string; displayName?: string };
  } | null;
  const userObj = raw?.workspaceUser || raw;
  const providerId = String(userObj?.id || raw?.id || "").trim();
  const providerEmail = String(userObj?.email || raw?.email || "").trim().toLowerCase();
  const providerName = String(userObj?.displayName || userObj?.name || raw?.displayName || raw?.name || "").trim();
  if (!providerId) {
    return { ok: false, linked: false, error: "Pumble did not return a verified workspace user ID" };
  }
  const expected = args.expectedEmail.trim().toLowerCase();
  if (!providerEmail || providerEmail !== expected) {
    return {
      ok: false,
      linked: false,
      externalId: providerId,
      email: providerEmail || undefined,
      name: providerName || undefined,
      error: providerEmail
        ? "Signed-in Pumble account email does not match your Zenith account. Identity was not linked."
        : "Pumble did not return a verified email address. Identity was not linked.",
    };
  }
  const saved = await upsertVerifiedIdentityLink(db, {
    userId: args.userId,
    service: "pumble",
    workspaceRef: ws,
    externalId: providerId,
    externalEmail: providerEmail,
    displayName: providerName,
    verifiedBy: "provider_api",
  });
  if (!saved) {
    return { ok: false, linked: false, error: "Pumble session verified, but saving the identity link failed. Try again." };
  }
  return { ok: true, linked: true, externalId: providerId, email: providerEmail, name: providerName || providerEmail };
}
