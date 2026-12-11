import { WORKSPACE_USER_ID } from "../shared/users.js";
import { getCredential, putCredential } from "../shared/vault.js";

export interface GoogleWorkspaceCreds {
  access_token: string;
  refresh_token?: string;
  expires_at_ms: number;
  email?: string;
  scope?: string;
}

export class GoogleDirectConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly clientId: string | undefined,
    private readonly clientSecret: string | undefined,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly authPortalUrl = "",
  ) {}

  async getValidAccessToken(): Promise<{ token: string; email?: string }> {
    const cred = await getCredential<GoogleWorkspaceCreds>(this.db, this.vaultKey, "google_workspace", this.userId);
    const portal = this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
    if (!cred?.data?.access_token) {
      throw new Error(`Google Workspace (Gmail & Drive) is not connected. Sign in with Google at ${portal}.`);
    }
    if (cred.data.expires_at_ms - 60_000 > Date.now()) {
      return { token: cred.data.access_token, email: cred.data.email };
    }
    if (!cred.data.refresh_token || !this.clientId || !this.clientSecret) {
      throw new Error(`Google Workspace token expired. Reconnect Google at ${portal}.`);
    }
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        refresh_token: cred.data.refresh_token,
        grant_type: "refresh_token",
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`Google token refresh failed (${res.status}). Reconnect at ${portal}.`);
    }
    const refreshed = (await res.json()) as { access_token: string; expires_in?: number; scope?: string };
    const nextExp = Date.now() + (refreshed.expires_in ?? 3600) * 1000;
    const nextData: GoogleWorkspaceCreds = {
      ...cred.data,
      access_token: refreshed.access_token,
      expires_at_ms: nextExp,
      scope: refreshed.scope || cred.data.scope,
    };
    await putCredential(
      this.db,
      this.vaultKey,
      "google_workspace",
      "oauth2",
      nextData,
      { ...cred.meta, refreshedAt: new Date().toISOString() },
      new Date(nextExp).toISOString(),
      this.userId,
    );
    return { token: nextData.access_token, email: nextData.email };
  }

  async api(url: string, opts: { method?: string; body?: unknown } = {}) {
    const { token } = await this.getValidAccessToken();
    const parsed = new URL(url);
    const allowedOrigins = new Set([
      "https://gmail.googleapis.com",
      "https://www.googleapis.com",
      "https://docs.googleapis.com",
      "https://sheets.googleapis.com",
      "https://calendar.googleapis.com",
    ]);
    if (!allowedOrigins.has(parsed.origin.toLowerCase())) {
      throw new Error(`Blocked non-Google API origin: ${parsed.origin}`);
    }
    const res = await fetch(parsed.toString(), {
      method: opts.method || "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(25_000),
    });
    const raw = await res.text();
    if (!res.ok) throw new Error(`Google API HTTP ${res.status}: ${raw.slice(0, 260)}`);
    return raw ? JSON.parse(raw) : { ok: true };
  }
}
