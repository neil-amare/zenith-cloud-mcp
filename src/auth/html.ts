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
      --warn: #f5c518;
      --err: #e5484d;
      --info: #52a9ff;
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

    /* Masthead */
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

    /* Type scale (Vercel Design foundation) */
    .t-display { font-size: clamp(34px, 4.4vw, 48px); line-height: 1.12; letter-spacing: -0.055em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-title { font-size: clamp(28px, 3.2vw, 36px); line-height: 1.18; letter-spacing: -0.045em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-h2 { font-size: 24px; line-height: 32px; letter-spacing: -0.04em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-h3 { font-size: 18px; line-height: 26px; letter-spacing: -0.02em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-lede { font-size: 18px; line-height: 28px; color: var(--muted); margin: 0; max-width: 62ch; }
    .t-body { font-size: 15px; line-height: 24px; color: var(--muted); margin: 0; max-width: 64ch; }
    .t-compact { font-size: 14px; line-height: 20px; color: var(--muted); margin: 0; }
    .t-meta { font-size: 13px; line-height: 18px; color: var(--dim); margin: 0; }
    .mono { font-family: var(--mono); font-size: 12.5px; }
    .num { font-variant-numeric: tabular-nums; }

    /* Layout sections & 12-col grid */
    .section { padding: 48px 0; border-bottom: 1px solid var(--line); }
    .section:last-child { border-bottom: none; padding-bottom: 0; }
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

    /* Stat strip (aligned baselines, zero boxes) */
    .stat-strip {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px;
      border-top: 1px solid var(--line); padding-top: 20px;
    }
    .stat-label { font-size: 13px; line-height: 18px; color: var(--muted); margin: 0 0 6px; }
    .stat-val { font-size: 28px; line-height: 32px; letter-spacing: -0.04em; font-weight: 500; color: var(--fg); margin: 0 0 4px; font-variant-numeric: tabular-nums; }
    .stat-val.accent { color: var(--yellow); }
    .stat-detail { font-size: 13px; line-height: 18px; color: var(--dim); margin: 0; }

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

    /* Code block & surface */
    .surface { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-surf); padding: 20px 24px; }
    pre.code {
      margin: 0; padding: 12px 14px; background: var(--surface);
      border: 1px solid var(--line); border-radius: var(--r-ctrl);
      font-family: var(--mono); font-size: 12.5px; line-height: 19px; color: var(--fg);
      overflow-x: auto;
    }
    code { font-family: var(--mono); font-size: 12.5px; color: var(--fg); background: var(--surface-2); padding: 1px 5px; border-radius: 4px; border: 1px solid var(--line-subtle); }

    /* Notices */
    .notice {
      padding: 12px 16px; border-radius: var(--r-ctrl); border: 1px solid var(--line);
      background: var(--surface); font-size: 14px; line-height: 20px; margin-bottom: 16px;
      word-break: break-word;
    }
    .notice-ok { border-color: rgba(70, 167, 88, 0.5); color: #b4f0be; }
    .notice-err { border-color: rgba(229, 72, 77, 0.55); color: #ffb3b5; }
    .notice-warn { border-color: rgba(245, 197, 24, 0.5); color: #fce38a; }

    /* Plain status indicator (no pill capsules) */
    .status { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; line-height: 18px; font-weight: 500; }
    .dot { width: 7px; height: 7px; border-radius: 999px; display: inline-block; flex-shrink: 0; }
    .dot-ok { background: var(--ok); }
    .dot-shared { background: var(--yellow); }
    .dot-miss { background: var(--dim); }
    .status-ok { color: var(--fg); }
    .status-shared { color: var(--yellow); }
    .status-miss { color: var(--muted); }

    /* Tabs */
    .tabs { display: flex; gap: 24px; border-bottom: 1px solid var(--line); margin-top: 20px; }
    .tab {
      padding: 10px 0; font-size: 14px; font-weight: 500; color: var(--muted);
      border-bottom: 2px solid transparent; margin-bottom: -1px;
    }
    .tab:hover { color: var(--fg); }
    .tab.active { color: var(--yellow); border-bottom-color: var(--yellow); }

    /* Tables (full width, baseline aligned) */
    .table-wrap { width: 100%; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; line-height: 20px; }
    thead th {
      text-align: left; font-weight: 500; font-size: 13px; color: var(--muted);
      padding: 10px 12px 10px 0; border-bottom: 1px solid var(--line); vertical-align: bottom;
    }
    tbody td {
      padding: 12px 12px 12px 0; border-bottom: 1px solid var(--line-subtle);
      color: var(--fg); vertical-align: baseline;
    }
    tbody tr:last-child td { border-bottom: none; }
    th.right, td.right { text-align: right; padding-right: 0; }

    /* Editorial service rows (Connections page) */
    .svc-row {
      display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 32px; align-items: start;
      padding: 32px 0; border-bottom: 1px solid var(--line);
    }
    .svc-row:last-child { border-bottom: none; }
    .svc-info { grid-column: span 5; min-width: 0; }
    .svc-form { grid-column: span 7; min-width: 0; }

    /* Disclosure how-to */
    details.howto { margin-top: 14px; border-top: 1px solid var(--line-subtle); padding-top: 10px; }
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
      .stat-strip, .field-row { grid-template-columns: 1fr; }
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
      <a href="/setup" ${active === "setup" ? 'aria-current="page"' : ""}>Setup</a>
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
          <h1 class="t-title">Sign in to your ${esc(opts.brand)} workspace</h1>
          <p class="t-body">Use your <span class="mono">@${esc(opts.allowedDomains)}</span> account to authorize ChatGPT, Claude, Codex, Cursor, or Devin and manage your personal credentials.</p>
          <div class="stat-strip" style="margin-top:24px">
            <div>
              <p class="stat-label">Synced sources</p>
              <p class="stat-val accent">9</p>
              <p class="stat-detail">Always-on background sync</p>
            </div>
            <div>
              <p class="stat-label">Timezone</p>
              <p class="stat-val">GMT+8</p>
              <p class="stat-detail">Asia/Manila default</p>
            </div>
            <div>
              <p class="stat-label">Vault</p>
              <p class="stat-val">Isolated</p>
              <p class="stat-detail">AES-256-GCM per user</p>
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
          <p class="t-body">Restricted to <span class="mono">@${esc(opts.allowedDomains)}</span> emails. Shared company reads across CMS, WordPress, Checkout, Klaviyo, Monday, and Pumble work right after signup.</p>
          <p class="t-compact">Your personal credentials, private inbox, Drive files, and Amare Work DMs stay isolated to your user account and are never readable by other teammates.</p>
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
    `Before changing any files, ask me in ONE short interactive batch of multiple-choice questions:`,
    `1) Which AI tools I use (Claude Desktop/web, ChatGPT web, Codex, Claude Code, Cursor, Devin, OpenCode).`,
    `2) Whether I only need shared Zenith reads (already active) or also want to connect my personal logins for writes and private Gmail/Drive/Amare Work.`,
    `3) Whether to remove my old legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) and clean up old local profile folders.`,
    `Then connect everything in under 2 minutes, never print any tokens, and finish by running zenith_onboarding_guide and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8).`,
  ].join("\n");

  return pageShell(
    `Setup | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "setup", opts.user)}
    <main id="main">
      <section class="section">
        <div class="grid-12">
          <div class="col-7 stack-4">
            <h1 class="t-display">Connect your AI to Zenith in two minutes.</h1>
            <p class="t-lede">One hosted gateway syncs all nine Zenith systems every five minutes in Philippine time. Nothing to clone, install, or build locally.</p>
            <div class="row" style="margin-top:8px">
              ${
                opts.user
                  ? `<a class="btn btn-primary" href="/connections">Open my connections</a><a class="btn btn-secondary" href="#connect-tracks">View setup steps</a>`
                  : `<a class="btn btn-primary" href="/signup?next=/setup">Create @amaregroup.ph account</a><a class="btn btn-secondary" href="/login?next=/setup">Sign in</a>`
              }
            </div>
          </div>
          <div class="col-5">
            <div class="stat-strip" style="border-top:none;padding-top:4px;grid-template-columns:repeat(2,minmax(0,1fr));row-gap:24px">
              <div>
                <p class="stat-label">Brief response</p>
                <p class="stat-val accent">153 ms</p>
                <p class="stat-detail">Median live D1 read</p>
              </div>
              <div>
                <p class="stat-label">Tokens per catch-up</p>
                <p class="stat-val">2,218</p>
                <p class="stat-detail">0 tokens for cron sync</p>
              </div>
              <div>
                <p class="stat-label">Shared sources</p>
                <p class="stat-val">${connectedShared} / 6</p>
                <p class="stat-detail">Ready on day one</p>
              </div>
              <div>
                <p class="stat-label">Your personal logins</p>
                <p class="stat-val">${opts.user ? connectedPersonal : 0}</p>
                <p class="stat-detail">${opts.user ? esc(opts.user.email) : "Sign in to connect"}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="connect-tracks" class="section">
        <div class="grid-12">
          <div class="col-6 stack-4">
            <h2 class="t-h2">ChatGPT and Claude</h2>
            <p class="t-body">No terminal and no tokens to copy. Paste the remote MCP URL into Connectors and authorize with your Zenith account via OAuth 2.1.</p>
            <pre class="code" id="mcpUrlBox">${esc(opts.mcpUrl)}</pre>
            <div class="row">
              <button class="btn btn-primary btn-sm" type="button" onclick="navigator.clipboard.writeText('${esc(opts.mcpUrl)}');this.textContent='Copied URL'">Copy MCP URL</button>
            </div>
            <details class="howto" open>
              <summary>Exact click path for Claude and ChatGPT</summary>
              <ol>
                <li><strong>Claude web / Desktop:</strong> Settings &rarr; Connectors &rarr; Add custom connector &rarr; paste URL &rarr; Connect.</li>
                <li><strong>ChatGPT web:</strong> Settings &rarr; Connectors &rarr; Create &rarr; paste URL &rarr; OAuth &rarr; Approve.</li>
                <li>Ask in any chat: <code>Give me today's Zenith brief in Philippine time.</code></li>
              </ol>
            </details>
          </div>

          <div class="col-6 stack-4">
            <h2 class="t-h2">Codex, Claude Code, Cursor, Devin</h2>
            <p class="t-body">Paste this prompt into your coding agent. It interviews you in one batch, replaces legacy local MCP readers, and runs a live health check.</p>
            <textarea id="agentPromptBox" readonly style="min-height:132px">${esc(agentPrompt)}</textarea>
            <div class="row">
              <button class="btn btn-primary btn-sm" type="button" onclick="navigator.clipboard.writeText(document.getElementById('agentPromptBox').value);this.textContent='Copied prompt'">Copy agent prompt</button>
              <a class="btn btn-secondary btn-sm" href="/connections">Mint personal token</a>
            </div>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="between" style="margin-bottom:20px">
          <div class="stack-2">
            <h2 class="t-h2">What works automatically vs personal logins</h2>
            <p class="t-body">Shared company reads work immediately after signup. Connect your own API key or login only when you want private inbox/DMs or writes attributed to your name.</p>
          </div>
          <a class="btn btn-secondary btn-sm" href="/connections">Manage connections</a>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>System</th>
                <th>Shared company reads (automatic)</th>
                <th>Personal login required for</th>
                <th>Auth method</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Zenith CMS</td>
                <td>96 landing pages, live campaign windows, drafts</td>
                <td>Editing pages or publishing as yourself</td>
                <td class="mono">API token</td>
              </tr>
              <tr>
                <td>WordPress</td>
                <td>103 published pages and live diffs</td>
                <td>Creating or editing pages under your user</td>
                <td class="mono">App password</td>
              </tr>
              <tr>
                <td>Amare Checkout</td>
                <td>282 pages, 144 offers, 3 active split tests</td>
                <td>Changing offers, prices, or split tests</td>
                <td class="mono">Admin login</td>
              </tr>
              <tr>
                <td>Klaviyo</td>
                <td>226 email campaigns, 20 flows, 13 lists, 45 segments</td>
                <td>Updating templates, flows, or profiles</td>
                <td class="mono">Private API key</td>
              </tr>
              <tr>
                <td>Monday.com</td>
                <td>Public boards, items, columns, and comments</td>
                <td>Creating/updating cards or private boards</td>
                <td class="mono">API v2 token</td>
              </tr>
              <tr>
                <td>Pumble</td>
                <td>Public channels and thread history</td>
                <td>Private DMs or sending messages as yourself</td>
                <td class="mono">API key</td>
              </tr>
              <tr>
                <td>Amare Work</td>
                <td>Private per teammate</td>
                <td>Your conversations, mentions, and posts</td>
                <td class="mono">1-click SMS</td>
              </tr>
              <tr>
                <td>Gmail and Google Drive</td>
                <td>Private per teammate</td>
                <td>Your mailbox and Drive search</td>
                <td class="mono">${opts.googleOAuthReady ? "Direct Google OAuth" : "Direct Google OAuth"}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <footer class="footer">
        <span>${esc(opts.brand)} Cloud MCP &middot; Asia/Manila (GMT+8) default</span>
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
  googleOAuthReady?: boolean;
  newToken?: string;
  flash?: string;
  error?: string;
}): Response {
  const byId = new Map(opts.vault.map((v) => [v.service, v]));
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
          <p class="t-body">Every credential is encrypted with AES-256-GCM and isolated to <span class="mono">${esc(opts.editingScope === "workspace" ? "__workspace__" : opts.user.email)}</span>. Endpoint: <span class="mono">${esc(opts.mcpUrl)}</span>.</p>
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
            <p class="t-body">Used by Codex, Claude Code, Cursor, Devin, and OpenCode. ChatGPT web and Claude web authenticate automatically via OAuth 2.1 and do not need a token.</p>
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

      <section class="section" style="padding-top:16px;padding-bottom:16px">
        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Google Workspace</h3>${statusEl("google_workspace")}</div>
            <p class="t-compact">Direct official Google OAuth 2.0 for Gmail and Google Drive. Scoped strictly to <span class="mono">${esc(opts.user.email)}</span>.</p>
            ${
              !opts.googleOAuthReady
                ? `<details class="howto" open>
                    <summary>Admin setup for direct Google sign-in</summary>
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
                ? `<form method="POST" action="/connect/google/start"><button class="btn btn-primary" type="submit">Sign in with Google</button></form>`
                : '<p class="t-compact">Once the Google OAuth client is set by an admin, a one-click Sign in with Google button appears here.</p>'
            }
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Amare Work</h3>${statusEl("amare_work_web")}</div>
            <p class="t-compact">Direct SMS sign-in against <span class="mono">${esc(opts.awUrl)}</span>. Automatically renews 30-day OAuth and keeps your session alive.</p>
          </div>
          <div class="svc-form stack-4">
            <form method="POST" action="/connect/amare-work/sms-start">
              ${scopeInput}
              <div class="field-row">
                <div class="field"><label>Email</label><input type="email" name="email" value="${esc(opts.user.email)}" required></div>
                <div class="field"><label>Password</label><input type="password" name="password" placeholder="Leave blank if already saved"></div>
              </div>
              <button class="btn btn-primary btn-sm" type="submit">Send SMS code</button>
            </form>
            <form method="POST" action="/connect/amare-work/sms-verify" class="row" style="padding-top:12px;border-top:1px solid var(--line-subtle)">
              ${scopeInput}
              <input type="text" name="code" inputmode="numeric" maxlength="6" placeholder="6-digit SMS code" style="max-width:190px" required>
              <button class="btn btn-secondary btn-sm" type="submit">Verify code and connect</button>
            </form>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">WordPress</h3>${statusEl("wordpress")}</div>
            <p class="t-compact">Connect your Application Password so WordPress page edits attribute to your own user account.</p>
            <details class="howto">
              <summary>How to get your Application Password (30 sec)</summary>
              <ol>
                <li>Open <a class="link" href="${esc(opts.wpUrl)}/wp-admin/profile.php#application-passwords-section" target="_blank" rel="noopener">WordPress Profile &rarr; Application Passwords</a>.</li>
                <li>Name it <code>Zenith Cloud MCP</code> and click Add New Application Password.</li>
                <li>Paste your username and generated password on the right.</li>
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
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Zenith CMS</h3>${statusEl("zenith_cms")}</div>
            <p class="t-compact">Personal studio bearer token for creating drafts and publishing under your own account.</p>
            <details class="howto">
              <summary>How to get your Zenith CMS token (30 sec)</summary>
              <ol>
                <li>Open <a class="link" href="${esc(opts.cmsUrl)}/_emdash/admin/settings/tokens" target="_blank" rel="noopener">Zenith CMS &rarr; Settings &rarr; API Tokens</a>.</li>
                <li>Click Create Token, copy the bearer token, and paste it on the right.</li>
              </ol>
            </details>
          </div>
          <div class="svc-form">
            <form method="POST" action="/connections/save">
              ${scopeInput}
              <input type="hidden" name="service" value="zenith_cms">
              <div class="field"><label>Personal Access Token</label><input type="password" name="accessToken" placeholder="emdash_..." required></div>
              <button class="btn btn-secondary btn-sm" type="submit">Save Zenith CMS</button>
            </form>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Monday.com</h3>${statusEl("monday")}</div>
            <p class="t-compact">Official Personal API v2 token (recommended) so you never need to copy browser cookies.</p>
            <details class="howto">
              <summary>How to get your Monday API v2 token (30 sec)</summary>
              <ol>
                <li>Open <a class="link" href="https://tryzenith.monday.com/apps/manage/tokens" target="_blank" rel="noopener">Monday Developers &rarr; My Access Tokens</a>.</li>
                <li>Click Show then Copy on your Personal API v2 Token and paste it on the right.</li>
              </ol>
            </details>
          </div>
          <div class="svc-form">
            <form method="POST" action="/connections/save">
              ${scopeInput}
              <input type="hidden" name="service" value="monday">
              <div class="field"><label>Personal API v2 Token (recommended)</label><input type="password" name="apiToken" placeholder="eyJhbGci..."></div>
              <div class="field"><label>Session Cookie Header (optional fallback)</label><textarea name="cookieHeader" placeholder="Only needed if your role cannot view API tokens"></textarea></div>
              <button class="btn btn-secondary btn-sm" type="submit">Save Monday</button>
            </form>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Pumble</h3>${statusEl("pumble")}</div>
            <p class="t-compact">Shared sync covers public channels. Add your personal API key for DMs or sending messages.</p>
            <details class="howto">
              <summary>How to get your Pumble API key (30 sec)</summary>
              <ol>
                <li>Open <a class="link" href="https://app.pumble.com/" target="_blank" rel="noopener">Pumble Web</a> and run <code>/api-keys generate</code> in any chat.</li>
                <li>Copy your Workspace ID from the URL (<code>/workspace/&lt;id&gt;</code>) and paste both fields on the right.</li>
              </ol>
            </details>
          </div>
          <div class="svc-form">
            <form method="POST" action="/connections/save">
              ${scopeInput}
              <input type="hidden" name="service" value="pumble">
              <div class="field-row">
                <div class="field"><label>Workspace ID</label><input type="text" name="workspaceId" value="${esc(opts.pumbleWorkspaceId)}" required></div>
                <div class="field"><label>Pumble API Key (recommended)</label><input type="password" name="apiKey" placeholder="pumble_api_..."></div>
              </div>
              <div class="field"><label>Auth Token (optional fallback)</label><input type="password" name="authToken" placeholder="Optional when using API Key"></div>
              <button class="btn btn-secondary btn-sm" type="submit">Save Pumble</button>
            </form>
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">Amare Checkout</h3>${statusEl("checkout")}</div>
            <p class="t-compact">Shared sync reads all 282 pages, 144 offers, and 3 split tests. Connect your own login only if you make checkout edits.</p>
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
            <p class="t-compact">Campaigns, flows, lists, segments, and templates.</p>
            <details class="howto">
              <summary>How to get a Klaviyo Private API key (30 sec)</summary>
              <ol>
                <li>Open <a class="link" href="https://www.klaviyo.com/settings/account/api-keys" target="_blank" rel="noopener">Klaviyo &rarr; Settings &rarr; API Keys</a>.</li>
                <li>Click Create Private API Key, copy the <code>pk_...</code> key, and paste it on the right.</li>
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
          </div>
        </div>

        <div class="svc-row">
          <div class="svc-info stack-2">
            <div class="between"><h3 class="t-h3">GitHub</h3>${statusEl("github_amare")}</div>
            <p class="t-compact">Optional personal access token for engineers working on repositories and pull requests.</p>
            <details class="howto">
              <summary>How to create a GitHub token (30 sec)</summary>
              <ol>
                <li>Open <a class="link" href="https://github.com/settings/tokens?type=beta" target="_blank" rel="noopener">GitHub &rarr; Fine-Grained Tokens</a>.</li>
                <li>Generate a token scoped to your repositories and paste it on the right.</li>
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

