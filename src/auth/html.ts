import type { VaultSummary } from "../shared/vault.js";
import type { UserRecord } from "../shared/users.js";
import { formatPhTime, formatRelativeAge } from "../shared/timePh.js";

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
  <link href="https://fonts.googleapis.com/css2?family=Geist:wght@400..600&family=Geist+Mono:wght@400..600&display=swap" rel="stylesheet" referrerpolicy="no-referrer">
  <style>
    :root {
      --bg: #000000;
      --surface: #0a0a0a;
      --surface-2: #111111;
      --fg: #ededed;
      --muted: #a1a1a1;
      --dim: #737373;
      --line: #2e2e2e;
      --line-subtle: #1f1f1f;
      --yellow: #f5c518;
      --yellow-hover: #ffd23f;
      --yellow-ink: #000000;
      --ok: #46a758;
      --err: #e5484d;
      --r-ctrl: 6px;
      --r-surf: 8px;
      --sans: 'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      --mono: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html { background: var(--bg); color: var(--fg); -webkit-font-smoothing: antialiased; }
    body {
      margin: 0;
      font-family: var(--sans);
      font-size: 16px;
      line-height: 1.5;
      color: var(--fg);
      background: var(--bg);
    }
    a { color: var(--fg); text-decoration: none; }
    a:hover { color: var(--yellow); }
    a.link { color: var(--yellow); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: rgba(245, 197, 24, 0.45); }
    a.link:hover { text-decoration-color: var(--yellow); }
    :focus-visible { outline: 2px solid var(--yellow); outline-offset: 2px; }

    .skip { position: absolute; left: -9999px; top: 8px; background: var(--yellow); color: var(--yellow-ink); padding: 8px 12px; border-radius: var(--r-ctrl); font-size: 13px; font-weight: 500; }
    .skip:focus { left: 16px; z-index: 100; }

    .shell { max-width: 1120px; margin: 0 auto; padding: 0 24px 96px; }

    .masthead {
      display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
      padding: 20px 0;
      border-bottom: 1px solid var(--line);
    }
    .mark { display: inline-flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 600; letter-spacing: -0.02em; color: var(--fg); }
    .mark-sq { width: 10px; height: 10px; background: var(--yellow); display: inline-block; }
    .nav { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; font-size: 14px; color: var(--muted); }
    .nav a { color: var(--muted); }
    .nav a:hover, .nav a[aria-current="page"] { color: var(--fg); }

    /* Vercel foundation type roles */
    .t-display { font-size: clamp(34px, 4.4vw, 48px); line-height: 1.1; letter-spacing: -0.055em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-title { font-size: clamp(28px, 3.2vw, 36px); line-height: 1.18; letter-spacing: -0.045em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-h2 { font-size: 24px; line-height: 32px; letter-spacing: -0.04em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-h3 { font-size: 18px; line-height: 26px; letter-spacing: -0.02em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-lede { font-size: 18px; line-height: 28px; color: var(--muted); margin: 0; max-width: 60ch; }
    .t-body { font-size: 15px; line-height: 24px; color: var(--muted); margin: 0; max-width: 64ch; }
    .t-compact { font-size: 14px; line-height: 20px; color: var(--muted); margin: 0; }
    .t-meta { font-size: 13px; line-height: 18px; color: var(--dim); margin: 0; }
    .mono { font-family: var(--mono); font-size: 12.5px; }
    .num { font-variant-numeric: tabular-nums; }

    /* Sections and 12-column grid */
    .section { padding: 48px 0; border-bottom: 1px solid var(--line); }
    .section:last-of-type { border-bottom: none; }
    .grid-12 { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 32px; align-items: start; }
    .col-4 { grid-column: span 4; min-width: 0; }
    .col-5 { grid-column: span 5; min-width: 0; }
    .col-6 { grid-column: span 6; min-width: 0; }
    .col-7 { grid-column: span 7; min-width: 0; }
    .col-8 { grid-column: span 8; min-width: 0; }
    .col-12 { grid-column: span 12; min-width: 0; }

    .stack-2 > * + * { margin-top: 8px; }
    .stack-3 > * + * { margin-top: 12px; }
    .stack-4 > * + * { margin-top: 16px; }
    .stack-6 > * + * { margin-top: 24px; }
    .row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .between { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; flex-wrap: wrap; }

    /* Stat strip (aligned baselines, zero card borders) */
    .stat-strip {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px 20px;
      border-top: 1px solid var(--line); padding-top: 20px;
    }
    .stat-strip-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .stat-label { font-size: 13px; line-height: 18px; color: var(--muted); margin: 0 0 6px; }
    .stat-val { font-size: 32px; line-height: 36px; letter-spacing: -0.04em; font-weight: 500; color: var(--fg); margin: 0 0 4px; font-variant-numeric: tabular-nums; }
    .stat-val.accent { color: var(--yellow); }
    .stat-detail { font-size: 13px; line-height: 18px; color: var(--dim); margin: 0; }

    /* Vercel-spec horizontal bar comparison (square marks, shared grid tracks) */
    .bar-chart { display: grid; grid-template-columns: 180px minmax(0, 1fr) 128px; row-gap: 16px; column-gap: 20px; align-items: center; }
    .bar-group-head { grid-column: 1 / -1; font-size: 13px; font-weight: 500; color: var(--fg); padding-top: 12px; border-top: 1px solid var(--line-subtle); }
    .bar-group-head:first-child { padding-top: 0; border-top: none; }
    .bar-label { font-size: 13.5px; color: var(--muted); white-space: nowrap; }
    .bar-label strong { color: var(--fg); font-weight: 500; }
    .bar-track { width: 100%; height: 14px; background: var(--surface-2); border-radius: 0; position: relative; }
    .bar-fill { height: 100%; border-radius: 0; }
    .bar-fill-legacy { background: #4a4a4a; }
    .bar-fill-cloud { background: var(--yellow); }
    .bar-val { font-size: 13.5px; text-align: right; font-variant-numeric: tabular-nums; color: var(--muted); white-space: nowrap; }
    .bar-val strong { color: var(--yellow); font-weight: 500; }

    /* Controls */
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      height: 38px; padding: 0 16px;
      font-family: var(--sans); font-size: 14px; font-weight: 500;
      border-radius: var(--r-ctrl); border: 1px solid transparent; cursor: pointer;
      text-decoration: none; white-space: nowrap;
      transition: background-color .12s, border-color .12s, color .12s;
    }
    .btn-primary { background: var(--yellow); color: var(--yellow-ink); border-color: var(--yellow); font-weight: 600; }
    .btn-primary:hover { background: var(--yellow-hover); border-color: var(--yellow-hover); color: var(--yellow-ink); }
    .btn-secondary { background: transparent; color: var(--fg); border-color: var(--line); }
    .btn-secondary:hover { border-color: var(--fg); color: var(--fg); }
    .btn-danger { background: transparent; color: var(--err); border-color: rgba(229, 72, 77, 0.45); }
    .btn-danger:hover { border-color: var(--err); color: var(--err); }
    .btn-sm { height: 32px; padding: 0 12px; font-size: 13px; }

    label { display: block; font-size: 13px; line-height: 18px; font-weight: 500; color: var(--fg); margin: 0 0 6px; }
    input[type=text], input[type=password], input[type=email], textarea {
      width: 100%; background: var(--surface); color: var(--fg);
      border: 1px solid var(--line); border-radius: var(--r-ctrl);
      padding: 9px 12px; font-size: 14px; font-family: var(--sans); line-height: 20px;
    }
    input:focus, textarea:focus { outline: none; border-color: var(--yellow); }
    textarea { font-family: var(--mono); font-size: 12.5px; line-height: 19px; min-height: 80px; resize: vertical; }
    .field { margin-bottom: 14px; }
    .field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }

    .surface { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-surf); padding: 20px 24px; }
    pre.code {
      margin: 0; padding: 12px 14px; background: var(--surface);
      border: 1px solid var(--line); border-radius: var(--r-ctrl);
      font-family: var(--mono); font-size: 12.5px; line-height: 19px; color: var(--fg);
      overflow-x: auto;
    }
    code { font-family: var(--mono); font-size: 12.5px; color: var(--fg); background: var(--surface-2); padding: 1px 5px; border-radius: 4px; border: 1px solid var(--line-subtle); }

    .notice {
      padding: 12px 16px; border-radius: var(--r-ctrl); border: 1px solid var(--line);
      background: var(--surface); font-size: 14px; line-height: 20px; margin-bottom: 16px;
      word-break: break-word;
    }
    .notice-ok { border-color: rgba(70, 167, 88, 0.5); color: #b4f0be; }
    .notice-err { border-color: rgba(229, 72, 77, 0.55); color: #ffb3b5; }
    .notice-warn { border-color: rgba(245, 197, 24, 0.5); color: #fce38a; }

    .status { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; line-height: 18px; font-weight: 500; }
    .dot { width: 7px; height: 7px; border-radius: 999px; display: inline-block; flex-shrink: 0; }
    .dot-ok { background: var(--ok); }
    .dot-shared { background: var(--yellow); }
    .dot-miss { background: var(--dim); }
    .status-ok { color: var(--fg); }
    .status-shared { color: var(--yellow); }
    .status-miss { color: var(--muted); }

    .tabs { display: flex; gap: 24px; border-bottom: 1px solid var(--line); margin-top: 20px; }
    .tab {
      padding: 10px 0; font-size: 14px; font-weight: 500; color: var(--muted);
      border-bottom: 2px solid transparent; margin-bottom: -1px;
    }
    .tab:hover { color: var(--fg); }
    .tab.active { color: var(--yellow); border-bottom-color: var(--yellow); }

    .table-wrap { width: 100%; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; line-height: 20px; }
    caption { text-align: left; font-size: 13px; color: var(--dim); margin-bottom: 10px; }
    thead th {
      text-align: left; font-weight: 500; font-size: 13px; color: var(--muted);
      padding: 10px 16px 10px 0; border-bottom: 1px solid var(--line); vertical-align: bottom;
    }
    tbody td {
      padding: 12px 16px 12px 0; border-bottom: 1px solid var(--line-subtle);
      color: var(--fg); vertical-align: baseline;
    }
    tbody tr:last-child td { border-bottom: none; }
    th.right, td.right { text-align: right; padding-right: 0; font-variant-numeric: tabular-nums; }
    td.gain { color: var(--yellow); font-weight: 500; }

    /* Editorial rows */
    .svc-group-title { font-size: 20px; line-height: 26px; letter-spacing: -0.02em; font-weight: 500; color: var(--fg); margin: 0 0 6px; }
    .svc-row {
      display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 32px; align-items: start;
      padding: 28px 0; border-bottom: 1px solid var(--line);
    }
    .svc-row:last-child { border-bottom: none; }
    .svc-info { grid-column: span 5; min-width: 0; }
    .svc-form { grid-column: span 7; min-width: 0; }

    details.howto { margin-top: 12px; border-top: 1px solid var(--line-subtle); padding-top: 10px; }
    details.howto summary {
      cursor: pointer; font-size: 13px; font-weight: 500; color: var(--yellow);
      list-style: none; display: inline-flex; align-items: center; gap: 6px;
    }
    details.howto summary::-webkit-details-marker { display: none; }
    details.howto summary::before { content: "+"; font-family: var(--mono); color: var(--yellow); }
    details.howto[open] summary::before { content: "-"; }
    details.howto ol { margin: 10px 0 0; padding-left: 18px; color: var(--muted); font-size: 13.5px; line-height: 21px; }
    details.howto li { margin-bottom: 4px; }

    .scope-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px; margin: 16px 0; }
    .scope-opt {
      display: flex; align-items: center; gap: 8px; padding: 8px 10px;
      border: 1px solid var(--line); border-radius: var(--r-ctrl); font-size: 13px; font-family: var(--mono);
    }
    .footer { padding-top: 28px; border-top: 1px solid var(--line); display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px; font-size: 13px; color: var(--dim); }

    @media (max-width: 820px) {
      .col-4, .col-5, .col-6, .col-7, .col-8, .svc-info, .svc-form { grid-column: span 12; }
      .stat-strip, .stat-strip-3, .field-row { grid-template-columns: 1fr; }
      .bar-chart { grid-template-columns: 1fr; row-gap: 8px; }
      .bar-val { text-align: left; }
      .section { padding: 32px 0; }
    }
  </style>
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <div class="shell">${body}</div>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
    },
  });
}

function masthead(brand: string, active: "setup" | "connections" | "login" | "signup", user?: UserRecord | null): string {
  return `<header class="masthead">
    <a class="mark" href="/setup"><span class="mark-sq" aria-hidden="true"></span><span>${esc(brand)} Cloud MCP</span></a>
    <nav class="nav" aria-label="Primary">
      <a href="/setup" ${active === "setup" ? 'aria-current="page"' : ""}>Overview &amp; Setup</a>
      <a href="/setup#benchmarks">Benchmarks</a>
      ${
        user
          ? `<a href="/connections" ${active === "connections" ? 'aria-current="page"' : ""}>Connections</a>
             <span class="mono" style="color:var(--dim)">${esc(user.email)}</span>
             <form method="POST" action="/logout" style="margin:0"><button class="btn btn-secondary btn-sm" type="submit">Sign out</button></form>`
          : `<a href="/login" ${active === "login" ? 'aria-current="page"' : ""}>Sign in</a>
             <a class="btn btn-primary btn-sm" href="/signup">Create account</a>`
      }
    </nav>
  </header>`;
}

export function renderLoginPage(opts: { brand: string; next: string; allowedDomains: string; error?: string; info?: string }): Response {
  return pageShell(
    `Sign in | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "login", null)}
    <main id="main" class="section">
      <div class="grid-12">
        <div class="col-6 stack-4">
          <h1 class="t-title">Sign in to ${esc(opts.brand)} Cloud MCP</h1>
          <p class="t-body">Use your <span class="mono">@${esc(opts.allowedDomains)}</span> account to authorize ChatGPT, Claude, Codex, Cursor, or Devin and manage your personal sessions.</p>
          <div class="stat-strip stat-strip-3" style="margin-top:24px">
            <div>
              <p class="stat-label">Auto-synced sources</p>
              <p class="stat-val accent">9</p>
              <p class="stat-detail">Every 5 min (9 AM to 2 AM PHT)</p>
            </div>
            <div>
              <p class="stat-label">Catch-up latency</p>
              <p class="stat-val">153 ms</p>
              <p class="stat-detail">Median live brief read</p>
            </div>
            <div>
              <p class="stat-label">Vault isolation</p>
              <p class="stat-val">Per user</p>
              <p class="stat-detail">AES-256-GCM encrypted</p>
            </div>
          </div>
        </div>
        <div class="col-6">
          <div class="surface">
            ${opts.error ? `<div class="notice notice-err">${esc(opts.error)}</div>` : ""}
            ${opts.info ? `<div class="notice notice-ok">${esc(opts.info)}</div>` : ""}
            <form method="POST" action="/login">
              <input type="hidden" name="next" value="${esc(opts.next)}">
              <div class="field">
                <label for="email">Work email</label>
                <input id="email" name="email" type="email" autocomplete="email" required autofocus placeholder="you@amaregroup.ph">
              </div>
              <div class="field">
                <label for="password">Password</label>
                <input id="password" name="password" type="password" autocomplete="current-password" required>
              </div>
              <div class="between" style="margin-top:20px">
                <button class="btn btn-primary" type="submit">Sign in</button>
                <a class="t-compact link" href="/signup?next=${encodeURIComponent(opts.next)}">Need an account? Create one</a>
              </div>
            </form>
          </div>
        </div>
      </div>
    </main>`,
  );
}

export function renderSignupPage(opts: { brand: string; next: string; allowedDomains: string; requireInvite: boolean; error?: string }): Response {
  return pageShell(
    `Create account | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "signup", null)}
    <main id="main" class="section">
      <div class="grid-12">
        <div class="col-6 stack-4">
          <h1 class="t-title">Create your ${esc(opts.brand)} account</h1>
          <p class="t-body">Open to <span class="mono">@${esc(opts.allowedDomains)}</span> emails. Shared company reads across Zenith CMS, WordPress, Checkout, Klaviyo, Monday, and Pumble work right after signup with zero admin permissions needed.</p>
          <p class="t-compact">Your personal credentials, private Gmail, Google Drive, and Amare Work DMs stay isolated to your account and are never readable by other teammates.</p>
        </div>
        <div class="col-6">
          <div class="surface">
            ${opts.error ? `<div class="notice notice-err">${esc(opts.error)}</div>` : ""}
            <form method="POST" action="/signup">
              <input type="hidden" name="next" value="${esc(opts.next)}">
              <div class="field">
                <label for="name">Full name</label>
                <input id="name" name="name" type="text" required autofocus placeholder="Your Name">
              </div>
              <div class="field">
                <label for="email">Work email</label>
                <input id="email" name="email" type="email" autocomplete="email" required placeholder="you@amaregroup.ph">
              </div>
              <div class="field">
                <label for="password">Password (minimum 10 characters)</label>
                <input id="password" name="password" type="password" autocomplete="new-password" minlength="10" required>
              </div>
              ${opts.requireInvite ? '<div class="field"><label for="inviteCode">Team invite code</label><input id="inviteCode" name="inviteCode" type="text" required></div>' : ""}
              <div class="between" style="margin-top:20px">
                <button class="btn btn-primary" type="submit">Create account</button>
                <a class="t-compact link" href="/login?next=${encodeURIComponent(opts.next)}">Already registered? Sign in</a>
              </div>
            </form>
          </div>
        </div>
      </div>
    </main>`,
  );
}

export function renderResetPasswordPage(opts: { brand: string; token: string; email: string; error?: string }): Response {
  return pageShell(
    `Reset password | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "login", null)}
    <main id="main" class="section">
      <div class="grid-12">
        <div class="col-6 stack-3">
          <h1 class="t-title">Set a new password</h1>
          <p class="t-body">Resetting password for <span class="mono">${esc(opts.email)}</span>. This one-time link expires automatically after use.</p>
        </div>
        <div class="col-6">
          <div class="surface">
            ${opts.error ? `<div class="notice notice-err">${esc(opts.error)}</div>` : ""}
            <form method="POST" action="/reset-password">
              <input type="hidden" name="token" value="${esc(opts.token)}">
              <div class="field">
                <label for="password">New password (minimum 10 characters)</label>
                <input id="password" name="password" type="password" autocomplete="new-password" minlength="10" required autofocus>
              </div>
              <button class="btn btn-primary" type="submit">Update password</button>
            </form>
          </div>
        </div>
      </div>
    </main>`,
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
        `<label class="scope-opt"><input type="checkbox" name="scope" value="${esc(s)}" ${chosen.has(s) ? "checked" : ""}><span>${esc(s)}</span></label>`,
    )
    .join("");
  const resp = pageShell(
    `Authorize client | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "connections", null)}
    <main id="main" class="section">
      <div style="max-width:680px">
        <h1 class="t-title">Authorize AI client</h1>
        <p class="t-body" style="margin-top:12px">Signed in as <strong>${esc(opts.userEmail)}</strong>. <strong>${esc(opts.clientName)}</strong> requests access to <span class="mono">${esc(opts.mcpUrl)}</span> with callback host <span class="mono">${esc(opts.redirectHost)}</span>.</p>
        <form method="POST" action="/authorize/decision" style="margin-top:24px">
          <input type="hidden" name="handle" value="${esc(opts.handle)}">
          <p class="t-compact" style="color:var(--fg);font-weight:500">Granted scopes</p>
          <div class="scope-grid">${checkboxes}</div>
          <div class="row" style="margin-top:20px">
            <button class="btn btn-primary" type="submit" name="decision" value="approve">Approve connection</button>
            <button class="btn btn-danger" type="submit" name="decision" value="deny">Deny</button>
          </div>
        </form>
      </div>
    </main>`,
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
  const connectedPersonal = opts.vault.filter((v) => v.connected && v.scope === "personal").length;
  const connectedShared = opts.vault.filter((v) => v.connected && v.scope === "workspace").length;
  const agentPrompt = [
    `Set up ${opts.brand} Cloud MCP for me using ${opts.mcpUrl} (Portal: ${opts.issuer}).`,
    `Important: Do NOT assume I have Bitwarden, 1Password CLI, or owner permissions on Monday or Pumble. Never ask me to paste passwords in chat. Guide me step by step using the hosted buttons at ${opts.issuer}/connections.`,
    `First, if you have local access, scan my AI configs (Codex, Claude Code, Claude Desktop, Cursor, Devin, OpenCode) to check if I have any old legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) or if this is a fresh setup. Do not edit files yet.`,
    `Before changing any files, ask me in ONE short interactive batch of multiple-choice questions:`,
    `1) Which AI tools I use (Claude Desktop/web, ChatGPT web, Codex, Claude Code, Cursor, Devin, OpenCode).`,
    `2) Whether I only need shared Zenith reads (already active) or also want to connect my personal logins (hosted login / 1-click session sync, no owner permissions needed).`,
    `3) Whether to remove my old legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) and clean up old local profile folders.`,
    `Then automate every local config edit for me (back up files first, never print my token), walk me step by step through only the hosted portal buttons I picked, and finish by running zenith_onboarding_guide and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8).`,
  ].join("\n");

  return pageShell(
    `Setup | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "setup", opts.user)}
    <main id="main">
      <section class="section">
        <div class="grid-12">
          <div class="col-7 stack-4">
            <h1 class="t-display">One always-on cloud MCP replaces five local browser tools.</h1>
            <p class="t-lede">All nine Zenith systems sync automatically in the background every five minutes during Manila work hours. Your AI catches up in 153 ms instead of waiting 90 seconds on stale local Chrome scrapes.</p>
            <div class="row" style="margin-top:8px">
              ${
                opts.user
                  ? `<a class="btn btn-primary" href="/connections">Open my connections</a><a class="btn btn-secondary" href="#connect-tracks">Connect your AI tool</a>`
                  : `<a class="btn btn-primary" href="/signup?next=/setup">Create @amaregroup.ph account</a><a class="btn btn-secondary" href="/login?next=/setup">Sign in</a>`
              }
            </div>
          </div>
          <div class="col-5">
            <div class="stat-strip" style="border-top:none;padding-top:4px">
              <div>
                <p class="stat-label">Catch-up latency</p>
                <p class="stat-val accent">153 ms</p>
                <p class="stat-detail">~600x faster than local sync</p>
              </div>
              <div>
                <p class="stat-label">Tokens per brief</p>
                <p class="stat-val">2,218</p>
                <p class="stat-detail">~18x fewer tokens, 0 for cron</p>
              </div>
              <div>
                <p class="stat-label">Verified coverage</p>
                <p class="stat-val">9 / 9</p>
                <p class="stat-detail">Full pagination, 0 silent drops</p>
              </div>
              <div>
                <p class="stat-label">Your vault status</p>
                <p class="stat-val">${opts.user ? `${connectedShared} + ${connectedPersonal}` : `${connectedShared} shared`}</p>
                <p class="stat-detail">${opts.user ? esc(opts.user.email) : "Shared reads ready on signup"}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="benchmarks" class="section">
        <div class="stack-3" style="margin-bottom:28px">
          <h2 class="t-h2">Measured performance: separate local MCPs vs Zenith Cloud MCP</h2>
          <p class="t-body">Local stdio tools run separate browser profiles on each laptop, stall on locks, truncate at page one, and return stale state until someone triggers a manual sync. Zenith Cloud MCP syncs once in Cloudflare every five minutes and verifies all nine sources against live APIs.</p>
        </div>

        <div class="grid-12" style="margin-bottom:36px">
          <div class="col-12">
            <div class="bar-chart" role="region" aria-label="Measured latency and token comparison">
              <div class="bar-group-head">Agent catch-up time (lower is better)</div>
              <div class="bar-label">Legacy local MCPs</div>
              <div class="bar-track"><div class="bar-fill bar-fill-legacy" style="width:100%"></div></div>
              <div class="bar-val">90,000+ ms</div>
              <div class="bar-label"><strong>Zenith Cloud MCP</strong></div>
              <div class="bar-track"><div class="bar-fill bar-fill-cloud" style="width:0.6%"></div></div>
              <div class="bar-val"><strong>153 ms</strong> (~600x)</div>

              <div class="bar-group-head">AI tokens burned per catch-up (lower is better)</div>
              <div class="bar-label">Legacy local MCPs</div>
              <div class="bar-track"><div class="bar-fill bar-fill-legacy" style="width:100%"></div></div>
              <div class="bar-val">40,000+ tok</div>
              <div class="bar-label"><strong>Zenith Cloud MCP</strong></div>
              <div class="bar-track"><div class="bar-fill bar-fill-cloud" style="width:5.5%"></div></div>
              <div class="bar-val"><strong>2,218 tok</strong> (~18x)</div>

              <div class="bar-group-head">Checkout pages indexed (higher is complete)</div>
              <div class="bar-label">Legacy page-1 scrape</div>
              <div class="bar-track"><div class="bar-fill bar-fill-legacy" style="width:7.1%"></div></div>
              <div class="bar-val">20 / 282</div>
              <div class="bar-label"><strong>Zenith Cloud MCP</strong></div>
              <div class="bar-track"><div class="bar-fill bar-fill-cloud" style="width:100%"></div></div>
              <div class="bar-val"><strong>282 / 282</strong> (14.1x)</div>

              <div class="bar-group-head">Zenith CMS landing pages indexed (higher is complete)</div>
              <div class="bar-label">Legacy single-page list</div>
              <div class="bar-track"><div class="bar-fill bar-fill-legacy" style="width:31.2%"></div></div>
              <div class="bar-val">30 / 96</div>
              <div class="bar-label"><strong>Zenith Cloud MCP</strong></div>
              <div class="bar-track"><div class="bar-fill bar-fill-cloud" style="width:100%"></div></div>
              <div class="bar-val"><strong>96 / 96</strong> (3.2x)</div>
            </div>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <caption>Direct production comparison measured across 5 runs on Cloudflare Workers (main) vs legacy local stdio readers.</caption>
            <thead>
              <tr>
                <th>Dimension</th>
                <th>Separate local MCPs</th>
                <th>Zenith Cloud MCP</th>
                <th class="right">Measured gain</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Catch-up latency</td>
                <td>~90+ s manual Chrome scroll</td>
                <td>153 ms median (range 136 to 540 ms)</td>
                <td class="right gain">~600x faster</td>
              </tr>
              <tr>
                <td>AI tokens per catch-up</td>
                <td>~40,000+ tokens across 5 tools</td>
                <td>2,218 tokens in one compact brief</td>
                <td class="right gain">~18x fewer</td>
              </tr>
              <tr>
                <td>Background sync cost</td>
                <td>Manual run required, stale between runs</td>
                <td>Auto-sync every 5 min (9 AM to 2 AM PHT), 0 AI tokens</td>
                <td class="right gain">Always fresh</td>
              </tr>
              <tr>
                <td>Checkout pages and offers</td>
                <td>20 pages, 20 offers (page 1 only)</td>
                <td>282 pages, 144 offers, 3 live split tests</td>
                <td class="right gain">14.1x / 7.2x</td>
              </tr>
              <tr>
                <td>Zenith CMS landing pages</td>
                <td>30 pages, ended sales marked active</td>
                <td>96 pages, exact live window counts</td>
                <td class="right gain">3.2x + exact</td>
              </tr>
              <tr>
                <td>Klaviyo campaigns and segments</td>
                <td>100 campaigns, 10 segments (page 1)</td>
                <td>226 email campaigns, 20 flows, 45 segments</td>
                <td class="right gain">2.3x / 4.5x</td>
              </tr>
              <tr>
                <td>Monday items and comments</td>
                <td>Blank owner/date cols, stripped comments</td>
                <td>729 visible items, all columns, clean comments</td>
                <td class="right gain">0 corrupted</td>
              </tr>
              <tr>
                <td>Cross-source search (FTS5)</td>
                <td>Not available (search each tool separately)</td>
                <td>169 ms across all 9 sources in one call</td>
                <td class="right gain">All-in-one</td>
              </tr>
              <tr>
                <td>Timestamps and accuracy audit</td>
                <td>Mixed UTC / local, silent failures</td>
                <td>Philippine time (GMT+8) default + live 9/9 verify tool</td>
                <td class="right gain">9 / 9 verified</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="connect-tracks" class="section">
        <div class="stack-2" style="margin-bottom:28px">
          <h2 class="t-h2">Connect your AI in two steps</h2>
          <p class="t-body">Works with every AI client. No repository cloning, no Node install, and no owner permissions required on Monday or Pumble.</p>
        </div>
        <div class="grid-12">
          <div class="col-6 stack-4">
            <h3 class="t-h3">Track A: ChatGPT web, Claude web, Claude Desktop</h3>
            <p class="t-body">Copy one URL, paste it into Connectors, and sign in with your Zenith account via OAuth 2.1. Zero tokens to handle.</p>
            <pre class="code" id="mcpUrlBox">${esc(opts.mcpUrl)}</pre>
            <div class="row">
              <button class="btn btn-primary btn-sm" type="button" onclick="navigator.clipboard.writeText('${esc(opts.mcpUrl)}');this.textContent='Copied URL'">Copy MCP URL</button>
            </div>
            <details class="howto" open>
              <summary>Exact click path for Claude and ChatGPT</summary>
              <ol>
                <li><strong>Claude:</strong> Settings &rarr; Connectors &rarr; Add custom connector &rarr; paste URL &rarr; Connect.</li>
                <li><strong>ChatGPT:</strong> Settings &rarr; Connectors &rarr; Create &rarr; paste URL &rarr; OAuth &rarr; Approve.</li>
                <li>Ask: <code>Run setup_my_zenith_workspace</code> or <code>Give me today's Zenith brief in Philippine time.</code></li>
              </ol>
            </details>
          </div>

          <div class="col-6 stack-4">
            <h3 class="t-h3">Track B: Codex, Claude Code, Cursor, Devin, OpenCode</h3>
            <p class="t-body">Paste this prompt into your coding agent. It interviews you in one batch, replaces legacy local MCP servers, and verifies live health.</p>
            <textarea id="agentPromptBox" readonly style="min-height:138px">${esc(agentPrompt)}</textarea>
            <div class="row">
              <button class="btn btn-primary btn-sm" type="button" onclick="navigator.clipboard.writeText(document.getElementById('agentPromptBox').value);this.textContent='Copied prompt'">Copy agent prompt</button>
              <a class="btn btn-secondary btn-sm" href="/connections">Mint personal token</a>
            </div>
            <details class="howto">
              <summary>Or run the hosted 1-line CLI installer (zero repo clone)</summary>
              <ol>
                <li>Read-only scan for installed AI apps and old local MCPs:<br><code>curl -fsSL ${esc(opts.issuer)}/install.mjs | node -- --detect-only</code></li>
                <li>Install across Codex, Claude Code, Claude Desktop, Cursor, Devin, OpenCode, and T3 Code:<br><code>ZENITH_MCP_TOKEN=zmcp_... curl -fsSL ${esc(opts.issuer)}/install.mjs -o /tmp/zenith-install.mjs &amp;&amp; node /tmp/zenith-install.mjs</code></li>
              </ol>
            </details>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="between" style="margin-bottom:20px">
          <div class="stack-2">
            <h2 class="t-h2">Employee-friendly auth (no owner permissions needed)</h2>
            <p class="t-body">Shared company reads work automatically for every teammate. Connect your own account on <a class="link" href="/connections">Connections</a> only when you want private DMs/email or edits under your name.</p>
          </div>
          <a class="btn btn-primary btn-sm" href="/connections">Open connections</a>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>System</th>
                <th>Shared company reads (automatic)</th>
                <th>Personal connection method (employee-ready)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Zenith CMS</td>
                <td>96 landing pages, live campaign windows, drafts</td>
                <td>One-click hosted OAuth sign-in (works for any editor)</td>
              </tr>
              <tr>
                <td>Amare Work</td>
                <td>Private per teammate</td>
                <td>Hosted 1-click SMS sign-in + automatic 30-day OAuth renewal</td>
              </tr>
              <tr>
                <td>Monday.com</td>
                <td>Public boards, items, columns, and comments</td>
                <td>Hosted email/password login or 1-click Google-SSO browser sync</td>
              </tr>
              <tr>
                <td>Pumble</td>
                <td>Public channels and thread history</td>
                <td>1-click browser session sync bookmarklet (no owner API addon needed)</td>
              </tr>
              <tr>
                <td>Gmail and Google Drive</td>
                <td>Private per teammate</td>
                <td>Direct official Google OAuth 2.0 sign-in</td>
              </tr>
              <tr>
                <td>WordPress and Checkout</td>
                <td>103 WP pages, 282 Checkout pages, 144 offers, 3 splits</td>
                <td>Personal WP Application Password / Checkout Admin login</td>
              </tr>
              <tr>
                <td>Klaviyo</td>
                <td>226 email campaigns, 20 flows, 13 lists, 45 segments</td>
                <td>Private API key (shared read active automatically)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <footer class="footer">
        <span>${esc(opts.brand)} Cloud MCP &middot; Asia/Manila (GMT+8) default &middot; Hosted on Cloudflare Workers</span>
        <span class="mono">${esc(opts.mcpUrl)}</span>
      </footer>
    </main>`,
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
  syncStates?: Array<{ source: string; status: string; lastSyncAt: string | null; newestAt: string | null }>;
  googleOAuthReady?: boolean;
  importCode?: string;
  newToken?: string;
  flash?: string;
  error?: string;
}): Response {
  const byId = new Map(opts.vault.map((v) => [v.service, v]));
  const syncBySrc = new Map((opts.syncStates || []).map((s) => [s.source, s]));
  const syncMeta = (src: string) => {
    const s = syncBySrc.get(src);
    if (!s?.lastSyncAt) return "";
    const ph = formatPhTime(s.lastSyncAt);
    const rel = formatRelativeAge(s.lastSyncAt);
    return `<p class="t-meta">Last synced: ${esc(rel || "-")} (${esc(ph || "-")}) &middot; status: ${esc(s.status)}</p>`;
  };
  const testBtn = (svc: VaultSummary["service"]) =>
    `<form method="POST" action="/connections/test" style="margin:0"><input type="hidden" name="vaultScope" value="${esc(opts.editingScope)}"><input type="hidden" name="service" value="${esc(svc)}"><button class="btn btn-secondary btn-sm" type="submit">Test live</button></form>`;
  const statusEl = (id: VaultSummary["service"]) => {
    const v = byId.get(id);
    if (!v || !v.connected) {
      return '<span class="status status-miss"><span class="dot dot-miss"></span>Not connected</span>';
    }
    if (v.scope === "workspace" && opts.editingScope === "personal") {
      return '<span class="status status-shared"><span class="dot dot-shared"></span>Shared read active</span>';
    }
    return `<span class="status status-ok"><span class="dot dot-ok"></span>Connected (${esc(v.kind)})</span>`;
  };

  const scopeInput = `<input type="hidden" name="vaultScope" value="${esc(opts.editingScope)}">`;
  const importCode = opts.importCode || "";
  const pumbleSyncSnippet = importCode
    ? `javascript:(()=>{const u=location.pathname.match(/\/workspace\/([0-9a-f]+)/i);const ws=u?u[1]:"";let tok="",ref="",uid="";for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i)||"";const v=(localStorage.getItem(k)||"").replace(/^"|"$/g,"");if(/^(token|authtoken|auth_token|jwt)$/i.test(k)&&v.length>20)tok=v;if(/refresh/i.test(k)&&v.length>10)ref=v;if(/workspaceUserId|selfUserId/i.test(k)&&v.length>10)uid=v;}fetch("${opts.issuer}/api/me/session-import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:"${importCode}",service:"pumble",workspaceId:ws,authToken:tok,refreshToken:ref,selfUserId:uid,cookieHeader:document.cookie})}).then(r=>r.json()).then(d=>alert(d.ok?"Pumble synced to Zenith Cloud MCP!":"Sync error: "+(d.error||"unknown"))).catch(e=>alert("Sync failed: "+e));})();`
    : "";
  const mondaySyncSnippet = importCode
    ? `javascript:(()=>{fetch("${opts.issuer}/api/me/session-import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:"${importCode}",service:"monday",cookieHeader:document.cookie})}).then(r=>r.json()).then(d=>alert(d.ok?"Monday session synced to Zenith Cloud MCP!":"Sync error: "+(d.error||"unknown"))).catch(e=>alert("Sync failed: "+e));})();`
    : "";

  const activeTokens = opts.tokens.filter((t) => !t.revoked_at);
  const tokenRows = activeTokens
    .map(
      (t) => `<tr>
        <td>${esc(t.label)}</td>
        <td class="mono">${esc(t.token_prefix)}...</td>
        <td class="mono">${esc(t.created_at.slice(0, 10))}</td>
        <td class="right"><form method="POST" action="/tokens/revoke" style="margin:0"><input type="hidden" name="tokenId" value="${esc(t.id)}"><button class="btn btn-danger btn-sm" type="submit">Revoke</button></form></td>
      </tr>`,
    )
    .join("");

  const adminTabs =
    opts.user.role === "admin"
      ? `<div class="tabs" role="tablist">
          <a class="tab ${opts.editingScope === "personal" ? "active" : ""}" href="/connections?scope=personal">Personal vault (${esc(opts.user.email)})</a>
          <a class="tab ${opts.editingScope === "workspace" ? "active" : ""}" href="/connections?scope=workspace">Workspace shared sync vault</a>
        </div>`
      : "";

  const adminUsersSection =
    opts.user.role === "admin" && opts.teamUsers
      ? `<section class="section">
          <div class="stack-2" style="margin-bottom:20px">
            <h2 class="t-h2">Team members</h2>
            <p class="t-body">Disabling a teammate immediately revokes all of their personal API tokens.</p>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th class="right">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${opts.teamUsers
                  .map(
                    (u) => `<tr>
                      <td class="mono">${esc(u.email)}</td>
                      <td>${esc(u.name)}</td>
                      <td>${esc(u.role)}</td>
                      <td>${u.status === "active" ? '<span class="status status-ok"><span class="dot dot-ok"></span>active</span>' : '<span class="status status-miss"><span class="dot dot-miss"></span>disabled</span>'}</td>
                      <td class="right">
                        ${
                          u.id !== opts.user.id
                            ? `<div class="row" style="justify-content:flex-end">
                                <form method="POST" action="/admin/users/update" style="margin:0">
                                  <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                  <input type="hidden" name="role" value="${u.role === "admin" ? "member" : "admin"}">
                                  <button class="btn btn-secondary btn-sm" type="submit">${u.role === "admin" ? "Demote" : "Make admin"}</button>
                                </form>
                                <form method="POST" action="/admin/users/reset-link" style="margin:0">
                                  <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                  <button class="btn btn-secondary btn-sm" type="submit">Reset link</button>
                                </form>
                                <form method="POST" action="/admin/users/update" style="margin:0">
                                  <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                  <input type="hidden" name="status" value="${u.status === "active" ? "disabled" : "active"}">
                                  <button class="btn ${u.status === "active" ? "btn-danger" : "btn-secondary"} btn-sm" type="submit">${u.status === "active" ? "Disable" : "Re-enable"}</button>
                                </form>
                              </div>`
                            : '<span class="t-meta">Current session</span>'
                        }
                      </td>
                    </tr>`,
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>`
      : "";

  return pageShell(
    `Connections | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "connections", opts.user)}
    <main id="main">
      <section class="section" style="padding-bottom:28px">
        <div class="stack-2">
          <h1 class="t-title">Connections and vault</h1>
          <p class="t-body">Every login and session cookie below is encrypted with AES-256-GCM and isolated to <span class="mono">${esc(opts.editingScope === "workspace" ? "__workspace__" : opts.user.email)}</span>. MCP URL: <span class="mono">${esc(opts.mcpUrl)}</span>.</p>
        </div>
        ${adminTabs}
        ${opts.flash ? `<div class="notice notice-ok" style="margin-top:20px;margin-bottom:0">${esc(opts.flash)}</div>` : ""}
        ${opts.error ? `<div class="notice notice-err" style="margin-top:20px;margin-bottom:0">${esc(opts.error)}</div>` : ""}
        ${opts.newToken ? `<div class="notice notice-warn" style="margin-top:20px;margin-bottom:0"><strong>Copy your personal MCP token now (shown once):</strong><br><span class="mono">${esc(opts.newToken)}</span></div>` : ""}
      </section>

      <section class="section">
        <div class="grid-12">
          <div class="col-5 stack-2">
            <h2 class="t-h2">Personal API tokens</h2>
            <p class="t-body">Used by Codex, Claude Code, Cursor, Devin, and OpenCode. ChatGPT web and Claude web sign in automatically via OAuth 2.1 and do not need a token.</p>
          </div>
          <div class="col-7 stack-4">
            <form method="POST" action="/tokens/create" class="row">
              <input name="label" type="text" placeholder="Device label (e.g. macbook-codex)" style="max-width:300px" required>
              <button class="btn btn-primary" type="submit">Create token</button>
            </form>
            ${
              activeTokens.length > 0
                ? `<div class="table-wrap"><table><thead><tr><th>Label</th><th>Prefix</th><th>Created</th><th class="right">Action</th></tr></thead><tbody>${tokenRows}</tbody></table></div>`
                : '<p class="t-meta">No active tokens minted yet.</p>'
            }
          </div>
        </div>
      </section>

      <section class="section" style="padding-bottom:16px">
        <div class="stack-2" style="margin-bottom:8px">
          <h2 class="t-h2">Hosted sign-ins and browser session sync</h2>
          <p class="t-body">Built for ordinary employee accounts. Zero owner permissions, zero workspace admin keys, and zero DevTools required.</p>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Zenith CMS</h3>${statusEl("zenith_cms")}</div>
            <p class="t-compact">One-click official OAuth sign-in using your normal Zenith Studio editor account.</p>
            ${syncMeta("cms")}
          </div>
          <div class="svc-form stack-3">
            <div class="row">
              <a class="btn btn-primary btn-sm" href="/connect/zenith-cms/start?scope=${esc(opts.editingScope)}">Sign in with Zenith CMS</a>
              ${testBtn("zenith_cms")}
            </div>
            <details class="howto">
              <summary>Or save a personal access token manually</summary>
              <form method="POST" action="/connections/save" style="margin-top:10px">
                ${scopeInput}
                <input type="hidden" name="service" value="zenith_cms">
                <div class="field"><label>Personal Access Token</label><input type="password" name="accessToken" placeholder="emdash_..." required></div>
                <button class="btn btn-secondary btn-sm" type="submit">Save token</button>
              </form>
            </details>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Amare Work</h3>${statusEl("amare_work_web")}</div>
            <p class="t-compact">Hosted SMS sign-in against <span class="mono">${esc(opts.awUrl)}</span>. Automatically captures your web cookie and renews 30-day OAuth.</p>
            ${syncMeta("amare")}
          </div>
          <div class="svc-form stack-4">
            <form method="POST" action="/connect/amare-work/sms-start">
              ${scopeInput}
              <div class="field-row">
                <div class="field"><label>Email</label><input type="email" name="email" value="${esc(opts.user.email)}" required></div>
                <div class="field"><label>Password</label><input type="password" name="password" placeholder="Leave blank if already saved"></div>
              </div>
              <div class="row">
                <button class="btn btn-primary btn-sm" type="submit">1. Send SMS code</button>
                <a class="btn btn-secondary btn-sm" href="/connect/amare-work/start?scope=${esc(opts.editingScope)}">OAuth login only</a>
              </div>
            </form>
            <div class="row" style="padding-top:12px;border-top:1px solid var(--line-subtle)">
              <form method="POST" action="/connect/amare-work/sms-verify" class="row" style="margin:0">
              ${scopeInput}
              <input type="text" name="code" inputmode="numeric" maxlength="6" placeholder="6-digit SMS code" style="max-width:190px" required>
              <button class="btn btn-secondary btn-sm" type="submit">2. Verify code and connect</button>
              </form>
              ${testBtn("amare_work_web")}
            </div>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Monday.com</h3>${statusEl("monday")}</div>
            <p class="t-compact">Hosted browser login using your normal employee email and password. Captures and auto-refreshes your session cookie with zero owner or developer permissions needed.</p>
            ${syncMeta("monday")}
            ${
              mondaySyncSnippet
                ? `<details class="howto">
                    <summary>Use Google Sign-In on Monday? Sync session in 1 click</summary>
                    <ol>
                      <li>Press <code>Ctrl+Shift+B</code> (Windows) or <code>Cmd+Shift+B</code> (Mac) to show your browser bookmarks bar.</li>
                      <li>Drag this link to your bookmarks bar: <a class="link" href="${esc(mondaySyncSnippet)}">Sync Monday Session</a> (valid 10 min).</li>
                      <li>Open <a class="link" href="https://tryzenith.monday.com/" target="_blank" rel="noopener">tryzenith.monday.com</a> while signed in and click the bookmark once.</li>
                    </ol>
                  </details>`
                : ""
            }
          </div>
          <div class="svc-form stack-3">
            <form method="POST" action="/connect/monday/login">
              ${scopeInput}
              <div class="field-row">
                <div class="field"><label>Monday Email</label><input type="email" name="email" value="${esc(opts.user.email)}" required></div>
                <div class="field"><label>Monday Password</label><input type="password" name="password" required></div>
              </div>
              <button class="btn btn-primary btn-sm" type="submit">Sign in to Monday</button>
            </form>
            <div class="row">${testBtn("monday")}</div>
            <details class="howto">
              <summary>Advanced: paste session cookie or API v2 token</summary>
              <form method="POST" action="/connections/save" style="margin-top:10px">
                ${scopeInput}
                <input type="hidden" name="service" value="monday">
                <div class="field"><label>Session Cookie Header</label><textarea name="cookieHeader" placeholder="Cookie header from tryzenith.monday.com"></textarea></div>
                <div class="field"><label>Or Personal API v2 Token</label><input type="password" name="apiToken" placeholder="eyJhbGci..."></div>
                <button class="btn btn-secondary btn-sm" type="submit">Save manually</button>
              </form>
            </details>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Pumble</h3>${statusEl("pumble")}</div>
            <p class="t-compact">One-click browser session sync for employees. Works without workspace owner permissions or paid API addons.</p>
            ${syncMeta("pumble")}
          </div>
          <div class="svc-form stack-3">
            ${
              pumbleSyncSnippet
                ? `<div class="row">
                    <a class="btn btn-primary btn-sm" href="${esc(pumbleSyncSnippet)}" onclick="alert('Press Ctrl+Shift+B (or Cmd+Shift+B on Mac) to show your bookmarks bar, drag this yellow button onto it, open app.pumble.com, and click it once.');return false;">Drag to bookmarks: Sync Pumble</a>
                    <a class="btn btn-secondary btn-sm" href="https://app.pumble.com/" target="_blank" rel="noopener">Open Pumble Web</a>
                    ${testBtn("pumble")}
                  </div>
                  <p class="t-meta">Tip: press <code>Ctrl+Shift+B</code> (Windows) or <code>Cmd+Shift+B</code> (Mac) to show your bookmarks bar. Drag the yellow button onto it, open your signed-in Pumble tab, and click it once (code expires in 10 min).</p>`
                : '<p class="t-compact">Reload this page to generate a fresh Pumble sync link.</p>'
            }
            <details class="howto">
              <summary>Advanced: paste Workspace ID and session token manually</summary>
              <form method="POST" action="/connections/save" style="margin-top:10px">
                ${scopeInput}
                <input type="hidden" name="service" value="pumble">
                <div class="field-row">
                  <div class="field"><label>Workspace ID</label><input type="text" name="workspaceId" value="${esc(opts.pumbleWorkspaceId)}" required></div>
                  <div class="field"><label>Session Auth Token</label><input type="password" name="authToken" placeholder="Pumble authtoken"></div>
                </div>
                <div class="field"><label>Or Pumble API Key (optional)</label><input type="password" name="apiKey" placeholder="Optional"></div>
                <button class="btn btn-secondary btn-sm" type="submit">Save manually</button>
              </form>
            </details>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Google Workspace</h3>${statusEl("google_workspace")}</div>
            <p class="t-compact">Direct official Google OAuth 2.0 for your personal Gmail and Google Drive (<span class="mono">${esc(opts.user.email)}</span>).</p>
            ${
              !opts.googleOAuthReady
                ? `<details class="howto">
                    <summary>Admin 2-min setup for direct Google sign-in</summary>
                    <ol>
                      <li>Open <a class="link" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud Credentials</a> and create an OAuth Web Client ID.</li>
                      <li>Add redirect URI: <code>${esc(opts.issuer)}/connect/google/callback</code>.</li>
                      <li>Set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> via Wrangler.</li>
                    </ol>
                  </details>`
                : ""
            }
          </div>
          <div class="svc-form">
            ${
              opts.googleOAuthReady
                ? `<form method="POST" action="/connect/google/start"><button class="btn btn-primary btn-sm" type="submit">Sign in with Google</button></form>`
                : '<p class="t-compact">Waiting for admin to set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code>.</p>'
            }
          </div>
        </div>
      </section>

      <section class="section" style="padding-bottom:16px">
        <div class="stack-2" style="margin-bottom:8px">
          <h2 class="t-h2">Direct logins and optional API keys</h2>
          <p class="t-body">Shared reads are already active for these systems. Connect your own account only when you need personal write access.</p>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">WordPress</h3>${statusEl("wordpress")}</div>
            <p class="t-compact">Application Password so WordPress page edits attribute to your own user account.</p>
            ${syncMeta("wordpress")}
            <details class="howto">
              <summary>How to create an Application Password (30 sec)</summary>
              <ol>
                <li>Open <a class="link" href="${esc(opts.wpUrl)}/wp-admin/profile.php#application-passwords-section" target="_blank" rel="noopener">WordPress Profile &rarr; Application Passwords</a>.</li>
                <li>Name it <code>Zenith Cloud MCP</code>, click Add New, and paste it on the right.</li>
              </ol>
            </details>
          </div>
          <div class="svc-form">
            <form method="POST" action="/connections/save">
              ${scopeInput}
              <input type="hidden" name="service" value="wordpress">
              <div class="field-row">
                <div class="field"><label>Username</label><input type="text" name="username" required></div>
                <div class="field"><label>Application Password</label><input type="password" name="password" required></div>
              </div>
              <button class="btn btn-secondary btn-sm" type="submit">Save WordPress</button>
            </form>
            <div style="margin-top:10px">${testBtn("wordpress")}</div>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Amare Checkout</h3>${statusEl("checkout")}</div>
            <p class="t-compact">Hosted browser login for editing offers, prices, or split tests on <span class="mono">${esc(opts.checkoutUrl)}</span>.</p>
            ${syncMeta("checkout")}
          </div>
          <div class="svc-form">
            <form method="POST" action="/connections/save">
              ${scopeInput}
              <input type="hidden" name="service" value="checkout">
              <div class="field-row">
                <div class="field"><label>Admin Email</label><input type="email" name="email" value="${esc(opts.user.email)}" required></div>
                <div class="field"><label>Password</label><input type="password" name="password" required></div>
              </div>
              <button class="btn btn-secondary btn-sm" type="submit">Save Checkout</button>
            </form>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Klaviyo</h3>${statusEl("klaviyo_amare")}</div>
            <p class="t-compact">Optional private API key for updating email templates, flows, or profiles.</p>
            ${syncMeta("klaviyo")}
            <details class="howto">
              <summary>Where to find your Klaviyo API key</summary>
              <ol>
                <li>Open <a class="link" href="https://www.klaviyo.com/settings/account/api-keys" target="_blank" rel="noopener">Klaviyo &rarr; Settings &rarr; API Keys</a> and create a Private API Key (<code>pk_...</code>).</li>
              </ol>
            </details>
          </div>
          <div class="svc-form">
            <form method="POST" action="/connections/save">
              ${scopeInput}
              <input type="hidden" name="service" value="klaviyo_amare">
              <div class="field"><label>Private API Key</label><input type="password" name="apiKey" placeholder="pk_..." required></div>
              <button class="btn btn-secondary btn-sm" type="submit">Save Klaviyo</button>
            </form>
            <div style="margin-top:10px">${testBtn("klaviyo_amare")}</div>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">GitHub</h3>${statusEl("github_amare")}</div>
            <p class="t-compact">Optional personal access token for engineers working on pull requests and repositories.</p>
            <details class="howto">
              <summary>How to create a fine-grained token</summary>
              <ol>
                <li>Open <a class="link" href="https://github.com/settings/tokens?type=beta" target="_blank" rel="noopener">GitHub &rarr; Fine-Grained Tokens</a>, generate a token, and paste it on the right.</li>
              </ol>
            </details>
          </div>
          <div class="svc-form">
            <form method="POST" action="/connections/save">
              ${scopeInput}
              <input type="hidden" name="service" value="github_amare">
              <div class="field-row">
                <div class="field"><label>GitHub Username</label><input type="text" name="username" required></div>
                <div class="field"><label>Personal Access Token</label><input type="password" name="token" placeholder="github_pat_..." required></div>
              </div>
              <button class="btn btn-secondary btn-sm" type="submit">Save GitHub</button>
            </form>
          </div>
        </div>
      </section>

      ${adminUsersSection}

      <footer class="footer">
        <span>${esc(opts.brand)} Cloud MCP &middot; AES-256-GCM isolated vault</span>
        <span class="mono">${esc(opts.mcpUrl)}</span>
      </footer>
    </main>`,
  );
}

