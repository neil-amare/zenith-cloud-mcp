import { humanHeaders } from "./human.js";
import { WORKSPACE_USER_ID } from "./users.js";

export async function fetchMondayCsrfToken(baseUrl: string, cookieHeader: string, request: typeof fetch = fetch): Promise<string | undefined> {
  const res = await request(`${baseUrl}/`, {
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
  expired?: boolean;
}

export async function confirmProviderIdentity(
  db: D1Database,
  args: {
    userId: string;
    service: "monday" | "pumble";
    workspaceRef?: string;
    expectedEmail: string;
    externalId: string;
    externalEmail: string;
    displayName: string;
  },
): Promise<ProviderIdentityCheckResult> {
  const { userId, service, workspaceRef = "" } = args;
  const externalId = args.externalId.trim();
  const email = args.externalEmail.trim().toLowerCase();
  const expected = args.expectedEmail.trim().toLowerCase();
  if (!externalId || !email || !expected || !userId || userId === WORKSPACE_USER_ID || (service === "pumble" && !workspaceRef)) {
    return { ok: false, linked: false, error: "The provider did not confirm the required account details." };
  }
  if (email === expected) {
    const saved = await upsertVerifiedIdentityLink(db, {
      userId, service, workspaceRef, externalId, externalEmail: email, displayName: args.displayName,
    });
    if (!saved) return { ok: false, linked: false, error: "Could not save the verified account link." };
  } else {
    // A roster match alone cannot authorize a different sign-in email.
    const alias = await db.prepare(
      `UPDATE user_identity_links SET updated_at = ?1
       WHERE user_id = ?2 AND service = ?3 AND workspace_ref = ?4
         AND external_id = ?5 AND lower(external_email) = ?6
         AND status = 'confirmed' AND verified_by = 'admin_confirmed'
         AND NOT EXISTS (SELECT 1 FROM users WHERE lower(email) = ?6 AND id <> ?2)
         AND NOT EXISTS (
           SELECT 1 FROM user_identity_links other WHERE other.user_id <> ?2
           AND other.service = ?3 AND other.status = 'confirmed'
           AND (other.external_id = ?5 OR lower(other.external_email) = ?6)
         )
       RETURNING external_id`,
    ).bind(new Date().toISOString(), userId, service, workspaceRef, externalId, email).first();
    if (!alias) {
      return { ok: false, linked: false, error: "Sign in with your Zenith email or the account approved for this workspace." };
    }
  }
  return { ok: true, linked: true, externalId, email, name: args.displayName || email };
}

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
  const base = (args.baseUrl || "https://tryzenith.monday.com").replace(/\/+$/, "");
  const endpoint = useApiToken ? "https://api.monday.com/v2" : `${base}/v2`;
  const f = args.fetchImpl || fetch;
  const csrf = !useApiToken && args.cred.cookieHeader
    ? await fetchMondayCsrfToken(base, args.cred.cookieHeader, f).catch(() => undefined)
    : undefined;
  const headers = humanHeaders(base, {
    "Content-Type": "application/json",
    "api-version": "2025-04",
    ...(useApiToken ? { Authorization: args.cred.apiToken! } : { Cookie: args.cred.cookieHeader! }),
    ...(csrf ? { "x-csrf-token": csrf } : {}),
  });
  const res = await f(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ query: "query { me { id name email } }" }),
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null);
  if (!res || !res.ok) {
    return { ok: false, linked: false, expired: res?.status === 401, error: `Monday session rejected (${res ? `HTTP ${res.status}` : "network error"})` };
  }
  const json = (await res.json().catch(() => null)) as { data?: { me?: { id?: string | number; name?: string; email?: string } }; errors?: unknown[] } | null;
  const me = json?.data?.me;
  if (!me?.id || (Array.isArray(json?.errors) && json.errors.length > 0)) {
    return { ok: false, linked: false, error: "Monday session did not return a verified user identity" };
  }
  return confirmProviderIdentity(db, {
    userId: args.userId,
    expectedEmail: args.expectedEmail,
    service: "monday",
    externalId: String(me.id),
    externalEmail: String(me.email || ""),
    displayName: String(me.name || "").trim(),
  });
}

export async function verifyAndLinkPersonalPumble(
  db: D1Database,
  args: {
    userId: string;
    expectedEmail: string;
    apiBaseUrl?: string;
    cred: { workspaceId?: string; apiKey?: string; authToken?: string; cookieHeader?: string } | null;
    fetchImpl?: typeof fetch;
  },
): Promise<ProviderIdentityCheckResult> {
  if (!args.userId || args.userId === WORKSPACE_USER_ID) {
    return { ok: false, linked: false, error: "Personal user account required" };
  }
  const ws = String(args.cred?.workspaceId || "").trim();
  const apiKey = args.cred?.apiKey?.trim();
  const authToken = String(args.cred?.authToken || "").trim();
  const cookieHeader = String(args.cred?.cookieHeader || "").trim();
  if (!args.cred || !ws || (!apiKey && !authToken && !cookieHeader)) {
    return { ok: false, linked: false, error: "No personal Pumble login saved. Connect your own Pumble account first." };
  }
  const apiBase = (args.apiBaseUrl || "https://api-ga.pumble.com").replace(/\/+$/, "");
  const f = args.fetchImpl || fetch;
  const res = await f(`${apiBase}/info`, {
    headers: {
      ...humanHeaders("https://app.pumble.com"),
      ...(apiKey ? { ApiKey: apiKey } : {}),
      ...(authToken ? { authtoken: authToken } : {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null);
  if (!res || !res.ok) {
    return { ok: false, linked: false, expired: res?.status === 401, error: `Pumble session rejected (${res ? `HTTP ${res.status}` : "network error"})` };
  }
  const raw = (await res.json().catch(() => null)) as {
    workspace?: { id?: string };
    workspaceUser?: { workspaceId?: string; id?: string; email?: string; name?: string; displayName?: string };
  } | null;
  const userObj = raw?.workspaceUser;
  if (!userObj || userObj.workspaceId !== ws || (raw?.workspace?.id && raw.workspace.id !== ws)) {
    return { ok: false, linked: false, error: "Pumble did not confirm the selected workspace." };
  }
  return confirmProviderIdentity(db, {
    userId: args.userId,
    expectedEmail: args.expectedEmail,
    service: "pumble",
    workspaceRef: ws,
    externalId: String(userObj?.id || ""),
    externalEmail: String(userObj?.email || ""),
    displayName: String(userObj?.displayName || userObj?.name || "").trim(),
  });
}
