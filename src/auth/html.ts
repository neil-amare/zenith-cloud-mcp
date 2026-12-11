import type { VaultSummary } from "../shared/vault.js";
import type { UserRecord } from "../shared/users.js";

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pageShell(title: string, body: string): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(title)}</title>
  <style>
    :root { --bg:#0d0e11; --panel:#16181e; --border:#272a34; --fg:#f3f4f6; --muted:#9ca3af; --gold:#e5b84b; --ok:#22c55e; --warn:#f59e0b; --err:#ef4444; --info:#38bdf8; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:Inter,system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--fg); line-height:1.5; }
    .wrap { max-width:960px; margin:36px auto; padding:0 20px; }
    .card { background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:20px 24px; margin-bottom:16px; }
    h1 { font-size:22px; margin:0 0 8px; }
    h2 { font-size:16px; margin:0 0 10px; color:var(--gold); }
    p { color:var(--muted); margin:0 0 12px; font-size:14px; }
    label { display:block; font-size:13px; color:#d1d5db; margin:10px 0 4px; }
    input[type=text], input[type=password], input[type=email], textarea, select {
      width:100%; background:#0b0c0f; color:var(--fg); border:1px solid var(--border);
      border-radius:8px; padding:10px 12px; font-size:14px; font-family:inherit;
    }
    textarea { min-height:76px; font-family:ui-monospace,monospace; font-size:12px; }
    .btn { display:inline-block; background:var(--gold); color:#111; font-weight:600; border:none; border-radius:8px; padding:10px 16px; font-size:14px; cursor:pointer; text-decoration:none; }
    .btn.secondary { background:#232630; color:var(--fg); border:1px solid var(--border); }
    .btn.danger { background:#3a1719; color:#fca5a5; border:1px solid #7f1d1d; }
    .row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
    .badge { display:inline-block; font-size:12px; padding:2px 8px; border-radius:999px; font-weight:600; }
    .badge.ok { background:rgba(34,197,94,.15); color:var(--ok); }
    .badge.shared { background:rgba(56,189,248,.15); color:var(--info); }
    .badge.miss { background:rgba(245,158,11,.15); color:var(--warn); }
    .err { background:rgba(239,68,68,.12); border:1px solid rgba(239,68,68,.4); color:#fca5a5; padding:10px 14px; border-radius:8px; margin-bottom:14px; font-size:13px; }
    .okbox { background:rgba(34,197,94,.12); border:1px solid rgba(34,197,94,.4); color:#86efac; padding:10px 14px; border-radius:8px; margin-bottom:14px; font-size:13px; word-break:break-all; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(320px,1fr)); gap:14px; }
    code, pre { background:#0b0c0f; padding:2px 6px; border-radius:4px; font-size:12px; color:#e5e7eb; }
    pre { padding:12px; overflow:auto; border:1px solid var(--border); }
    .scope-list { display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:6px; margin:12px 0; }
    .scope-item { display:flex; align-items:center; gap:6px; font-size:13px; background:#0b0c0f; padding:6px 8px; border-radius:6px; border:1px solid var(--border); }
    .tabs { display:flex; gap:8px; margin-bottom:14px; }
  </style>
</head>
<body><div class="wrap">${body}</div></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
    },
  });
}

export function renderLoginPage(opts: { brand: string; next: string; allowedDomains: string; error?: string; info?: string }): Response {
  return pageShell(
    `Sign In | ${opts.brand} Cloud MCP`,
    `<div class="card" style="max-width:440px;margin:48px auto">
      <h1>${esc(opts.brand)} Cloud MCP</h1>
      <p>Sign in with your company email (${esc(opts.allowedDomains)}) to connect your AI tools and manage your personal credentials.</p>
      ${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
      ${opts.info ? `<div class="okbox">${esc(opts.info)}</div>` : ""}
      <form method="POST" action="/login">
        <input type="hidden" name="next" value="${esc(opts.next)}">
        <label for="email">Work email</label>
        <input id="email" name="email" type="email" autocomplete="email" required autofocus placeholder="you@amaregroup.ph">
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required>
        <div class="row" style="margin-top:16px;justify-content:space-between">
          <button class="btn" type="submit">Sign In</button>
          <a class="btn secondary" href="/signup?next=${encodeURIComponent(opts.next)}">Create Account</a>
        </div>
      </form>
    </div>`,
  );
}

export function renderSignupPage(opts: { brand: string; next: string; allowedDomains: string; requireInvite: boolean; error?: string }): Response {
  return pageShell(
    `Create Account | ${opts.brand} Cloud MCP`,
    `<div class="card" style="max-width:440px;margin:48px auto">
      <h1>Create your ${esc(opts.brand)} MCP account</h1>
      <p>Restricted to <code>${esc(opts.allowedDomains)}</code> emails. You immediately get shared company read access plus your own private encrypted vault.</p>
      ${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
      <form method="POST" action="/signup">
        <input type="hidden" name="next" value="${esc(opts.next)}">
        <label for="name">Display name</label>
        <input id="name" name="name" type="text" required placeholder="Your Name">
        <label for="email">Work email</label>
        <input id="email" name="email" type="email" autocomplete="email" required placeholder="you@amaregroup.ph">
        <label for="password">Password (min 10 chars)</label>
        <input id="password" name="password" type="password" autocomplete="new-password" minlength="10" required>
        ${opts.requireInvite ? '<label for="inviteCode">Team invite code</label><input id="inviteCode" name="inviteCode" type="text" required>' : ""}
        <div class="row" style="margin-top:16px;justify-content:space-between">
          <button class="btn" type="submit">Create Account</button>
          <a class="btn secondary" href="/login?next=${encodeURIComponent(opts.next)}">Back to Sign In</a>
        </div>
      </form>
    </div>`,
  );
}

export function renderConsentPage(opts: {
  brand: string;
  mcpUrl: string;
  userEmail: string;
  handle: string;
  clientName: string;
  redirectHost: string;
  requestedScopes: string[];
  allScopes: readonly string[];
  headers: Headers;
}): Response {
  const chosen = new Set(opts.requestedScopes.length ? opts.requestedScopes : opts.allScopes);
  const checkboxes = opts.allScopes
    .map(
      (s) =>
        `<label class="scope-item"><input type="checkbox" name="scope" value="${esc(s)}" ${chosen.has(s) ? "checked" : ""}><span>${esc(s)}</span></label>`,
    )
    .join("");
  const resp = pageShell(
    `Authorize AI Client | ${opts.brand} Cloud MCP`,
    `<div class="card" style="max-width:640px;margin:36px auto">
      <h1>Authorize AI Client</h1>
      <p>Signed in as <strong>${esc(opts.userEmail)}</strong>.</p>
      <p><strong>${esc(opts.clientName)}</strong> wants to connect to <code>${esc(opts.mcpUrl)}</code>. Tokens will be sent to <code>${esc(opts.redirectHost)}</code>.</p>
      <form method="POST" action="/authorize/decision">
        <input type="hidden" name="handle" value="${esc(opts.handle)}">
        <h2>Granted capabilities</h2>
        <div class="scope-list">${checkboxes}</div>
        <div class="row" style="margin-top:18px">
          <button class="btn" type="submit" name="decision" value="approve">Approve Connection</button>
          <button class="btn danger" type="submit" name="decision" value="deny">Deny</button>
        </div>
      </form>
    </div>`,
  );
  opts.headers.forEach((v, k) => resp.headers.append(k, v));
  return resp;
}
export function renderSetupWizardPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  user: UserRecord | null;
  vault: VaultSummary[];
  composioEnabled: boolean;
}): Response {
  const connectedPersonal = opts.vault.filter((v) => v.connected && v.scope === "personal").map((v) => v.service);
  const connectedShared = opts.vault.filter((v) => v.connected && v.scope === "workspace").map((v) => v.service);
  const agentPrompt = [
    `Set up ${opts.brand} Cloud MCP for me using ${opts.mcpUrl} (Auth portal: ${opts.issuer}).`,
    `Before changing any files, ask me in ONE short interactive batch of multiple-choice questions:`,
    `1) Which AI tools I use (Claude Desktop/web, ChatGPT web, Codex, Claude Code, Cursor, Devin, OpenCode).`,
    `2) Whether I only need shared Zenith reads (already ready) or also want to connect my personal logins for writes and private DMs/Gmail/Drive.`,
    `3) Whether to remove my old legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) and clean up old local profile folders.`,
    `Then walk me through connecting in under 2 minutes, never print any tokens, and finish by running zenith_onboarding_guide and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8).`,
  ].join("\n");

  return pageShell(
    `Quick Setup Wizard | ${opts.brand} Cloud MCP`,
    `<div class="card">
      <div class="row" style="justify-content:space-between">
        <div>
          <h1>${esc(opts.brand)} Cloud MCP Setup (2 Minutes)</h1>
          <p>Nothing to clone or build. Pick your AI tool below, connect once, and your agent immediately knows every Zenith campaign, page, split test, board, and channel in Philippine time.</p>
        </div>
        <div class="row">
          ${opts.user ? `<a class="btn" href="/connections">Open Connections (${esc(opts.user.email)})</a>` : `<a class="btn" href="/signup?next=/setup">1. Create @amaregroup.ph Account</a><a class="btn secondary" href="/login?next=/setup">Sign In</a>`}
        </div>
      </div>
      ${
        opts.user
          ? `<div class="okbox">Signed in as <strong>${esc(opts.user.email)}</strong>. Shared company sources ready: <strong>${connectedShared.length}</strong> | Your personal logins connected: <strong>${connectedPersonal.length}</strong>.</div>`
          : `<div class="err">Step 1: Click <strong>Create @amaregroup.ph Account</strong> above so your AI tool can sign in under your own name.</div>`
      }
    </div>

    <div class="grid">
      <div class="card">
        <h2>Option 1: ChatGPT Web / Claude Web / Claude Desktop (Zero CLI)</h2>
        <p>No terminal, no tokens to copy. Just paste this single URL into your connector settings and click Connect:</p>
        <pre id="mcpUrlBox">${esc(opts.mcpUrl)}</pre>
        <div class="row" style="margin-top:8px">
          <button class="btn" type="button" onclick="navigator.clipboard.writeText('${esc(opts.mcpUrl)}');this.textContent='Copied URL!'">Copy MCP URL</button>
        </div>
        <p style="margin-top:12px"><strong>Claude:</strong> Settings &rarr; Connectors &rarr; Add custom connector &rarr; paste URL &rarr; sign in.<br><strong>ChatGPT:</strong> Settings &rarr; Connectors &rarr; Create &rarr; paste URL &rarr; OAuth sign in.</p>
      </div>

      <div class="card">
        <h2>Option 2: Codex / Claude Code / Cursor / Devin (1-Paste Agent Prompt)</h2>
        <p>Paste this into your AI coding agent. It will grill you with 3 quick choices, wire up the cloud MCP, remove old local MCPs, and verify everything live:</p>
        <textarea id="agentPromptBox" readonly style="min-height:150px">${esc(agentPrompt)}</textarea>
        <div class="row" style="margin-top:8px">
          <button class="btn" type="button" onclick="navigator.clipboard.writeText(document.getElementById('agentPromptBox').value);this.textContent='Copied Prompt!'">Copy Agent Setup Prompt</button>
          <a class="btn secondary" href="/connections">Mint Personal Token</a>
        </div>
      </div>
    </div>

    <div class="card">
      <h2>Step 2 (Optional): Connect Your Personal Accounts</h2>
      <p>Shared company reads (CMS, WordPress, Checkout, Klaviyo, public Monday, public Pumble) already work automatically. Connect your own accounts on <a href="/connections" style="color:var(--gold)">/connections</a> if you want your AI to also read your private inbox/DMs or make edits under your own name:</p>
      <div class="row" style="margin-top:10px">
        ${opts.composioEnabled ? '<a class="btn" href="/connections">Connect Gmail &amp; Google Drive (1-Click)</a>' : ""}
        <a class="btn secondary" href="/connections">Connect Amare Work (1-Click SMS)</a>
        <a class="btn secondary" href="/connections">Connect WordPress / CMS / Monday / Pumble</a>
      </div>
    </div>

    <div class="card">
      <h2>Step 3: First Things to Ask Your AI</h2>
      <pre>1. "Run zenith_onboarding_guide and help me finish setting up my Zenith tools."
2. "Give me today's Zenith brief in Philippine time."
3. "Search everything for Core Body Lotion."
4. "Check zenith_sync_verify to confirm all 9 sources are live and accurate."</pre>
    </div>`,
  );
}

export function renderConnectionsPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  wpUrl: string;
  cmsUrl: string;
  awUrl: string;
  checkoutUrl: string;
  pumbleWorkspaceId: string;
  user: UserRecord;
  editingScope: "personal" | "workspace";
  vault: VaultSummary[];
  tokens: Array<{ id: string; label: string; token_prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null }>;
  teamUsers?: UserRecord[];
  composioEnabled?: boolean;
  newToken?: string;
  flash?: string;
  error?: string;
}): Response {
  const byId = new Map(opts.vault.map((v) => [v.service, v]));
  const badge = (id: VaultSummary["service"]) => {
    const v = byId.get(id);
    if (!v || !v.connected) return '<span class="badge miss">Not connected</span>';
    if (v.scope === "workspace" && opts.editingScope === "personal") {
      return '<span class="badge shared">Shared read-only (connect yours for writes)</span>';
    }
    return `<span class="badge ok">Connected (${esc(v.kind)})</span>`;
  };
  const scopeInput = `<input type="hidden" name="vaultScope" value="${esc(opts.editingScope)}">`;
  const activeTokens = opts.tokens.filter((t) => !t.revoked_at);
  const tokenRows = activeTokens
    .map(
      (t) =>
        `<div class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
          <div><strong>${esc(t.label)}</strong> <code>${esc(t.token_prefix)}...</code> <span style="color:var(--muted);font-size:12px">created ${esc(t.created_at.slice(0, 10))}</span></div>
          <form method="POST" action="/tokens/revoke" style="margin:0"><input type="hidden" name="tokenId" value="${esc(t.id)}"><button class="btn danger" style="padding:5px 10px;font-size:12px" type="submit">Revoke</button></form>
        </div>`,
    )
    .join("");

  const adminTabs =
    opts.user.role === "admin"
      ? `<div class="tabs">
          <a class="btn ${opts.editingScope === "personal" ? "" : "secondary"}" href="/connections?scope=personal">My Personal Vault (${esc(opts.user.email)})</a>
          <a class="btn ${opts.editingScope === "workspace" ? "" : "secondary"}" href="/connections?scope=workspace">Workspace Shared Sync Vault (__workspace__)</a>
        </div>`
      : "";

  const adminUsersCard =
    opts.user.role === "admin" && opts.teamUsers
      ? `<div class="card">
          <h2>Team Members (Admin)</h2>
          <p>Manage team accounts. Disabling a member immediately revokes their API tokens.</p>
          ${opts.teamUsers
            .map(
              (u) =>
                `<div class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)">
                  <div>
                    <strong>${esc(u.email)}</strong>
                    <span class="badge ${u.status === "active" ? "ok" : "miss"}">${esc(u.status)}</span>
                    <span class="badge shared">${esc(u.role)}</span>
                    <span style="color:var(--muted);font-size:12px"> ${esc(u.name)}</span>
                  </div>
                  ${
                    u.id !== opts.user.id
                      ? `<div class="row">
                          <form method="POST" action="/admin/users/update" style="margin:0">
                            <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                            <input type="hidden" name="role" value="${u.role === "admin" ? "member" : "admin"}">
                            <button class="btn secondary" style="padding:5px 10px;font-size:12px" type="submit">${u.role === "admin" ? "Demote" : "Make Admin"}</button>
                          </form>
                          <form method="POST" action="/admin/users/update" style="margin:0">
                            <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                            <input type="hidden" name="status" value="${u.status === "active" ? "disabled" : "active"}">
                            <button class="btn ${u.status === "active" ? "danger" : "secondary"}" style="padding:5px 10px;font-size:12px" type="submit">${u.status === "active" ? "Disable" : "Re-enable"}</button>
                          </form>
                        </div>`
                      : '<span style="color:var(--muted);font-size:12px">(you)</span>'
                  }
                </div>`,
            )
            .join("")}
        </div>`
      : "";

  return pageShell(
    `Connections | ${opts.brand} Cloud MCP`,
    `<div class="card">
      <div class="row" style="justify-content:space-between">
        <div>
          <h1>${esc(opts.brand)} Cloud MCP Connections</h1>
          <p>Signed in as <strong>${esc(opts.user.email)}</strong> (${esc(opts.user.role)}). Your personal vault is AES-256-GCM encrypted and isolated to your account.</p>
        </div>
        <div class="row">
          <a class="btn secondary" href="/setup">Quick Setup Wizard</a>
          <form method="POST" action="/logout" style="margin:0"><button class="btn secondary" type="submit">Sign Out</button></form>
        </div>
      </div>
      ${adminTabs}
      ${opts.flash ? `<div class="okbox">${esc(opts.flash)}</div>` : ""}
      ${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
      ${opts.newToken ? `<div class="okbox"><strong>Copy your new personal MCP token now (shown once):</strong><br><code>${esc(opts.newToken)}</code></div>` : ""}
    </div>

    <div class="card">
      <h2>Connect Your AI Agent (Zero-CLI &amp; Coding Agents)</h2>
      <p><strong>ChatGPT web, Claude web, Claude Desktop:</strong> Add a custom MCP connector with URL <code>${esc(opts.mcpUrl)}</code>. OAuth 2.1 signs you in automatically via <code>${esc(opts.issuer)}</code>.</p>
      <p><strong>Codex, Claude Code, Cursor, Devin, OpenCode:</strong> Mint a personal API token below and run <code>node scripts/setup-team-client.mjs</code> or paste the header <code>Authorization: Bearer &lt;token&gt;</code>.</p>
      <form method="POST" action="/tokens/create" class="row" style="margin-top:8px">
        <input name="label" type="text" placeholder="Token label (e.g. macbook-codex)" style="max-width:260px" required>
        <button class="btn" type="submit">Create Personal Token</button>
      </form>
      <div style="margin-top:12px">${tokenRows || '<p>No personal API tokens yet.</p>'}</div>
    </div>

    <div class="grid">
      <div class="card">
        <div class="row" style="justify-content:space-between"><h2>WordPress (${esc(opts.wpUrl)})</h2>${badge("wordpress")}</div>
        <p>Application Password from WP Admin &rarr; Users &rarr; Profile. Used under your own name for writes.</p>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="wordpress">
          <label>Username</label>
          <input type="text" name="username" required>
          <label>Application Password</label>
          <input type="password" name="password" required>
          <button class="btn" style="margin-top:12px" type="submit">Save WordPress</button>
        </form>
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between"><h2>Zenith CMS (${esc(opts.cmsUrl)})</h2>${badge("zenith_cms")}</div>
        <p>Personal EmDash/Zenith Studio MCP token for CMS edits attributed to your account.</p>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="zenith_cms">
          <label>Bearer PAT</label>
          <input type="password" name="accessToken" required>
          <button class="btn" style="margin-top:12px" type="submit">Save Zenith CMS</button>
        </form>
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between"><h2>Amare Work (${esc(opts.awUrl)})</h2>${badge("amare_work_web")}</div>
        <p>Private to your account. 1-click SMS login renews both web session and 30-day OAuth.</p>
        <form method="POST" action="/connect/amare-work/sms-start">
          ${scopeInput}
          <label>Amare Work Email</label>
          <input type="email" name="email" value="${esc(opts.user.email)}" required>
          <label>Amare Work Password</label>
          <input type="password" name="password" placeholder="Leave blank if already saved">
          <button class="btn" style="margin-top:10px" type="submit">1. Send SMS Code</button>
        </form>
        <form method="POST" action="/connect/amare-work/sms-verify" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">
          ${scopeInput}
          <label>6-digit SMS Code</label>
          <input type="text" name="code" inputmode="numeric" maxlength="6" required>
          <button class="btn" style="margin-top:10px" type="submit">2. Verify SMS &amp; Renew</button>
        </form>
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between"><h2>Checkout Admin (${esc(opts.checkoutUrl)})</h2>${badge("checkout")}</div>
        <p>Shared sync reads pages/offers/split tests; connect your own login for checkout edits.</p>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="checkout">
          <label>Email</label>
          <input type="email" name="email" value="${esc(opts.user.email)}" required>
          <label>Password</label>
          <input type="password" name="password" required>
          <button class="btn" style="margin-top:12px" type="submit">Save Checkout</button>
        </form>
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between"><h2>Monday.com</h2>${badge("monday")}</div>
        <p>Shared sync covers public boards; connect your own session cookie for personal writes or private boards.</p>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="monday">
          <label>Cookie Header</label>
          <textarea name="cookieHeader" required></textarea>
          <button class="btn" style="margin-top:12px" type="submit">Save Monday</button>
        </form>
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between"><h2>Pumble</h2>${badge("pumble")}</div>
        <p>Shared sync covers public channels; connect your own token for personal DMs or posting as yourself.</p>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="pumble">
          <label>Workspace ID</label>
          <input type="text" name="workspaceId" value="${esc(opts.pumbleWorkspaceId)}" required>
          <label>Auth Token</label>
          <input type="password" name="authToken" required>
          <label>Self User ID (optional)</label>
          <input type="text" name="selfUserId">
          <button class="btn" style="margin-top:12px" type="submit">Save Pumble</button>
        </form>
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between"><h2>Klaviyo</h2>${badge("klaviyo_amare")}</div>
        <p>Private API key (pk_...) for campaigns, flows, lists, segments, and templates.</p>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="klaviyo_amare">
          <label>Private API Key</label>
          <input type="password" name="apiKey" placeholder="pk_..." required>
          <button class="btn" style="margin-top:12px" type="submit">Save Klaviyo</button>
        </form>
      </div>

      ${
        opts.composioEnabled
          ? `<div class="card">
              <div class="row" style="justify-content:space-between"><h2>Google Workspace (Gmail &amp; Drive)</h2><span class="badge shared">Per-user OAuth</span></div>
              <p>Connect your personal <code>${esc(opts.user.email)}</code> Gmail and Google Drive via Composio OAuth so your agents only read your mailbox and Drive.</p>
              <div class="row" style="margin-top:10px">
                <form method="POST" action="/connect/composio/start" style="margin:0"><input type="hidden" name="toolkit" value="gmail"><button class="btn" type="submit">Connect Gmail</button></form>
                <form method="POST" action="/connect/composio/start" style="margin:0"><input type="hidden" name="toolkit" value="googledrive"><button class="btn secondary" type="submit">Connect Google Drive</button></form>
              </div>
            </div>`
          : ""
      }

      <div class="card">
        <div class="row" style="justify-content:space-between"><h2>GitHub (Personal PAT)</h2>${badge("github_amare")}</div>
        <p>Private to your account for repository, issue, and PR tools.</p>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="github_amare">
          <label>GitHub Username</label>
          <input type="text" name="username" required>
          <label>Personal Access Token</label>
          <input type="password" name="token" required>
          <button class="btn" style="margin-top:12px" type="submit">Save GitHub</button>
        </form>
      </div>
    </div>
    ${adminUsersCard}`,
  );
}
