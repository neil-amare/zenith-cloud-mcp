import { WORKSPACE_USER_ID } from "../shared/users.js";
import { getCredential, putCredential } from "../shared/vault.js";

export interface GoogleWorkspaceCreds {
  access_token?: string;
  refresh_token?: string;
  expires_at_ms?: number;
  email?: string;
  scope?: string;
  provider?: "direct" | "managed";
  gmailAccountId?: string;
  driveAccountId?: string;
  composioUserId?: string;
}

export class GoogleDirectConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly clientId: string | undefined,
    private readonly clientSecret: string | undefined,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly authPortalUrl = "",
    private readonly composioApiKey?: string,
  ) {}

  async getCredentialInfo(): Promise<GoogleWorkspaceCreds | null> {
    const cred = await getCredential<GoogleWorkspaceCreds>(this.db, this.vaultKey, "google_workspace", this.userId);
    return cred?.data || null;
  }

  async getValidAccessToken(serviceHint: "gmail" | "drive" = "gmail", rejectedToken?: string): Promise<{ token: string; email?: string }> {
    const cred = await getCredential<GoogleWorkspaceCreds>(this.db, this.vaultKey, "google_workspace", this.userId, {
      bypassCache: rejectedToken !== undefined,
    });
    const portal = this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
    if (!cred?.data) {
      throw new Error(`Google Workspace (Gmail & Drive) is not connected. Sign in with Google at ${portal}.`);
    }
    if (cred.data.provider === "managed") {
      const acctId = serviceHint === "drive" ? cred.data.driveAccountId || cred.data.gmailAccountId : cred.data.gmailAccountId || cred.data.driveAccountId;
      if (!acctId || !this.composioApiKey) {
        throw new Error(`Google Workspace connection needs a refresh. Reconnect at ${portal}.`);
      }
      const res = await fetch(`https://backend.composio.dev/api/v3/connected_accounts/${encodeURIComponent(acctId)}`, {
        headers: { "x-api-key": this.composioApiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        throw new Error(`Google Workspace session check failed (${res.status}). Reconnect at ${portal}.`);
      }
      const acct = (await res.json()) as { status?: string; state?: { val?: { access_token?: string } } };
      const tok = acct?.state?.val?.access_token;
      if (acct?.status !== "ACTIVE" || !tok) {
        throw new Error(`Google Workspace session expired. Reconnect at ${portal}.`);
      }
      return { token: tok, email: cred.data.email };
    }
    if (!cred.data.access_token) {
      throw new Error(`Google Workspace (Gmail & Drive) is not connected. Sign in with Google at ${portal}.`);
    }
    if (cred.data.access_token !== rejectedToken && cred.data.expires_at_ms && cred.data.expires_at_ms - 60_000 > Date.now()) {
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
    if (!refreshed?.access_token) {
      throw new Error(`Google token refresh returned no access token. Reconnect at ${portal}.`);
    }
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
    return { token: refreshed.access_token, email: nextData.email };
  }

  async api(url: string, opts: { method?: string; body?: unknown } = {}) {
    const parsed = new URL(url);
    const hint: "gmail" | "drive" = parsed.hostname.toLowerCase() === "gmail.googleapis.com" ? "gmail" : "drive";
    const { token } = await this.getValidAccessToken(hint);
    return this.request(parsed, token, opts);
  }

  private async request(
    parsed: URL,
    token: string,
    opts: { method?: string; body?: unknown },
    renew?: () => Promise<{ token: string }>,
  ): Promise<unknown> {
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
    if (res.status === 401 && renew) {
      const replacement = await renew();
      return this.request(parsed, replacement.token, opts);
    }
    if (!res.ok) throw new Error(`Google API HTTP ${res.status}: ${raw.slice(0, 260)}`);
    return raw ? JSON.parse(raw) : { ok: true };
  }

  async isConnected(): Promise<boolean> {
    const cred = await getCredential<GoogleWorkspaceCreds>(this.db, this.vaultKey, "google_workspace", this.userId);
    return Boolean(cred?.data?.access_token || cred?.data?.gmailAccountId || cred?.data?.driveAccountId);
  }

  async hasDriveAccess(): Promise<boolean> {
    const cred = await getCredential<GoogleWorkspaceCreds>(this.db, this.vaultKey, "google_workspace", this.userId);
    if (!cred?.data) return false;
    if (cred.data.provider === "managed") return Boolean(cred.data.driveAccountId);
    return Boolean(cred.data.access_token);
  }

  async getProfile(): Promise<{ emailAddress: string; historyId?: string }> {
    const res = (await this.api("https://gmail.googleapis.com/gmail/v1/users/me/profile")) as {
      emailAddress?: string;
      historyId?: string;
    };
    return { emailAddress: res.emailAddress || "", historyId: res.historyId };
  }

  async fetchGmailMessages(query: string, maxResults = 50, pageToken?: string): Promise<{
    messages: Array<{ id: string; threadId: string; sender: string; subject: string; snippet: string; ts: string; labels: string[]; isUnread: boolean }>;
    nextPageToken?: string;
  }> {
    const cap = Math.min(Math.max(maxResults, 1), 100);
    const qs = new URLSearchParams({ q: query, maxResults: String(cap) });
    if (pageToken) qs.set("pageToken", pageToken);
    const initial = await this.getValidAccessToken("gmail");
    let renewal: Promise<{ token: string }> | undefined;
    const renew = () => renewal ??= this.getValidAccessToken("gmail", initial.token);
    const read = async (url: string) => {
      const access = renewal ? await renewal : initial;
      return this.request(new URL(url), access.token, {}, renewal ? undefined : renew);
    };
    const list = (await read(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${qs}`)) as {
      messages?: Array<{ id: string; threadId?: string }>;
      nextPageToken?: string;
    };
    const ids = (list.messages || []).slice(0, cap);
    const out: Array<{ id: string; threadId: string; sender: string; subject: string; snippet: string; ts: string; labels: string[]; isUnread: boolean }> = [];
    for (let i = 0; i < ids.length; i += 8) {
      const batch = ids.slice(i, i + 8);
      const fetched = await Promise.all(
        batch.map(async (item) => {
          const msg = (await read(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
          )) as {
            id: string;
            threadId?: string;
            snippet?: string;
            internalDate?: string;
            labelIds?: string[];
            payload?: { headers?: Array<{ name: string; value: string }> };
          };
          const hdr = (n: string) => msg.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value || "";
          const labels = Array.isArray(msg.labelIds) ? msg.labelIds : [];
          const ms = msg.internalDate ? Number(msg.internalDate) : Date.now();
          return {
            id: msg.id,
            threadId: msg.threadId || "",
            sender: hdr("from"),
            subject: hdr("subject") || "(no subject)",
            snippet: String(msg.snippet || "").replace(/\s+/g, " ").slice(0, 320),
            ts: new Date(Number.isFinite(ms) && ms > 0 ? ms : Date.now()).toISOString(),
            labels,
            isUnread: labels.includes("UNREAD"),
          };
        }),
      );
      out.push(...fetched);
    }
    return { messages: out, nextPageToken: list.nextPageToken };
  }

  async readGoogleDocText(docId: string): Promise<{ id: string; title: string; text: string }> {
    const doc = (await this.api(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}`)) as {
      title?: string;
      body?: { content?: Array<{ paragraph?: { elements?: Array<{ textRun?: { content?: string } }> } }> };
    };
    const chunks: string[] = [];
    for (const block of doc.body?.content || []) {
      for (const el of block.paragraph?.elements || []) {
        if (el.textRun?.content) chunks.push(el.textRun.content);
      }
    }
    return { id: docId, title: doc.title || docId, text: chunks.join("").slice(0, 30_000) };
  }

  async readGoogleSheetSummary(sheetId: string): Promise<{ id: string; title: string; sheets: string[]; preview: unknown[][] }> {
    const meta = (await this.api(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=properties.title,sheets.properties.title`)) as {
      properties?: { title?: string };
      sheets?: Array<{ properties?: { title?: string } }>;
    };
    const sheets = (meta.sheets || []).map((s) => s.properties?.title || "").filter(Boolean);
    const firstSheet = sheets[0] || "Sheet1";
    const vals = (await this.api(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(firstSheet)}!A1:Z40`)) as {
      values?: unknown[][];
    };
    return { id: sheetId, title: meta.properties?.title || sheetId, sheets, preview: vals.values || [] };
  }
}
