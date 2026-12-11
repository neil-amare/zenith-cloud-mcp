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
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg:#0a0b0e;
      --panel:#13151b;
      --panel-2:#181b23;
      --border:#252936;
      --fg:#f3f4f6;
      --muted:#9ca3af;
      --gold:#e5b84b;
      --gold-dim:rgba(229,184,75,.14);
      --ok:#22c55e;
      --warn:#f59e0b;
      --err:#ef4444;
      --info:#38bdf8;
    }
    * { box-sizing:border-box; }
    body {
      margin:0;
      font-family:'Geist',system-ui,-apple-system,sans-serif;
      background:radial-gradient(circle at top right, rgba(229,184,75,.06), transparent 42%), var(--bg);
      color:var(--fg);
      line-height:1.55;
    }
    .wrap { max-width:1040px; margin:0 auto; padding:28px 20px 64px; }
    .topbar {
      display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;
      padding-bottom:18px; margin-bottom:22px; border-bottom:1px solid var(--border);
    }
    .brand { display:flex; align-items:center; gap:10px; font-weight:700; font-size:17px; letter-spacing:-.01em; }
    .brand-dot { width:10px; height:10px; border-radius:999px; background:var(--gold); box-shadow:0 0 12px rgba(229,184,75,.7); }
    .card {
      background:var(--panel); border:1px solid var(--border); border-radius:14px;
      padding:22px 24px; margin-bottom:16px;
    }
    .card-tight { padding:18px 20px; }
    h1 { font-size:24px; margin:0 0 6px; letter-spacing:-.02em; }
    h2 { font-size:16px; margin:0 0 6px; color:var(--fg); font-weight:600; }
    p { color:var(--muted); margin:0 0 12px; font-size:14px; }
    a { color:var(--gold); text-decoration:none; }
    a:hover { text-decoration:underline; }
    label { display:block; font-size:12.5px; font-weight:500; color:#d1d5db; margin:10px 0 5px; }
    input[type=text], input[type=password], input[type=email], textarea, select {
      width:100%; background:#0b0c10; color:var(--fg); border:1px solid var(--border);
      border-radius:9px; padding:10px 12px; font-size:13.5px; font-family:inherit;
      transition:border-color .15s;
    }
    input:focus, textarea:focus { outline:none; border-color:var(--gold); }
    textarea { min-height:74px; font-family:'IBM Plex Mono',ui-monospace,monospace; font-size:12px; }
    .btn {
      display:inline-flex; align-items:center; gap:6px; background:var(--gold); color:#111;
      font-weight:600; border:none; border-radius:9px; padding:9px 15px; font-size:13.5px;
      cursor:pointer; text-decoration:none; transition:opacity .15s;
    }
    .btn:hover { opacity:.92; text-decoration:none; }
    .btn.secondary { background:#1d202a; color:var(--fg); border:1px solid var(--border); }
    .btn.danger { background:#351618; color:#fca5a5; border:1px solid #7f1d1d; }
    .btn.sm { padding:6px 11px; font-size:12.5px; }
    .row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
    .between { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; }
    .badge { display:inline-block; font-size:11.5px; padding:3px 9px; border-radius:999px; font-weight:600; }
    .badge.ok { background:rgba(34,197,94,.14); color:var(--ok); }
    .badge.shared { background:rgba(56,189,248,.14); color:var(--info); }
    .badge.miss { background:rgba(245,158,11,.14); color:var(--warn); }
    .step-pill {
      display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px;
      border-radius:999px; background:var(--gold-dim); color:var(--gold); font-size:12px; font-weight:700; flex-shrink:0;
    }
    .err { background:rgba(239,68,68,.12); border:1px solid rgba(239,68,68,.38); color:#fca5a5; padding:11px 14px; border-radius:10px; margin-bottom:14px; font-size:13.5px; }
    .okbox { background:rgba(34,197,94,.11); border:1px solid rgba(34,197,94,.36); color:#86efac; padding:11px 14px; border-radius:10px; margin-bottom:14px; font-size:13.5px; word-break:break-all; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(330px,1fr)); gap:14px; }
    code, pre { font-family:'IBM Plex Mono',ui-monospace,monospace; background:#0b0c10; padding:2px 6px; border-radius:5px; font-size:12px; color:#e5e7eb; }
    pre { padding:12px 14px; overflow:auto; border:1px solid var(--border); margin:8px 0; }
    details.howto {
      margin:10px 0 12px; background:var(--panel-2); border:1px solid var(--border);
      border-radius:10px; padding:10px 13px;
    }
    details.howto summary {
      cursor:pointer; font-size:12.5px; font-weight:600; color:var(--gold); list-style:none;
    }
    details.howto ol { margin:8px 0 2px; padding-left:18px; color:#d1d5db; font-size:12.5px; }
    details.howto li { margin-bottom:4px; }
    .scope-list { display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:6px; margin:12px 0; }
    .scope-item { display:flex; align-items:center; gap:6px; font-size:13px; background:#0b0c10; padding:6px 8px; border-radius:6px; border:1px solid var(--border); }
    .tabs { display:flex; gap:8px; margin-top:12px; flex-wrap:wrap; }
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
    `<div class="topbar">
      <div class="brand"><span class="brand-dot"></span>${esc(opts.brand)} Cloud MCP</div>
      <a class="btn secondary sm" href="/setup">Setup Guide</a>
    </div>
    <div class="card" style="max-width:440px;margin:40px auto">
      <h1>Sign in to ${esc(opts.brand)}</h1>
      <p>Use your <code>@${esc(opts.allowedDomains)}</code> email to connect your AI tools and manage your vault.</p>
      ${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
      ${opts.info ? `<div class="okbox">${esc(opts.info)}</div>` : ""}
      <form method="POST" action="/login">
        <input type="hidden" name="next" value="${esc(opts.next)}">
        <label for="email">Work email</label>
        <input id="email" name="email" type="email" autocomplete="email" required autofocus placeholder="you@amaregroup.ph">
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required>
        <div class="between" style="margin-top:18px">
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
    `<div class="topbar">
      <div class="brand"><span class="brand-dot"></span>${esc(opts.brand)} Cloud MCP</div>
      <a class="btn secondary sm" href="/setup">Setup Guide</a>
    </div>
    <div class="card" style="max-width:440px;margin:40px auto">
      <h1>Create your account</h1>
      <p>Open to <code>@${esc(opts.allowedDomains)}</code> emails. Shared Zenith reads work immediately after signup, and your personal logins stay encrypted and private to you.</p>
      ${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
      <form method="POST" action="/signup">
        <input type="hidden" name="next" value="${esc(opts.next)}">
        <label for="name">Your name</label>
        <input id="name" name="name" type="text" required placeholder="Kinah">
        <label for="email">Work email</label>
        <input id="email" name="email" type="email" autocomplete="email" required placeholder="you@amaregroup.ph">
        <label for="password">Password (at least 10 characters)</label>
        <input id="password" name="password" type="password" autocomplete="new-password" minlength="10" required>
        ${opts.requireInvite ? '<label for="inviteCode">Team invite code</label><input id="inviteCode" name="inviteCode" type="text" required>' : ""}
        <div class="between" style="margin-top:18px">
          <button class="btn" type="submit">Create Account</button>
          <a class="btn secondary" href="/login?next=${encodeURIComponent(opts.next)}">Sign In Instead</a>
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
        <h2>Capabilities</h2>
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
  googleOAuthReady: boolean;
}): Response {
  const connectedPersonal = opts.vault.filter((v) => v.connected && v.scope === "personal").map((v) => v.service);
  const connectedShared = opts.vault.filter((v) => v.connected && v.scope === "workspace").map((v) => v.service);
  const agentPrompt = [
    `Set up ${opts.brand} Cloud MCP for me using ${opts.mcpUrl} (Portal: ${opts.issuer}).`,
    `Before changing any files, ask me in ONE short interactive batch of multiple-choice questions:`,
    `1) Which AI tools I use (Claude Desktop/web, ChatGPT web, Codex, Claude Code, Cursor, Devin, OpenCode).`,
    `2) Whether I only need shared Zenith reads (already active) or also want to connect my personal logins for writes and private Gmail/Drive/Amare Work.`,
    `3) Whether to remove my old legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) and clean up old local profile folders.`,
    `Then connect everything in under 2 minutes, never print any tokens, and finish by running zenith_onboarding_guide and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8).`,
  ].join("\n");

  return pageShell(
    `Quick Setup | ${opts.brand} Cloud MCP`,
    `<div class="topbar">
      <div class="brand"><span class="brand-dot"></span>${esc(opts.brand)} Cloud MCP</div>
      <div class="row">
        ${
          opts.user
            ? `<a class="btn sm" href="/connections">My Connections (${esc(opts.user.email)})</a>`
            : `<a class="btn sm" href="/signup?next=/setup">Create Account</a><a class="btn secondary sm" href="/login?next=/setup">Sign In</a>`
        }
      </div>
    </div>

    <div class="card">
      <h1>Connect your AI to Zenith in 2 minutes</h1>
      <p>Everything runs in the cloud every 5 minutes (Philippine time). Nothing to clone, install, or build. Direct official logins and API keys only.</p>
      ${
        opts.user
          ? `<div class="okbox" style="margin-bottom:0">Signed in as <strong>${esc(opts.user.email)}</strong>. Shared company sources ready: <strong>${connectedShared.length}</strong> &middot; Your personal logins connected: <strong>${connectedPersonal.length}</strong>.</div>`
          : `<div class="row" style="margin-top:8px"><a class="btn" href="/signup?next=/setup">Step 1: Create your @amaregroup.ph Account</a><a class="btn secondary" href="/login?next=/setup">Already have an account? Sign In</a></div>`
      }
    </div>

    <div class="grid">
      <div class="card">
        <div class="row" style="margin-bottom:8px"><span class="step-pill">A</span><h2>ChatGPT Web, Claude Web, Claude Desktop</h2></div>
        <p>Zero terminal and zero tokens. Copy this single MCP URL, paste it into Connectors, and sign in with your Zenith account:</p>
        <pre id="mcpUrlBox">${esc(opts.mcpUrl)}</pre>
        <div class="row" style="margin-top:8px">
          <button class="btn" type="button" onclick="navigator.clipboard.writeText('${esc(opts.mcpUrl)}');this.textContent='Copied URL!'">Copy MCP URL</button>
        </div>
        <details class="howto" open>
          <summary>Step-by-step for Claude &amp; ChatGPT</summary>
          <ol>
            <li><strong>Claude:</strong> Open Settings &rarr; Connectors &rarr; Add custom connector &rarr; paste the URL above &rarr; click Connect.</li>
            <li><strong>ChatGPT:</strong> Open Settings &rarr; Connectors &rarr; Create &rarr; paste the URL above &rarr; pick OAuth &rarr; Approve.</li>
            <li>Start any chat and say: <code>Give me today's Zenith brief in Philippine time</code>.</li>
          </ol>
        </details>
      </div>

      <div class="card">
        <div class="row" style="margin-bottom:8px"><span class="step-pill">B</span><h2>Codex, Claude Code, Cursor, Devin, OpenCode</h2></div>
        <p>Copy this prompt into your AI coding agent. It will ask 3 quick choices, swap out old local MCPs, and verify everything live:</p>
        <textarea id="agentPromptBox" readonly style="min-height:142px">${esc(agentPrompt)}</textarea>
        <div class="row" style="margin-top:8px">
          <button class="btn" type="button" onclick="navigator.clipboard.writeText(document.getElementById('agentPromptBox').value);this.textContent='Copied Prompt!'">Copy Agent Prompt</button>
          <a class="btn secondary" href="/connections">Mint Personal Token</a>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="row" style="margin-bottom:8px"><span class="step-pill">2</span><h2>Connect your own logins (optional, 30 sec each)</h2></div>
      <p>Shared Zenith reads (CMS, WordPress, Checkout split tests, Klaviyo, public Monday, public Pumble) already work right away. Open <a href="/connections">My Connections</a> whenever you want your AI to also read your private inbox/DMs or make edits under your own name.</p>
      <div class="row" style="margin-top:10px">
        <a class="btn" href="/connections">Open My Connections</a>
        ${opts.googleOAuthReady ? '<span class="badge ok">Direct Google Sign-In Active</span>' : '<span class="badge shared">API Key &amp; Direct Auth Ready</span>'}
      </div>
    </div>

    <div class="card">
      <div class="row" style="margin-bottom:8px"><span class="step-pill">3</span><h2>First prompts to try</h2></div>
      <pre style="margin-bottom:0">1. "Run setup_my_zenith_workspace to interview me and finish my setup."
2. "Give me today's Zenith brief in Philippine time."
3. "Search everything for Core Body Lotion."
4. "Run zenith_sync_verify to confirm all sources are live and accurate."</pre>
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
  googleOAuthReady?: boolean;
  newToken?: string;
  flash?: string;
  error?: string;
}): Response {
  const byId = new Map(opts.vault.map((v) => [v.service, v]));
  const badge = (id: VaultSummary["service"]) => {
    const v = byId.get(id);
    if (!v || !v.connected) return '<span class="badge miss">Not connected</span>';
    if (v.scope === "workspace" && opts.editingScope === "personal") {
      return '<span class="badge shared">Shared read active</span>';
    }
    return `<span class="badge ok">Connected (${esc(v.kind)})</span>`;
  };
  const scopeInput = `<input type="hidden" name="vaultScope" value="${esc(opts.editingScope)}">`;
  const activeTokens = opts.tokens.filter((t) => !t.revoked_at);
  const tokenRows = activeTokens
    .map(
      (t) =>
        `<div class="between" style="padding:8px 0;border-bottom:1px solid var(--border)">
          <div><strong>${esc(t.label)}</strong> <code>${esc(t.token_prefix)}...</code> <span style="color:var(--muted);font-size:12px">created ${esc(t.created_at.slice(0, 10))}</span></div>
          <form method="POST" action="/tokens/revoke" style="margin:0"><input type="hidden" name="tokenId" value="${esc(t.id)}"><button class="btn danger sm" type="submit">Revoke</button></form>
        </div>`,
    )
    .join("");

  const adminTabs =
    opts.user.role === "admin"
      ? `<div class="tabs">
          <a class="btn sm ${opts.editingScope === "personal" ? "" : "secondary"}" href="/connections?scope=personal">My Personal Vault (${esc(opts.user.email)})</a>
          <a class="btn sm ${opts.editingScope === "workspace" ? "" : "secondary"}" href="/connections?scope=workspace">Workspace Shared Sync Vault (__workspace__)</a>
        </div>`
      : "";

  const adminUsersCard =
    opts.user.role === "admin" && opts.teamUsers
      ? `<div class="card">
          <h2>Team Members (Admin)</h2>
          <p>Disabling a teammate revokes all of their API tokens right away.</p>
          ${opts.teamUsers
            .map(
              (u) =>
                `<div class="between" style="padding:8px 0;border-bottom:1px solid var(--border)">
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
                            <button class="btn secondary sm" type="submit">${u.role === "admin" ? "Demote" : "Make Admin"}</button>
                          </form>
                          <form method="POST" action="/admin/users/update" style="margin:0">
                            <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                            <input type="hidden" name="status" value="${u.status === "active" ? "disabled" : "active"}">
                            <button class="btn ${u.status === "active" ? "danger" : "secondary"} sm" type="submit">${u.status === "active" ? "Disable" : "Re-enable"}</button>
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
    `<div class="topbar">
      <div class="brand"><span class="brand-dot"></span>${esc(opts.brand)} Cloud MCP</div>
      <div class="row">
        <a class="btn secondary sm" href="/setup">Quick Setup Wizard</a>
        <form method="POST" action="/logout" style="margin:0"><button class="btn secondary sm" type="submit">Sign Out</button></form>
      </div>
    </div>

    <div class="card">
      <h1>My Connections &amp; Vault</h1>
      <p>Signed in as <strong>${esc(opts.user.email)}</strong> (${esc(opts.user.role)}). Every credential below is encrypted with AES-256-GCM and isolated to your account.</p>
      ${adminTabs}
      ${opts.flash ? `<div class="okbox" style="margin-top:12px;margin-bottom:0">${esc(opts.flash)}</div>` : ""}
      ${opts.error ? `<div class="err" style="margin-top:12px;margin-bottom:0">${esc(opts.error)}</div>` : ""}
      ${opts.newToken ? `<div class="okbox" style="margin-top:12px;margin-bottom:0"><strong>Copy your personal MCP token now (shown once):</strong><br><code>${esc(opts.newToken)}</code></div>` : ""}
    </div>

    <div class="card">
      <div class="between">
        <div>
          <h2>Personal API Tokens (Codex, Claude Code, Cursor, Devin)</h2>
          <p style="margin-bottom:6px">MCP URL: <code>${esc(opts.mcpUrl)}</code> &middot; ChatGPT &amp; Claude web use automatic OAuth and do not need a token.</p>
        </div>
      </div>
      <form method="POST" action="/tokens/create" class="row" style="margin-top:8px">
        <input name="label" type="text" placeholder="Device label (e.g. macbook-codex)" style="max-width:280px" required>
        <button class="btn" type="submit">Create Personal Token</button>
      </form>
      <div style="margin-top:10px">${tokenRows || '<p style="margin-bottom:0">No personal tokens minted yet.</p>'}</div>
    </div>

    <div class="grid">
      <div class="card card-tight">
        <div class="between"><h2>Google Workspace (Gmail &amp; Drive)</h2>${badge("google_workspace")}</div>
        <p>Official direct Google OAuth 2.0 sign-in. Zero third-party tools, private to <code>${esc(opts.user.email)}</code>.</p>
        ${
          opts.googleOAuthReady
            ? `<form method="POST" action="/connect/google/start" style="margin-top:10px"><button class="btn" type="submit">Sign in with Google (@amaregroup.ph)</button></form>`
            : `<details class="howto" open>
                <summary>Admin 2-min setup for direct Google Sign-In</summary>
                <ol>
                  <li>Open <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud Credentials</a> &rarr; Create OAuth Client ID (Web app).</li>
                  <li>Add redirect URI: <code>${esc(opts.issuer)}/connect/google/callback</code>.</li>
                  <li>Run <code>wrangler secret put GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code>.</li>
                </ol>
              </details>`
        }
      </div>

      <div class="card card-tight">
        <div class="between"><h2>Amare Work</h2>${badge("amare_work_web")}</div>
        <p>Official SMS sign-in directly against <code>${esc(opts.awUrl)}</code>. Auto-renews OAuth for 30 days.</p>
        <form method="POST" action="/connect/amare-work/sms-start">
          ${scopeInput}
          <label>Amare Work Email</label>
          <input type="email" name="email" value="${esc(opts.user.email)}" required>
          <label>Amare Work Password</label>
          <input type="password" name="password" placeholder="Leave blank if already saved">
          <button class="btn sm" style="margin-top:10px" type="submit">1. Send SMS Code</button>
        </form>
        <form method="POST" action="/connect/amare-work/sms-verify" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">
          ${scopeInput}
          <label>6-digit SMS Code</label>
          <input type="text" name="code" inputmode="numeric" maxlength="6" placeholder="123456" required>
          <button class="btn sm" style="margin-top:10px" type="submit">2. Verify SMS &amp; Connect</button>
        </form>
      </div>

      <div class="card card-tight">
        <div class="between"><h2>WordPress</h2>${badge("wordpress")}</div>
        <p>Needed only if you want your AI to create or edit pages under your own WordPress user.</p>
        <details class="howto">
          <summary>How to get your Application Password (30 sec)</summary>
          <ol>
            <li>Open <a href="${esc(opts.wpUrl)}/wp-admin/profile.php#application-passwords-section" target="_blank" rel="noopener">WordPress Profile &rarr; Application Passwords</a>.</li>
            <li>Name it <code>Zenith Cloud MCP</code> and click <strong>Add New Application Password</strong>.</li>
            <li>Paste your WP username and the generated password below.</li>
          </ol>
        </details>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="wordpress">
          <label>WordPress Username</label>
          <input type="text" name="username" required>
          <label>Application Password</label>
          <input type="password" name="password" required>
          <button class="btn sm" style="margin-top:12px" type="submit">Save WordPress</button>
        </form>
      </div>

      <div class="card card-tight">
        <div class="between"><h2>Zenith CMS</h2>${badge("zenith_cms")}</div>
        <p>Personal EmDash/Studio token so CMS edits and drafts are attributed to you.</p>
        <details class="howto">
          <summary>How to get your Zenith CMS token (30 sec)</summary>
          <ol>
            <li>Open <a href="${esc(opts.cmsUrl)}/_emdash/admin/settings/tokens" target="_blank" rel="noopener">Zenith CMS &rarr; Settings &rarr; API Tokens</a>.</li>
            <li>Click <strong>Create Token</strong>, pick your role permissions, and copy the bearer token.</li>
            <li>Paste it below and click Save.</li>
          </ol>
        </details>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="zenith_cms">
          <label>Personal Access Token</label>
          <input type="password" name="accessToken" placeholder="emdash_..." required>
          <button class="btn sm" style="margin-top:12px" type="submit">Save Zenith CMS</button>
        </form>
      </div>

      <div class="card card-tight">
        <div class="between"><h2>Monday.com</h2>${badge("monday")}</div>
        <p>Use your official Personal API v2 token (recommended) so you never have to copy cookies.</p>
        <details class="howto">
          <summary>How to get your Monday API v2 Token (30 sec)</summary>
          <ol>
            <li>Open <a href="https://tryzenith.monday.com/apps/manage/tokens" target="_blank" rel="noopener">Monday Developers &rarr; My Access Tokens</a> (or Profile Picture &rarr; Developers &rarr; My Access Tokens).</li>
            <li>Click <strong>Show</strong> then <strong>Copy</strong> on your Personal API v2 Token.</li>
            <li>Paste it into the API Token box below.</li>
          </ol>
        </details>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="monday">
          <label>Personal API v2 Token (Recommended)</label>
          <input type="password" name="apiToken" placeholder="eyJhbGci...">
          <label>Or Session Cookie Header (optional fallback)</label>
          <textarea name="cookieHeader" placeholder="Only needed if your role cannot view API tokens"></textarea>
          <button class="btn sm" style="margin-top:12px" type="submit">Save Monday</button>
        </form>
      </div>

      <div class="card card-tight">
        <div class="between"><h2>Pumble</h2>${badge("pumble")}</div>
        <p>Shared sync reads public channels automatically. Add your API key for personal messages.</p>
        <details class="howto">
          <summary>How to get your Pumble API Key (30 sec)</summary>
          <ol>
            <li>Open <a href="https://app.pumble.com/" target="_blank" rel="noopener">Pumble Web</a> &rarr; type <code>/api-keys generate</code> in any chat (requires the Pumble API addon).</li>
            <li>Copy the generated API key and your Workspace ID from the browser URL (<code>/workspace/&lt;id&gt;</code>).</li>
            <li>Paste both below and click Save.</li>
          </ol>
        </details>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="pumble">
          <label>Workspace ID</label>
          <input type="text" name="workspaceId" value="${esc(opts.pumbleWorkspaceId)}" required>
          <label>Pumble API Key (Recommended)</label>
          <input type="password" name="apiKey" placeholder="pumble_api_...">
          <label>Or Auth Token (optional fallback)</label>
          <input type="password" name="authToken" placeholder="Optional if using API Key">
          <button class="btn sm" style="margin-top:12px" type="submit">Save Pumble</button>
        </form>
      </div>

      <div class="card card-tight">
        <div class="between"><h2>Checkout Admin</h2>${badge("checkout")}</div>
        <p>Shared sync reads all 282 pages, 144 offers, and split tests automatically.</p>
        <details class="howto">
          <summary>When do I need to connect Checkout?</summary>
          <ol>
            <li>Only if you edit offers, prices, or split tests on <a href="${esc(opts.checkoutUrl)}/admin/login" target="_blank" rel="noopener">Amare Checkout Admin</a>.</li>
            <li>Use your normal Checkout Admin email and password below.</li>
          </ol>
        </details>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="checkout">
          <label>Checkout Admin Email</label>
          <input type="email" name="email" value="${esc(opts.user.email)}" required>
          <label>Password</label>
          <input type="password" name="password" required>
          <button class="btn sm" style="margin-top:12px" type="submit">Save Checkout</button>
        </form>
      </div>

      <div class="card card-tight">
        <div class="between"><h2>Klaviyo</h2>${badge("klaviyo_amare")}</div>
        <p>Campaigns, flows, lists, segments, and templates.</p>
        <details class="howto">
          <summary>How to get a Klaviyo Private API Key (30 sec)</summary>
          <ol>
            <li>Open <a href="https://www.klaviyo.com/settings/account/api-keys" target="_blank" rel="noopener">Klaviyo &rarr; Settings &rarr; API Keys</a>.</li>
            <li>Click <strong>Create Private API Key</strong>, choose Read-Only or Full Access, and copy the <code>pk_...</code> key.</li>
            <li>Paste it below and click Save.</li>
          </ol>
        </details>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="klaviyo_amare">
          <label>Private API Key</label>
          <input type="password" name="apiKey" placeholder="pk_..." required>
          <button class="btn sm" style="margin-top:12px" type="submit">Save Klaviyo</button>
        </form>
      </div>

      <div class="card card-tight">
        <div class="between"><h2>GitHub (Personal PAT)</h2>${badge("github_amare")}</div>
        <p>Optional for engineers working on PRs, issues, and repositories.</p>
        <details class="howto">
          <summary>How to create a GitHub Token (30 sec)</summary>
          <ol>
            <li>Open <a href="https://github.com/settings/tokens?type=beta" target="_blank" rel="noopener">GitHub &rarr; Fine-Grained Tokens</a>.</li>
            <li>Click <strong>Generate new token</strong>, select your repos, and paste it below.</li>
          </ol>
        </details>
        <form method="POST" action="/connections/save">
          ${scopeInput}
          <input type="hidden" name="service" value="github_amare">
          <label>GitHub Username</label>
          <input type="text" name="username" required>
          <label>Personal Access Token</label>
          <input type="password" name="token" placeholder="github_pat_..." required>
          <button class="btn sm" style="margin-top:12px" type="submit">Save GitHub</button>
        </form>
      </div>
    </div>
    ${adminUsersCard}`,
  );
}

