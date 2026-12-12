import type { VaultSummary, ServiceId } from "../shared/vault.js";
import type { UserRecord } from "../shared/users.js";
import { formatPhTime, formatRelativeAge } from "../shared/timePh.js";

const BENCH = {
  briefWarmMs: "35 ms",
  briefColdMs: "125 ms",
  searchWarmMs: "38 ms",
  tokensPerBrief: "2,218",
  legacyTokens: "40,000+",
  legacySeconds: "90+ sec",
  checkoutPages: "282",
  checkoutOffers: "144",
  checkoutSplitTests: "3",
  cmsPages: "96",
  cmsActive: "4",
  klaviyoCampaigns: "226",
  klaviyoFlows: "20",
  klaviyoLists: "13",
  klaviyoSegments: "45",
  mondayItems: "729",
  wpPages: "103",
};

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
      --dim: #8a8a8a;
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
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); border: 0; }

    .shell { max-width: 1120px; margin: 0 auto; padding: 0 24px 96px; }

    .masthead {
      display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
      padding: 20px 0;
      border-bottom: 1px solid var(--line);
    }
    .mark { display: inline-flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 600; letter-spacing: -0.02em; color: var(--fg); }
    .mark-sq { width: 10px; height: 10px; background: var(--yellow); display: inline-block; }
    .nav { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; font-size: 14px; color: var(--muted); }
    .nav a:not(.btn) { color: var(--muted); }
    .nav a:not(.btn):hover, .nav a:not(.btn)[aria-current="page"] { color: var(--fg); }
    .nav .btn-primary { color: var(--yellow-ink); }
    .nav-email { color: var(--dim); font-family: var(--mono); font-size: 12.5px; }

    .t-display { font-size: clamp(34px, 4.4vw, 48px); line-height: 1.1; letter-spacing: -0.055em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-title { font-size: clamp(28px, 3.2vw, 36px); line-height: 1.18; letter-spacing: -0.045em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-h2 { font-size: 22px; line-height: 30px; letter-spacing: -0.035em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-h3 { font-size: 17px; line-height: 24px; letter-spacing: -0.02em; font-weight: 500; margin: 0; color: var(--fg); }
    .t-lede { font-size: 18px; line-height: 28px; color: var(--muted); margin: 0; max-width: 60ch; }
    .t-body { font-size: 15px; line-height: 24px; color: var(--muted); margin: 0; max-width: 64ch; }
    .t-compact { font-size: 14px; line-height: 20px; color: var(--muted); margin: 0; }
    .t-meta { font-size: 13px; line-height: 18px; color: var(--dim); margin: 0; }
    .mono { font-family: var(--mono); font-size: 12.5px; }
    .num { font-variant-numeric: tabular-nums; }

    .section { padding: 44px 0; border-bottom: 1px solid var(--line); }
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
    .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .between { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }

    .stat-strip {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px 20px;
      border-top: 1px solid var(--line); padding-top: 20px;
    }
    .stat-strip-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .stat-strip-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .stat-label { font-size: 13px; line-height: 18px; color: var(--muted); margin: 0 0 6px; }
    .stat-val { font-size: 30px; line-height: 34px; letter-spacing: -0.04em; font-weight: 500; color: var(--fg); margin: 0 0 4px; font-variant-numeric: tabular-nums; }
    .stat-val.accent { color: var(--yellow); }
    .stat-detail { font-size: 13px; line-height: 18px; color: var(--dim); margin: 0; }

    .role-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }
    .role-card {
      background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-surf);
      padding: 24px; display: flex; flex-direction: column; gap: 14px; transition: border-color 0.12s;
    }
    .role-card:hover { border-color: #555; }
    .role-card-featured { border-color: rgba(245, 197, 24, 0.55); }
    .role-tag { font-size: 12px; font-family: var(--mono); color: var(--yellow); text-transform: uppercase; letter-spacing: 0.04em; }

    .legend { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; font-size: 13px; color: var(--muted); margin-bottom: 16px; }
    .swatch { width: 10px; height: 10px; display: inline-block; margin-right: 6px; vertical-align: -1px; }
    .swatch-y { background: var(--yellow); }
    .swatch-g { background: #3f3f3f; }
    .bar-chart { display: grid; grid-template-columns: 185px minmax(0, 1fr) 150px; row-gap: 14px; column-gap: 20px; align-items: center; }
    .bar-group-head { grid-column: 1 / -1; font-size: 13px; font-weight: 500; color: var(--fg); padding-top: 12px; border-top: 1px solid var(--line-subtle); display: flex; justify-content: space-between; gap: 12px; }
    .bar-group-head:first-child { padding-top: 0; border-top: none; }
    .bar-label { font-size: 13px; color: var(--muted); }
    .bar-track { height: 14px; background: var(--surface-2); position: relative; overflow: hidden; border-radius: 2px; }
    .bar-fill { height: 100%; min-width: 10px; }
    .bar-fill-legacy { background: #3f3f3f; }
    .bar-fill-cloud { background: var(--yellow); }
    .bar-val { font-family: var(--mono); font-size: 12.5px; color: var(--fg); text-align: right; font-variant-numeric: tabular-nums; }
    .bar-val-dim { color: var(--dim); }

    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      font-family: var(--sans); font-size: 14px; font-weight: 500; line-height: 1;
      height: 36px; padding: 0 14px; border-radius: var(--r-ctrl);
      border: 1px solid transparent; cursor: pointer; text-decoration: none; white-space: nowrap;
      transition: background 0.12s, border-color 0.12s, color 0.12s;
    }
    .btn-primary { background: var(--yellow); color: var(--yellow-ink); border-color: var(--yellow); }
    .btn-primary:hover { background: var(--yellow-hover); color: var(--yellow-ink); }
    .btn-secondary { background: var(--surface); color: var(--fg); border-color: var(--line); }
    .btn-secondary:hover { background: var(--surface-2); border-color: #4a4a4a; color: var(--fg); }
    .btn-ghost { background: transparent; color: var(--muted); border-color: transparent; padding: 0 10px; }
    .btn-ghost:hover { color: var(--fg); background: var(--surface-2); }
    .btn-danger { background: transparent; color: var(--err); border-color: rgba(229, 72, 77, 0.45); }
    .btn-danger:hover { background: rgba(229, 72, 77, 0.12); color: var(--err); }
    .btn-sm { height: 30px; padding: 0 11px; font-size: 13px; }
    .drag-pill {
      display: inline-flex; align-items: center; gap: 8px; cursor: grab;
      height: 32px; padding: 0 12px; border-radius: var(--r-ctrl);
      background: rgba(245, 197, 24, 0.1); color: var(--yellow);
      border: 1px dashed rgba(245, 197, 24, 0.75); font-size: 13px; font-weight: 500;
    }
    .drag-pill:hover { background: rgba(245, 197, 24, 0.18); color: var(--yellow); }

    .surface { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-surf); padding: 24px; }
    .surface-tight { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-surf); padding: 16px 18px; }
    .auth-wrap { max-width: 440px; margin: 24px auto 0; }
    .field { margin-bottom: 14px; }
    .field label { display: block; font-size: 13px; font-weight: 500; color: var(--fg); margin-bottom: 6px; }
    .field-hint { font-size: 12.5px; color: var(--dim); margin: 5px 0 0; }
    input[type=text], input[type=email], input[type=password], select, textarea {
      width: 100%; background: var(--bg); color: var(--fg);
      border: 1px solid var(--line); border-radius: var(--r-ctrl);
      padding: 8px 11px; font-size: 14px; font-family: var(--sans);
    }
    input[readonly], textarea[readonly] { background: var(--surface-2); color: var(--fg); }
    textarea { font-family: var(--mono); font-size: 12.5px; line-height: 1.5; min-height: 112px; resize: vertical; }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--yellow); }
    .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .pw-wrap { position: relative; display: flex; gap: 6px; }
    .pw-wrap input { flex: 1; min-width: 0; }
    .copy-row { display: flex; gap: 8px; align-items: center; }
    .copy-row input { font-family: var(--mono); font-size: 12.5px; flex: 1; min-width: 0; }

    .notice { padding: 12px 14px; border-radius: var(--r-ctrl); font-size: 14px; border: 1px solid var(--line); background: var(--surface); margin-bottom: 16px; }
    .notice-ok { border-color: rgba(70, 167, 88, 0.45); color: #a7f3d0; }
    .notice-err { border-color: rgba(229, 72, 77, 0.55); color: #fecaca; }
    .notice-warn { border-color: rgba(245, 197, 24, 0.65); background: rgba(245, 197, 24, 0.06); color: var(--fg); }

    .status { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-family: var(--mono); white-space: nowrap; }
    .dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
    .dot-ok { background: var(--ok); }
    .dot-shared { background: var(--yellow); }
    .dot-warn { background: #f59e0b; }
    .dot-miss { background: #555555; }
    .status-ok { color: #b7f5c4; }
    .status-shared { color: var(--yellow); }
    .status-warn { color: #fcd34d; }
    .status-miss { color: var(--dim); }

    .table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: var(--r-surf); }
    table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
    th, td { text-align: left; padding: 11px 14px; border-bottom: 1px solid var(--line-subtle); vertical-align: top; }
    th { font-size: 12px; font-weight: 500; color: var(--muted); background: var(--surface); }
    tr:last-child td { border-bottom: none; }
    td.right, th.right { text-align: right; }

    .tabs { display: flex; gap: 8px; border-bottom: 1px solid var(--line); margin-top: 20px; overflow-x: auto; }
    .tab {
      padding: 10px 14px; font-size: 14px; color: var(--muted);
      border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap;
    }
    .tab:hover { color: var(--fg); }
    .tab[aria-current="page"] { color: var(--fg); font-weight: 500; border-bottom-color: var(--yellow); }

    .svc-card {
      border-top: 1px solid var(--line);
      padding: 18px 0;
    }
    .svc-card:last-child { border-bottom: 1px solid var(--line); }
    .svc-head {
      display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
    }
    .svc-title-wrap { display: flex; flex-direction: column; gap: 4px; min-width: 240px; flex: 1; }
    .svc-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .svc-manage { margin-top: 14px; }
    .svc-manage > summary {
      display: inline-flex; align-items: center; gap: 6px;
      cursor: pointer; font-size: 13px; color: var(--muted); user-select: none; list-style: none;
    }
    .svc-manage > summary::-webkit-details-marker { display: none; }
    .svc-manage > summary::before { content: "+"; font-family: var(--mono); color: var(--dim); }
    .svc-manage[open] > summary::before { content: "-"; color: var(--yellow); }
    .svc-manage > summary:hover { color: var(--fg); }
    .svc-manage-body {
      margin-top: 14px; padding: 18px;
      background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-surf);
    }

    .bm-steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
    .bm-step { background: var(--bg); border: 1px solid var(--line-subtle); border-radius: var(--r-ctrl); padding: 12px; }
    .bm-num { font-family: var(--mono); font-size: 11.5px; color: var(--yellow); margin-bottom: 4px; }

    details.howto summary { cursor: pointer; font-size: 13.5px; color: var(--muted); user-select: none; }
    details.howto summary:hover { color: var(--fg); }
    details.howto ol { margin: 10px 0 0; padding-left: 18px; font-size: 13.5px; color: var(--muted); line-height: 1.7; }
    code { font-family: var(--mono); font-size: 12px; background: var(--surface-2); border: 1px solid var(--line-subtle); padding: 1px 6px; border-radius: 4px; color: var(--fg); word-break: break-all; }

    .radio-card {
      display: flex; gap: 12px; align-items: flex-start; padding: 14px 16px;
      border: 1px solid var(--line); border-radius: var(--r-surf); background: var(--surface); cursor: pointer;
    }
    .radio-card:has(input:checked) { border-color: var(--yellow); background: rgba(245, 197, 24, 0.05); }
    .scope-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 8px; margin-top: 12px; }
    .scope-opt {
      display: flex; align-items: center; gap: 8px; padding: 8px 10px;
      border: 1px solid var(--line); border-radius: var(--r-ctrl); font-size: 12.5px; font-family: var(--mono);
    }

    .footer { padding-top: 28px; border-top: 1px solid var(--line); display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px; font-size: 13px; color: var(--dim); }

    @media (max-width: 820px) {
      .grid-12 { grid-template-columns: 1fr; gap: 20px; }
      .col-4, .col-5, .col-6, .col-7, .col-8, .col-12 { grid-column: auto; }
      .role-grid, .bm-steps, .stat-strip, .stat-strip-3, .stat-strip-4, .field-row { grid-template-columns: 1fr; }
      .bar-chart { grid-template-columns: 1fr; row-gap: 8px; }
      .bar-val { text-align: left; }
      .nav-email { display: none; }
      .section { padding: 30px 0; }
    }
  </style>
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <div id="liveAnnounce" class="sr-only" aria-live="polite"></div>
  <div class="shell">${body}</div>
  <script>
    (function () {
      var announce = document.getElementById("liveAnnounce");
      function say(msg) { if (announce) announce.textContent = msg; }
      document.addEventListener("click", function (ev) {
        var copyBtn = ev.target && ev.target.closest ? ev.target.closest("[data-copy-target],[data-copy-text]") : null;
        if (copyBtn) {
          var txt = copyBtn.getAttribute("data-copy-text");
          if (!txt) {
            var targetId = copyBtn.getAttribute("data-copy-target");
            var el = targetId ? document.getElementById(targetId) : null;
            txt = el ? (el.value !== undefined ? el.value : el.textContent || "") : "";
          }
          var orig = copyBtn.getAttribute("data-orig-label") || copyBtn.textContent;
          copyBtn.setAttribute("data-orig-label", orig);
          var done = function (ok) {
            copyBtn.textContent = ok ? "Copied" : "Copy failed";
            say(ok ? "Copied to clipboard" : "Copy failed, select and copy manually");
            setTimeout(function () { copyBtn.textContent = orig; }, 2200);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function () { done(true); }, function () { done(false); });
          } else {
            done(false);
          }
          return;
        }
        var pwBtn = ev.target && ev.target.closest ? ev.target.closest("[data-toggle-pw]") : null;
        if (pwBtn) {
          var id = pwBtn.getAttribute("data-toggle-pw");
          var inp = id ? document.getElementById(id) : null;
          if (inp) {
            var show = inp.type === "password";
            inp.type = show ? "text" : "password";
            pwBtn.textContent = show ? "Hide" : "Show";
          }
          return;
        }
        var dragLink = ev.target && ev.target.closest ? ev.target.closest("[data-drag-hint]") : null;
        if (dragLink) {
          ev.preventDefault();
          var hintId = dragLink.getAttribute("data-drag-hint");
          var hint = hintId ? document.getElementById(hintId) : null;
          if (hint) hint.hidden = false;
          return;
        }
        var confBtn = ev.target && ev.target.closest ? ev.target.closest("[data-confirm]") : null;
        if (confBtn) {
          var msg = confBtn.getAttribute("data-confirm");
          if (msg && !window.confirm(msg)) {
            ev.preventDefault();
          }
        }
      });
      document.querySelectorAll("[data-countdown-sec]").forEach(function (el) {
        var secs = Number(el.getAttribute("data-countdown-sec") || "600");
        var tick = function () {
          if (secs <= 0) { el.textContent = "Code expired, refresh page for a fresh one"; return; }
          var m = Math.floor(secs / 60);
          var s = String(secs % 60).padStart(2, "0");
          el.textContent = "Code expires in " + m + ":" + s;
          secs--;
        };
        tick();
        setInterval(tick, 1000);
      });
    })();
  </script>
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
             <span class="nav-email">${esc(user.email)}</span>
             <form method="POST" action="/logout" style="margin:0"><button class="btn btn-secondary btn-sm" type="submit" title="Signed in as ${esc(user.email)}">Sign out</button></form>`
          : `<a href="/login" ${active === "login" ? 'aria-current="page"' : ""}>Sign in</a>
             <a class="btn btn-primary btn-sm" href="/signup">Create account</a>`
      }
    </nav>
  </header>`;
}

export function renderLoginPage(opts: { brand: string; next: string; allowedDomains: string; email?: string; error?: string; info?: string }): Response {
  const firstDomain = opts.allowedDomains.split(",")[0].trim();
  return pageShell(
    `Sign in | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "login", null)}
    <main id="main" class="section">
      <div class="auth-wrap stack-4">
        <div class="stack-2">
          <h1 class="t-title">Sign in</h1>
          <p class="t-body">Use your <span class="mono">@${esc(firstDomain)}</span> account to authorize ChatGPT, Claude, or your coding agent.</p>
        </div>
        <div class="surface">
          ${opts.error ? `<div class="notice notice-err">${esc(opts.error)}</div>` : ""}
          ${opts.info ? `<div class="notice notice-ok">${esc(opts.info)}</div>` : ""}
          <form method="POST" action="/login">
            <input type="hidden" name="next" value="${esc(opts.next)}">
            <div class="field">
              <label for="email">Work email</label>
              <input id="email" name="email" type="email" autocomplete="email" required autofocus value="${esc(opts.email || "")}" placeholder="you@${esc(firstDomain)}">
            </div>
            <div class="field">
              <label for="password">Password</label>
              <div class="pw-wrap">
                <input id="password" name="password" type="password" autocomplete="current-password" required>
                <button class="btn btn-secondary btn-sm" type="button" data-toggle-pw="password">Show</button>
              </div>
              <p class="field-hint">Forgot password? Ask a Zenith admin on Pumble for a 1-time reset link.</p>
            </div>
            <div class="between" style="margin-top:20px">
              <button class="btn btn-primary" type="submit">Sign in</button>
              <a class="t-compact link" href="/signup?next=${encodeURIComponent(opts.next)}">Have an invite? Create account</a>
            </div>
          </form>
        </div>
      </div>
    </main>`,
  );
}

export function renderSignupPage(opts: {
  brand: string;
  next: string;
  allowedDomains: string;
  requireInvite: boolean;
  inviteToken?: string;
  email?: string;
  name?: string;
  error?: string;
}): Response {
  const firstDomain = opts.allowedDomains.split(",")[0].trim();
  const invitedMode = Boolean(opts.inviteToken && opts.email);
  return pageShell(
    `Create account | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "signup", null)}
    <main id="main" class="section">
      <div class="auth-wrap stack-4">
        <div class="stack-2">
          <h1 class="t-title">Create your ${esc(opts.brand)} account</h1>
          <p class="t-body">${invitedMode ? `Your admin invited ${esc(opts.email)}. Choose a password to finish setup.` : `Company accounts use verified @${esc(firstDomain)} invites so teammates stay isolated.`}</p>
        </div>
        <div class="surface">
          ${opts.error ? `<div class="notice notice-err">${esc(opts.error)}</div>` : ""}
          <form method="POST" action="/signup">
            <input type="hidden" name="next" value="${esc(opts.next)}">
            ${opts.inviteToken ? `<input type="hidden" name="inviteToken" value="${esc(opts.inviteToken)}">` : ""}
            <div class="field">
              <label for="name">Full name</label>
              <input id="name" name="name" type="text" autocomplete="name" required autofocus value="${esc(opts.name || "")}" placeholder="Your name">
            </div>
            <div class="field">
              <label for="email">Work email</label>
              <input id="email" name="email" type="email" autocomplete="email" required value="${esc(opts.email || "")}" ${invitedMode ? "readonly" : ""} placeholder="you@${esc(firstDomain)}">
              <p class="field-hint">Must end with @${esc(firstDomain)}.</p>
            </div>
            <div class="field">
              <label for="password">Password</label>
              <div class="pw-wrap">
                <input id="password" name="password" type="password" autocomplete="new-password" minlength="10" required>
                <button class="btn btn-secondary btn-sm" type="button" data-toggle-pw="password">Show</button>
              </div>
              <p class="field-hint">Minimum 10 characters.</p>
            </div>
            ${
              opts.requireInvite && !invitedMode
                ? `<div class="field">
                    <label for="inviteCode">Team invite code</label>
                    <input id="inviteCode" name="inviteCode" type="text" placeholder="Ask an admin for an invite link or code">
                    <p class="field-hint">Ask a Zenith admin on Pumble for your personal invite link.</p>
                  </div>`
                : ""
            }
            <div class="between" style="margin-top:20px">
              <button class="btn btn-primary" type="submit">Create account</button>
              <a class="t-compact link" href="/login?next=${encodeURIComponent(opts.next)}">Already have one? Sign in</a>
            </div>
          </form>
        </div>
      </div>
    </main>`,
  );
}

export function renderResetPasswordPage(opts: {
  brand: string;
  token?: string;
  email?: string;
  expiresAt?: string;
  expired?: boolean;
  adminContact?: string;
  error?: string;
}): Response {
  if (opts.expired || !opts.token || !opts.email) {
    return pageShell(
      `Reset link expired | ${opts.brand} Cloud MCP`,
      `${masthead(opts.brand, "login", null)}
      <main id="main" class="section">
        <div class="auth-wrap stack-4">
          <h1 class="t-title">This reset link expired</h1>
          <div class="surface stack-4">
            <p class="t-body">Password reset links work once and expire after 30 minutes. Ask ${esc(opts.adminContact || "a Zenith admin")} on Pumble for a fresh link.</p>
            <div class="row">
              <a class="btn btn-primary" href="/login">Back to sign in</a>
              <a class="btn btn-secondary" href="/setup">Setup guide</a>
            </div>
          </div>
        </div>
      </main>`,
    );
  }
  const expPh = opts.expiresAt ? formatPhTime(opts.expiresAt) : null;
  return pageShell(
    `Reset password | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "login", null)}
    <main id="main" class="section">
      <div class="auth-wrap stack-4">
        <div class="stack-2">
          <h1 class="t-title">Set a new password</h1>
          <p class="t-body">Resetting account <span class="mono">${esc(opts.email)}</span>.${expPh ? ` Link valid until ${esc(expPh)}.` : ""}</p>
        </div>
        <div class="surface">
          ${opts.error ? `<div class="notice notice-err">${esc(opts.error)}</div>` : ""}
          <form method="POST" action="/reset-password">
            <input type="hidden" name="token" value="${esc(opts.token)}">
            <div class="field">
              <label for="password">New password</label>
              <div class="pw-wrap">
                <input id="password" name="password" type="password" autocomplete="new-password" minlength="10" required autofocus>
                <button class="btn btn-secondary btn-sm" type="button" data-toggle-pw="password">Show</button>
              </div>
              <p class="field-hint">Minimum 10 characters. Updating your password signs out older sessions and API tokens.</p>
            </div>
            <div class="row" style="margin-top:20px">
              <button class="btn btn-primary" type="submit">Update password</button>
              <a class="btn btn-secondary" href="/login">Cancel</a>
            </div>
          </form>
        </div>
      </div>
    </main>`,
  );
}

export function renderConsentPage(opts: {
  brand: string;
  mcpUrl: string;
  user: UserRecord;
  handle: string;
  clientName: string;
  redirectHost: string;
  requestedScopes: string[];
  allScopes: readonly string[];
  headers: Headers;
}): Response {
  const chosen = new Set(opts.requestedScopes.length ? opts.requestedScopes : opts.allScopes);
  const customCheckboxes = opts.allScopes
    .map(
      (s) =>
        `<label class="scope-opt"><input type="checkbox" name="scope" value="${esc(s)}" ${chosen.has(s) ? "checked" : ""}><span>${esc(s)}</span></label>`,
    )
    .join("");
  const resp = pageShell(
    `Authorize ${opts.clientName} | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "connections", opts.user)}
    <main id="main" class="section">
      <div style="max-width:620px" class="stack-4">
        <div class="stack-2">
          <h1 class="t-title">Authorize ${esc(opts.clientName)}</h1>
          <p class="t-body">${esc(opts.clientName)} will connect to ${esc(opts.brand)} Cloud MCP as <strong>${esc(opts.user.email)}</strong>.</p>
          <p class="t-meta">Callback host: <span class="mono">${esc(opts.redirectHost)}</span></p>
        </div>
        <form method="POST" action="/authorize/decision" class="stack-4">
          <input type="hidden" name="handle" value="${esc(opts.handle)}">
          <div class="stack-3">
            <label class="radio-card">
              <input type="radio" name="accessMode" value="full" checked style="margin-top:3px">
              <div class="stack-2">
                <div class="t-h3" style="font-size:15px">Full access (recommended)</div>
                <p class="t-compact">Read all 9 synced Zenith sources and take actions using only the personal logins you connect on Connections.</p>
              </div>
            </label>
            <label class="radio-card">
              <input type="radio" name="accessMode" value="readonly" style="margin-top:3px">
              <div class="stack-2">
                <div class="t-h3" style="font-size:15px">Read only</div>
                <p class="t-compact">Let ${esc(opts.clientName)} read briefs, search Pumble, Monday, CMS, WordPress, Checkout, and Klaviyo, with all write tools blocked.</p>
              </div>
            </label>
          </div>
          <details class="howto">
            <summary>Customize individual scopes (advanced)</summary>
            <p class="t-meta" style="margin-top:8px">Select Custom below to pick exact scopes. Leaving all unchecked defaults safely to read-only.</p>
            <label class="scope-opt" style="margin-top:8px;max-width:260px"><input type="radio" name="accessMode" value="custom"><span>Use custom scopes below</span></label>
            <div class="scope-grid">${customCheckboxes}</div>
          </details>
          <div class="row" style="margin-top:8px">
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
  const readyCount = opts.vault.filter((v) => v.connected).length;
  const agentPrompt = [
    `Set up ${opts.brand} Cloud MCP for me using ${opts.mcpUrl} (Portal: ${opts.issuer}).`,
    `Important: Do NOT assume I have Bitwarden, 1Password CLI, or owner permissions on Monday or Pumble. Never ask me to paste passwords in chat. Guide me step by step using the hosted buttons at ${opts.issuer}/connections.`,
    `First, if you have local access, scan my AI configs (Codex, Claude Code, Claude Desktop, Cursor, Devin, OpenCode, T3 Code) to check if I have any old legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) or if this is a fresh setup. Do not edit files yet.`,
    `Before changing any files, ask me in ONE short interactive batch of multiple-choice questions:`,
    `1) Which AI tools I use (Claude Desktop/web, ChatGPT web, Codex, Claude Code, Cursor, Devin, OpenCode, T3 Code).`,
    `2) Whether I only need shared Zenith reads (already active) or also want to connect my personal logins.`,
    `3) Whether to remove my old legacy local MCP servers and clean up old local profile folders.`,
    `Then automate every local config edit for me (back up files first, never print my token), walk me step by step through only the hosted portal buttons I picked, and finish by running zenith_onboarding_guide and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8).`,
  ].join("\n");

  const detectCmdBash = `curl -fsSL ${opts.issuer}/install.mjs -o /tmp/zenith-install.mjs && node /tmp/zenith-install.mjs --detect-only`;
  const installCmdBash = `curl -fsSL ${opts.issuer}/install.mjs -o /tmp/zenith-install.mjs && ZENITH_MCP_TOKEN=zmcp_YOUR_TOKEN node /tmp/zenith-install.mjs`;
  const installCmdPwsh = `irm ${opts.issuer}/install.mjs -OutFile "$env:TEMP\\zenith-install.mjs"; $env:ZENITH_MCP_TOKEN="zmcp_YOUR_TOKEN"; node "$env:TEMP\\zenith-install.mjs"`;

  return pageShell(
    `Setup | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "setup", opts.user)}
    <main id="main">
      <section class="section">
        <div class="grid-12">
          <div class="col-7 stack-4">
            <h1 class="t-display">Your AI already knows what is happening in ${esc(opts.brand)}.</h1>
            <p class="t-lede">Pumble, Monday, Zenith CMS, WordPress, Amare Checkout, Klaviyo, Amare Work, Gmail, and Drive synced in the background. Connect ChatGPT, Claude, or your coding agent in one step.</p>
            <div class="row" style="margin-top:8px">
              ${
                opts.user
                  ? `<a class="btn btn-primary" href="/connections">Open my connections</a>
                     <a class="btn btn-secondary" href="#connect">Connect an AI app</a>`
                  : `<a class="btn btn-primary" href="/login">Sign in to connect</a>
                     <a class="btn btn-secondary" href="#connect">See 2-minute setup</a>`
              }
            </div>
          </div>
          <div class="col-5">
            <div class="stat-strip">
              <div>
                <p class="stat-label">Warm brief read</p>
                <p class="stat-val accent">${BENCH.briefWarmMs}</p>
                <p class="stat-detail">vs ${BENCH.legacySeconds} local browser scroll</p>
              </div>
              <div>
                <p class="stat-label">Tokens per catch-up</p>
                <p class="stat-val">${BENCH.tokensPerBrief}</p>
                <p class="stat-detail">vs ${BENCH.legacyTokens} across old readers</p>
              </div>
              <div>
                <p class="stat-label">Checkout coverage</p>
                <p class="stat-val">${BENCH.checkoutPages} / ${BENCH.checkoutOffers}</p>
                <p class="stat-detail">Pages and offers (old scraped 20)</p>
              </div>
              <div>
                <p class="stat-label">Sources ready now</p>
                <p class="stat-val">${readyCount} of 9</p>
                <p class="stat-detail">${opts.user ? "Shared reads active on day one" : "Sign in to view personal vaults"}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="section" id="connect">
        <div class="stack-2" style="margin-bottom:24px">
          <h2 class="t-h2">Pick how you use AI</h2>
          <p class="t-body">Shared company reads work right away once connected. No repo clone, no Bitwarden, and no Monday or Pumble owner permissions needed.</p>
        </div>
        <div class="role-grid">
          <div class="role-card role-card-featured">
            <span class="role-tag">Track A / Marketing, Copy, Ops, Leadership</span>
            <h3 class="t-h3">ChatGPT web, Claude web, or Claude Desktop</h3>
            <p class="t-body">Zero terminal commands. Paste one URL, sign in with your @amaregroup.ph account, and click Approve.</p>
            <div class="copy-row">
              <input id="mcpUrlInput" type="text" readonly value="${esc(opts.mcpUrl)}" aria-label="Zenith Cloud MCP URL">
              <button class="btn btn-primary btn-sm" type="button" data-copy-target="mcpUrlInput">Copy URL</button>
            </div>
            <ol style="margin:0;padding-left:18px;font-size:14px;color:var(--muted);line-height:1.8">
              <li>Open <strong>Settings &rarr; Connectors &rarr; Add custom connector</strong> in Claude or ChatGPT.</li>
              <li>Paste the URL above and click Approve (standard OAuth 2.1).</li>
              <li>Ask: <code>Give me today's Zenith brief in Philippine time.</code></li>
            </ol>
          </div>

          <div class="role-card">
            <span class="role-tag">Track B / Engineering &amp; Coding Agents</span>
            <h3 class="t-h3">Codex, Claude Code, Cursor, Devin, OpenCode, T3 Code</h3>
            <p class="t-body">Paste this prompt into your agent. It scans for old local MCPs, configures every installed client safely, and verifies live.</p>
            <textarea id="agentPromptBox" readonly style="min-height:112px">${esc(agentPrompt)}</textarea>
            <div class="row">
              <button class="btn btn-primary btn-sm" type="button" data-copy-target="agentPromptBox">Copy setup prompt</button>
              <a class="btn btn-secondary btn-sm" href="/connections">Mint personal token</a>
            </div>
            <details class="howto">
              <summary>Or run the hosted 1-line CLI installer (macOS / Linux / Windows)</summary>
              <div class="stack-3" style="margin-top:10px">
                <div>
                  <p class="t-meta" style="margin-bottom:4px">1. Read-only scan (macOS / Linux / Git Bash)</p>
                  <div class="copy-row">
                    <input id="cmdDetect" type="text" readonly value="${esc(detectCmdBash)}">
                    <button class="btn btn-secondary btn-sm" type="button" data-copy-target="cmdDetect">Copy</button>
                  </div>
                </div>
                <div>
                  <p class="t-meta" style="margin-bottom:4px">2. Install &amp; verify (macOS / Linux / Git Bash)</p>
                  <div class="copy-row">
                    <input id="cmdInstallBash" type="text" readonly value="${esc(installCmdBash)}">
                    <button class="btn btn-secondary btn-sm" type="button" data-copy-target="cmdInstallBash">Copy</button>
                  </div>
                </div>
                <div>
                  <p class="t-meta" style="margin-bottom:4px">2b. Install &amp; verify (Windows PowerShell)</p>
                  <div class="copy-row">
                    <input id="cmdInstallPwsh" type="text" readonly value="${esc(installCmdPwsh)}">
                    <button class="btn btn-secondary btn-sm" type="button" data-copy-target="cmdInstallPwsh">Copy</button>
                  </div>
                </div>
              </div>
            </details>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="between" style="margin-bottom:20px">
          <div class="stack-2">
            <h2 class="t-h2">What works on day one vs optional personal logins</h2>
            <p class="t-body">Every teammate reads shared company systems automatically. Connect your own account on <a class="link" href="/connections">Connections</a> only when you want private DMs, inbox, or edits under your own name.</p>
          </div>
          <a class="btn btn-secondary btn-sm" href="/connections">Open connections</a>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>System</th>
                <th>Shared company reads (automatic)</th>
                <th>Optional personal login (employee-ready)</th>
              </tr>
            </thead>
            <tbody>
              <tr><td><strong>Zenith CMS</strong></td><td>All ${BENCH.cmsPages} pages and ${BENCH.cmsActive} live campaigns</td><td>1-click Zenith Studio OAuth sign-in</td></tr>
              <tr><td><strong>Monday.com</strong></td><td>All ${BENCH.mondayItems} items on public team boards</td><td>Hosted browser sign-in or 1-click bookmark sync</td></tr>
              <tr><td><strong>Pumble</strong></td><td>Team channels (never personal 1:1 DMs)</td><td>1-click browser bookmark sync (no owner permissions)</td></tr>
              <tr><td><strong>WordPress</strong></td><td>All ${BENCH.wpPages} published landing pages</td><td>30-second WordPress Application Password</td></tr>
              <tr><td><strong>Amare Checkout</strong></td><td>All ${BENCH.checkoutPages} pages, ${BENCH.checkoutOffers} offers, ${BENCH.checkoutSplitTests} split tests</td><td>Checkout Admin email and password</td></tr>
              <tr><td><strong>Klaviyo</strong></td><td>All ${BENCH.klaviyoCampaigns} campaigns, ${BENCH.klaviyoFlows} flows, ${BENCH.klaviyoLists} lists, ${BENCH.klaviyoSegments} segments</td><td>Private Klaviyo API key for writes</td></tr>
              <tr><td><strong>Amare Work</strong></td><td>Private per teammate (never shared)</td><td>Hosted SMS sign-in + automatic 30-day OAuth renewal</td></tr>
              <tr><td><strong>Gmail &amp; Google Drive</strong></td><td>Private per teammate (never shared)</td><td>${opts.googleOAuthReady ? "1-click Sign in with Google" : "Direct Google OAuth (ready once admin adds Client ID)"}</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="section" id="benchmarks">
        <div class="stack-2" style="margin-bottom:20px">
          <h2 class="t-h2">Measured benchmarks: old local setup vs ${esc(opts.brand)} Cloud MCP</h2>
          <p class="t-body">Production timings on Cloudflare Workers compared against the old local Chrome MCP scripts. Background sync runs on Cloudflare cron at zero AI token cost.</p>
        </div>
        <div class="legend">
          <span><span class="swatch swatch-y"></span><strong>${esc(opts.brand)} Cloud MCP</strong></span>
          <span><span class="swatch swatch-g"></span>Old local browser MCPs</span>
        </div>
        <div class="bar-chart">
          <div class="bar-group-head"><span>Agent catch-up speed</span><span class="t-meta">Lower is faster</span></div>
          <div class="bar-label">Old local MCPs</div>
          <div class="bar-track"><div class="bar-fill bar-fill-legacy" style="width:100%"></div></div>
          <div class="bar-val bar-val-dim">${BENCH.legacySeconds}</div>
          <div class="bar-label" style="color:var(--fg)">${esc(opts.brand)} Cloud MCP</div>
          <div class="bar-track"><div class="bar-fill bar-fill-cloud" style="width:3%"></div></div>
          <div class="bar-val">${BENCH.briefWarmMs} warm / ${BENCH.briefColdMs} cold</div>

          <div class="bar-group-head"><span>AI tokens burned per catch-up</span><span class="t-meta">Lower is cheaper</span></div>
          <div class="bar-label">Old local MCPs</div>
          <div class="bar-track"><div class="bar-fill bar-fill-legacy" style="width:100%"></div></div>
          <div class="bar-val bar-val-dim">${BENCH.legacyTokens}</div>
          <div class="bar-label" style="color:var(--fg)">${esc(opts.brand)} Cloud MCP</div>
          <div class="bar-track"><div class="bar-fill bar-fill-cloud" style="width:6%"></div></div>
          <div class="bar-val">${BENCH.tokensPerBrief} (~18x less)</div>

          <div class="bar-group-head"><span>Amare Checkout pages synced</span><span class="t-meta">Higher is complete</span></div>
          <div class="bar-label">Old local MCPs</div>
          <div class="bar-track"><div class="bar-fill bar-fill-legacy" style="width:7.1%"></div></div>
          <div class="bar-val bar-val-dim">20 (page 1 only)</div>
          <div class="bar-label" style="color:var(--fg)">${esc(opts.brand)} Cloud MCP</div>
          <div class="bar-track"><div class="bar-fill bar-fill-cloud" style="width:100%"></div></div>
          <div class="bar-val">${BENCH.checkoutPages} / ${BENCH.checkoutPages} (100%)</div>

          <div class="bar-group-head"><span>Zenith CMS landing pages synced</span><span class="t-meta">Higher is complete</span></div>
          <div class="bar-label">Old local MCPs</div>
          <div class="bar-track"><div class="bar-fill bar-fill-legacy" style="width:31.2%"></div></div>
          <div class="bar-val bar-val-dim">30 (stale active count)</div>
          <div class="bar-label" style="color:var(--fg)">${esc(opts.brand)} Cloud MCP</div>
          <div class="bar-track"><div class="bar-fill bar-fill-cloud" style="width:100%"></div></div>
          <div class="bar-val">${BENCH.cmsPages} / ${BENCH.cmsPages} (exact live)</div>
        </div>

        <details class="howto" style="margin-top:24px">
          <summary>See the full 9-source comparison table</summary>
          <div class="table-wrap" style="margin-top:14px">
            <table>
              <thead>
                <tr>
                  <th>Area</th>
                  <th>Old local MCP setup</th>
                  <th>${esc(opts.brand)} Cloud MCP</th>
                  <th class="right">Gain</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Sync cadence (Manila work hours)</td><td>Manual only</td><td>Chat every 5m, CMS/Monday/WP/Klaviyo/Google every 30m, Checkout every 4h</td><td class="right mono">0 AI tokens</td></tr>
                <tr><td>Cross-source search (FTS5 v2)</td><td>None</td><td>${BENCH.searchWarmMs} warm across all 9 systems</td><td class="right mono">All-in-one</td></tr>
                <tr><td>Klaviyo coverage</td><td>100 campaigns, 10 lists, 10 segments</td><td>${BENCH.klaviyoCampaigns} campaigns, ${BENCH.klaviyoFlows} flows, ${BENCH.klaviyoLists} lists, ${BENCH.klaviyoSegments} segments</td><td class="right mono">2.3x to 4.5x</td></tr>
                <tr><td>Monday.com coverage</td><td>Missing columns, corrupted updates</td><td>${BENCH.mondayItems} items, all columns, 0 corrupted updates</td><td class="right mono">100% clean</td></tr>
                <tr><td>WordPress coverage</td><td>Local timestamps, no delete tracking</td><td>${BENCH.wpPages} pages, UTC normalized + PHT display</td><td class="right mono">Exact</td></tr>
                <tr><td>Hosting cost (15-person team)</td><td>Local Chrome RAM per laptop</td><td>$5/mo Cloudflare Workers Paid ($0 extra on Amare CF)</td><td class="right mono">Shared once</td></tr>
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <footer class="footer">
        <span>${esc(opts.brand)} Cloud MCP</span>
        <span>All timestamps shown in Philippine time (Asia/Manila, GMT+8)</span>
      </footer>
    </main>`,
  );
}

type SyncStateLite = {
  source: string;
  status: string;
  lastSyncAt: string | null;
  newestAt: string | null;
};

type RevealItem = {
  kind: "token" | "reset_link" | "invite_link";
  label: string;
  value: string;
};

const KIND_LABELS: Record<string, string> = {
  oauth: "via OAuth",
  oauth2: "via OAuth",
  session_cookie: "via browser session",
  session_vault: "via browser sync",
  basic_auth: "via application password",
  api_token: "via API token",
  api_key: "via API key",
  pat: "via personal token",
  password: "via saved login",
  password_and_cookies: "via saved login",
  direct_token: "via session token",
};

export function renderConnectionsPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  wpUrl: string;
  cmsUrl: string;
  awUrl: string;
  checkoutUrl: string;
  pumbleWorkspaceId?: string;
  user: UserRecord;
  activeTab: "personal" | "workspace" | "team";
  editingScope: "personal" | "workspace";
  vault: VaultSummary[];
  tokens: Array<{ id: string; label: string; token_prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null }>;
  teamUsers?: UserRecord[];
  syncStates?: SyncStateLite[];
  googleOAuthReady: boolean;
  pumbleImportCode?: string;
  mondayImportCode?: string;
  smsPending?: boolean;
  revealItem?: RevealItem;
  flash?: string;
  error?: string;
}): Response {
  const byId = new Map(opts.vault.map((v) => [v.service, v]));
  const syncBySrc = new Map((opts.syncStates || []).map((s) => [s.source, s]));
  const scopeInput = `<input type="hidden" name="vaultScope" value="${esc(opts.editingScope)}">`;

  const pumbleBookmarklet = opts.pumbleImportCode
    ? "javascript:" +
      encodeURIComponent(
        `(function(){var m=location.pathname.match(/\\/workspace\\/([0-9a-f]+)/i);var ws=m?m[1]:"";var tok="",ref="",uid="";for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i)||"";var v=(localStorage.getItem(k)||"").replace(/^"|"$/g,"");if(/^(token|authtoken|auth_token|jwt)$/i.test(k)&&v.length>20)tok=v;if(/refresh/i.test(k)&&v.length>10)ref=v;if(/workspaceUserId|selfUserId/i.test(k)&&v.length>10)uid=v;}fetch("${opts.issuer}/api/me/session-import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:"${opts.pumbleImportCode}",service:"pumble",workspaceId:ws,authToken:tok,refreshToken:ref,selfUserId:uid,cookieHeader:document.cookie})}).then(function(r){return r.json()}).then(function(d){alert(d.ok?"Pumble synced to Zenith Cloud MCP!":"Sync error: "+(d.error||"unknown"))}).catch(function(e){alert("Sync failed: "+e)})})();`,
      )
    : "";

  const mondayBookmarklet = opts.mondayImportCode
    ? "javascript:" +
      encodeURIComponent(
        `(function(){fetch("${opts.issuer}/api/me/session-import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:"${opts.mondayImportCode}",service:"monday",cookieHeader:document.cookie})}).then(function(r){return r.json()}).then(function(d){alert(d.ok?"Monday session synced to Zenith Cloud MCP!":"Sync error: "+(d.error||"unknown"))}).catch(function(e){alert("Sync failed: "+e)})})();`,
      )
    : "";

  const syncLine = (src: string, showWhenMissing: boolean): string => {
    const s = syncBySrc.get(src);
    if (!s || !s.lastSyncAt || !showWhenMissing) return "";
    const age = formatRelativeAge(s.lastSyncAt) || "";
    const ph = formatPhTime(s.lastSyncAt) || s.lastSyncAt;
    const prefix = opts.editingScope === "workspace" ? "Shared sync" : "Workspace sync";
    const warn = s.status !== "complete" ? ` <span class="status status-warn">(${esc(s.status)})</span>` : "";
    return `<span class="t-meta" title="${esc(ph)}">${prefix}: ${esc(age || ph)}${warn}</span>`;
  };

  const expiryLine = (v: VaultSummary | undefined): string => {
    if (!v?.expiresAt) return "";
    const days = Math.round((Date.parse(v.expiresAt) - Date.now()) / 86400_000);
    if (!Number.isFinite(days)) return "";
    const ph = formatPhTime(v.expiresAt) || v.expiresAt;
    if (days <= 3) return `<span class="status status-warn" title="${esc(ph)}">Renews in ${Math.max(0, days)}d</span>`;
    return `<span class="t-meta" title="${esc(ph)}">Session valid for ~${days}d</span>`;
  };

  const identityOf = (v: VaultSummary | undefined): string => {
    if (!v?.connected) return "";
    const m = v.meta || {};
    const who = m.email || m.username || m.userName || m.workspaceId;
    const via = KIND_LABELS[v.kind] || "";
    const parts = [who ? String(who) : "", via].filter(Boolean);
    return parts.length ? `<span class="t-meta">${esc(parts.join(" "))}</span>` : "";
  };

  const statusPill = (v: VaultSummary | undefined): { html: string; state: "connected" | "shared" | "missing" } => {
    if (!v || !v.connected) {
      return { html: '<span class="status status-miss"><span class="dot dot-miss"></span>Not connected</span>', state: "missing" };
    }
    if (v.scope === "workspace" && opts.editingScope === "personal") {
      return { html: '<span class="status status-shared"><span class="dot dot-shared"></span>Shared read active</span>', state: "shared" };
    }
    return { html: '<span class="status status-ok"><span class="dot dot-ok"></span>Connected</span>', state: "connected" };
  };

  const testBtn = (svc: ServiceId, v: VaultSummary | undefined) =>
    v?.connected
      ? `<form method="POST" action="/connections/test" style="margin:0">${scopeInput}<input type="hidden" name="service" value="${esc(svc)}"><button class="btn btn-secondary btn-sm" type="submit">Test live</button></form>`
      : "";

  const disconnectBtn = (svc: ServiceId, label: string, v: VaultSummary | undefined) => {
    const canDisconnect =
      v?.connected &&
      ((opts.editingScope === "workspace" && v.scope === "workspace") ||
        (opts.editingScope === "personal" && v.scope === "personal"));
    if (!canDisconnect) return "";
    return `<form method="POST" action="/connections/disconnect" style="margin:0">${scopeInput}<input type="hidden" name="service" value="${esc(svc)}"><button class="btn btn-danger btn-sm" type="submit" data-confirm="Disconnect ${esc(label)} from this vault?">Disconnect</button></form>`;
  };

  interface SvcRowDef {
    id: ServiceId;
    name: string;
    blurb: string;
    syncSrc?: string;
    needsAttention: boolean;
    html: string;
  }

  const buildServiceCard = (o: {
    id: ServiceId;
    name: string;
    blurb: string;
    syncSrc?: string;
    primaryCta?: string;
    manageBody: string;
    forceOpen?: boolean;
  }): SvcRowDef => {
    const v = byId.get(o.id);
    const pill = statusPill(v);
    const isConnected = pill.state === "connected";
    const metaItems = [
      identityOf(v),
      expiryLine(v),
      o.syncSrc ? syncLine(o.syncSrc, isConnected || pill.state === "shared") : "",
    ].filter(Boolean);

    const cardHtml = `<div class="svc-card" id="svc-${esc(o.id)}">
      <div class="svc-head">
        <div class="svc-title-wrap">
          <div class="row" style="gap:10px">
            <h3 class="t-h3">${esc(o.name)}</h3>
            ${pill.html}
          </div>
          <p class="t-compact">${o.blurb}</p>
          ${metaItems.length ? `<div class="row" style="gap:14px;margin-top:2px">${metaItems.join("")}</div>` : ""}
        </div>
        <div class="svc-actions">
          ${o.primaryCta || ""}
          ${testBtn(o.id, v)}
        </div>
      </div>
      <details class="svc-manage" ${o.forceOpen ? "open" : ""}>
        <summary>${isConnected ? "Manage or disconnect" : "Connect ${esc(o.name)}"}</summary>
        <div class="svc-manage-body stack-4">
          ${o.manageBody}
          ${disconnectBtn(o.id, o.name, v) ? `<div style="border-top:1px solid var(--line-subtle);padding-top:12px" class="between"><span class="t-meta">Remove saved credentials from this vault</span>${disconnectBtn(o.id, o.name, v)}</div>` : ""}
        </div>
      </details>
    </div>`;

    return {
      id: o.id,
      name: o.name,
      blurb: o.blurb,
      syncSrc: o.syncSrc,
      needsAttention: !isConnected,
      html: cardHtml,
    };
  };

  const bookmarkletGuide = (serviceLabel: string, appUrl: string, snippet: string, hintId: string) => `
    <div class="bm-steps">
      <div class="bm-step">
        <div class="bm-num">STEP 1</div>
        <p class="t-compact" style="color:var(--fg)">Show bookmarks bar</p>
        <p class="t-meta" style="margin-top:4px">Press <code>Ctrl+Shift+B</code> (Windows) or <code>Cmd+Shift+B</code> (Mac).</p>
      </div>
      <div class="bm-step">
        <div class="bm-num">STEP 2</div>
        <p class="t-compact" style="color:var(--fg);margin-bottom:8px">Drag button to bookmarks bar</p>
        <a class="drag-pill" href="${esc(snippet)}" data-drag-hint="${esc(hintId)}">Drag to bookmarks: Sync ${esc(serviceLabel)}</a>
        <p id="${esc(hintId)}" class="t-meta" style="margin-top:6px;color:var(--yellow)" hidden>Drag this pill up to your bookmarks bar instead of clicking it here.</p>
      </div>
      <div class="bm-step">
        <div class="bm-num">STEP 3</div>
        <p class="t-compact" style="color:var(--fg);margin-bottom:8px">Open ${esc(serviceLabel)} &amp; click bookmark</p>
        <a class="btn btn-secondary btn-sm" href="${esc(appUrl)}" target="_blank" rel="noreferrer">Open ${esc(serviceLabel)}</a>
        <p class="t-meta" style="margin-top:6px" data-countdown-sec="600">Code expires in 10:00</p>
      </div>
    </div>`;

  const cmsV = byId.get("zenith_cms");
  const awV = byId.get("amare_work_web");
  const monV = byId.get("monday");
  const googleV = byId.get("google_workspace");
  const wpV = byId.get("wordpress");
  const chkV = byId.get("checkout");
  const ghV = byId.get("github_amare");

  const cards: SvcRowDef[] = [
    buildServiceCard({
      id: "zenith_cms",
      name: "Zenith CMS",
      blurb: "Official 1-click OAuth sign-in using your normal Zenith Studio editor account.",
      syncSrc: "cms",
      primaryCta: `<a class="btn ${cmsV?.scope === opts.editingScope ? "btn-secondary" : "btn-primary"} btn-sm" href="/connect/zenith-cms/start?scope=${esc(opts.editingScope)}">${cmsV?.scope === opts.editingScope ? "Reconnect OAuth" : "Sign in with Zenith CMS"}</a>`,
      manageBody: `<form method="POST" action="/connections/save">
        ${scopeInput}<input type="hidden" name="service" value="zenith_cms">
        <div class="field"><label>Or paste a Personal Access Token</label><input type="password" name="accessToken" placeholder="emdash_..." required></div>
        <button class="btn btn-secondary btn-sm" type="submit">Save token</button>
      </form>`,
    }),
    buildServiceCard({
      id: "amare_work_web",
      name: "Amare Work",
      blurb: `Hosted SMS login against <span class="mono">${esc(opts.awUrl)}</span> with automatic 30-day OAuth renewal.`,
      syncSrc: "amare",
      forceOpen: Boolean(opts.smsPending),
      manageBody: `<form method="POST" action="/connect/amare-work/sms-start" class="stack-3">
          ${scopeInput}
          <div class="field-row">
            <div class="field"><label>Email</label><input type="email" name="email" value="${esc(opts.user.email)}" required></div>
            <div class="field"><label>Password</label><input type="password" name="password" placeholder="Leave blank if already saved"></div>
          </div>
          <div class="row">
            <button class="btn ${awV?.scope === opts.editingScope ? "btn-secondary" : "btn-primary"} btn-sm" type="submit">1. Send SMS code</button>
            <a class="btn btn-secondary btn-sm" href="/connect/amare-work/start?scope=${esc(opts.editingScope)}">Or OAuth sign-in</a>
          </div>
        </form>
        ${
          opts.smsPending
            ? `<form method="POST" action="/connect/amare-work/sms-verify" class="row" style="padding-top:12px;border-top:1px solid var(--line-subtle)">
                ${scopeInput}
                <input type="text" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit SMS code" required autofocus style="max-width:200px">
                <button class="btn btn-primary btn-sm" type="submit">2. Verify SMS code</button>
              </form>`
            : `<details class="howto"><summary>Already received a 6-digit SMS code?</summary>
                <form method="POST" action="/connect/amare-work/sms-verify" class="row" style="margin-top:10px">
                  ${scopeInput}
                  <input type="text" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit SMS code" required style="max-width:200px">
                  <button class="btn btn-secondary btn-sm" type="submit">Verify SMS code</button>
                </form>
              </details>`
        }`,
    }),
    buildServiceCard({
      id: "monday",
      name: "Monday.com",
      blurb: "Sign in with your normal Monday email/password, or use the 1-click bookmark if you sign in with Google.",
      syncSrc: "monday",
      manageBody: `<form method="POST" action="/connect/monday/login" class="stack-3">
          ${scopeInput}
          <div class="field-row">
            <div class="field"><label>Monday email</label><input type="email" name="email" value="${esc(opts.user.email)}" required></div>
            <div class="field"><label>Monday password</label><input type="password" name="password" placeholder="Your Monday password" required></div>
          </div>
          <button class="btn ${monV?.scope === opts.editingScope ? "btn-secondary" : "btn-primary"} btn-sm" type="submit">Sign in to Monday</button>
        </form>
        <div style="border-top:1px solid var(--line-subtle);padding-top:14px">
          <p class="t-compact" style="color:var(--fg)">Sign in with Google on Monday? Use the 1-click sync bookmark:</p>
          ${bookmarkletGuide("Monday", "https://tryzenith.monday.com", mondayBookmarklet, "monDragHint")}
        </div>
        <details class="howto">
          <summary>Or save a Personal API v2 Token</summary>
          <form method="POST" action="/connections/save" style="margin-top:10px">
            ${scopeInput}<input type="hidden" name="service" value="monday">
            <div class="field"><label>Monday API v2 Token</label><input type="password" name="apiToken" placeholder="eyJhbGci..." required></div>
            <button class="btn btn-secondary btn-sm" type="submit">Save token</button>
          </form>
        </details>`,
    }),
    buildServiceCard({
      id: "pumble",
      name: "Pumble",
      blurb: "No workspace owner permissions needed. Sync your own signed-in Pumble tab with one bookmark click.",
      syncSrc: "pumble",
      manageBody: `${bookmarkletGuide("Pumble", "https://app.pumble.com", pumbleBookmarklet, "pumDragHint")}
        <details class="howto">
          <summary>Or paste a Pumble API key manually</summary>
          <form method="POST" action="/connections/save" style="margin-top:10px">
            ${scopeInput}<input type="hidden" name="service" value="pumble">
            <div class="field-row">
              <div class="field"><label>Workspace ID</label><input type="text" name="workspaceId" value="${esc(opts.pumbleWorkspaceId || "")}" required></div>
              <div class="field"><label>API key</label><input type="password" name="apiKey" placeholder="Pumble API key"></div>
            </div>
            <button class="btn btn-secondary btn-sm" type="submit">Save API key</button>
          </form>
        </details>`,
    }),
  ];

  if (opts.editingScope === "personal") {
    cards.push(
      buildServiceCard({
        id: "google_workspace",
        name: "Google Workspace (Gmail & Drive)",
        blurb: "Direct official Google OAuth 2.0 for your private Gmail and Google Drive. Zero third-party middleware.",
        syncSrc: "gmail",
        primaryCta: opts.googleOAuthReady
          ? `<form method="POST" action="/connect/google/start" style="margin:0"><button class="btn ${googleV?.connected ? "btn-secondary" : "btn-primary"} btn-sm" type="submit">${googleV?.connected ? "Reconnect Google" : "Sign in with Google"}</button></form>`
          : '<span class="t-meta">Waiting for admin Google OAuth Client ID</span>',
        manageBody: opts.googleOAuthReady
          ? `<p class="t-compact">Click <strong>Sign in with Google</strong> above to connect your <span class="mono">${esc(opts.user.email)}</span> inbox and Drive.</p>`
          : opts.user.role === "admin"
            ? `<p class="t-compact">Admin setup (1 time): create a Google Cloud Web OAuth Client ID with redirect URI <code>${esc(opts.issuer)}/connect/google/callback</code>, then set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> on the auth and mcp workers.</p>`
            : `<p class="t-compact">Your Zenith admin has not enabled direct Google OAuth yet. Ask them to add the Google Cloud OAuth Client ID.</p>`,
      }),
    );
  }

  cards.push(
    buildServiceCard({
      id: "wordpress",
      name: "WordPress",
      blurb: "Shared reads cover all 103 published pages. Save your personal Application Password to publish edits under your name.",
      syncSrc: "wordpress",
      manageBody: `<form method="POST" action="/connections/save">
        ${scopeInput}<input type="hidden" name="service" value="wordpress">
        <div class="field-row">
          <div class="field"><label>WordPress username</label><input type="text" name="username" value="${esc(String(wpV?.meta?.username || ""))}" placeholder="your-wp-username" required></div>
          <div class="field"><label>Application Password</label><input type="password" name="password" placeholder="xxxx xxxx xxxx xxxx xxxx xxxx" required></div>
        </div>
        <div class="between">
          <button class="btn btn-secondary btn-sm" type="submit">Save WordPress login</button>
          <a class="t-meta link" href="${esc(opts.wpUrl)}/wp-admin/profile.php#application-passwords-section" target="_blank" rel="noreferrer">Create Application Password &rarr;</a>
        </div>
      </form>`,
    }),
    buildServiceCard({
      id: "checkout",
      name: "Amare Checkout Admin",
      blurb: "Shared reads cover all 282 pages, 144 offers, and 3 split tests. Connect your own login only if you edit offers or prices.",
      syncSrc: "checkout",
      manageBody: `<form method="POST" action="/connections/save">
        ${scopeInput}<input type="hidden" name="service" value="checkout">
        <div class="field-row">
          <div class="field"><label>Checkout email</label><input type="email" name="email" value="${esc(String(chkV?.meta?.email || opts.user.email))}" required></div>
          <div class="field"><label>Checkout password</label><input type="password" name="password" required></div>
        </div>
        <button class="btn btn-secondary btn-sm" type="submit">Save Checkout login</button>
      </form>`,
    }),
    buildServiceCard({
      id: "klaviyo_amare",
      name: "Klaviyo",
      blurb: "Shared reads cover all 226 campaigns, 20 flows, 13 lists, and 45 segments. Save a Private API Key for edits.",
      syncSrc: "klaviyo",
      manageBody: `<form method="POST" action="/connections/save">
        ${scopeInput}<input type="hidden" name="service" value="klaviyo_amare">
        <div class="field"><label>Private API Key</label><input type="password" name="apiKey" placeholder="pk_..." required></div>
        <div class="between">
          <button class="btn btn-secondary btn-sm" type="submit">Save Klaviyo key</button>
          <a class="t-meta link" href="https://www.klaviyo.com/settings/account/api-keys" target="_blank" rel="noreferrer">Open Klaviyo API keys &rarr;</a>
        </div>
      </form>`,
    }),
    buildServiceCard({
      id: "github_amare",
      name: "GitHub",
      blurb: "Personal Fine-Grained Token for repo, PR, and workflow tools.",
      manageBody: `<form method="POST" action="/connections/save">
        ${scopeInput}<input type="hidden" name="service" value="github_amare">
        <div class="field-row">
          <div class="field"><label>GitHub username</label><input type="text" name="username" value="${esc(String(ghV?.meta?.username || ""))}" placeholder="your-github-handle"></div>
          <div class="field"><label>Personal Access Token</label><input type="password" name="token" placeholder="github_pat_..." required></div>
        </div>
        <div class="between">
          <button class="btn btn-secondary btn-sm" type="submit">Save GitHub token</button>
          <a class="t-meta link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create GitHub token &rarr;</a>
        </div>
      </form>`,
    }),
  );

  const needsSetup = cards.filter((c) => c.needsAttention);
  const alreadyConnected = cards.filter((c) => !c.needsAttention);

  const activeTokens = opts.tokens.filter((t) => !t.revoked_at);
  const tokenRows = activeTokens
    .map(
      (t) => `<tr>
        <td>${esc(t.label)}</td>
        <td class="mono">${esc(t.token_prefix)}...</td>
        <td class="mono">${esc(t.created_at.slice(0, 10))}</td>
        <td class="t-meta">${t.last_used_at ? esc(formatRelativeAge(t.last_used_at) || t.last_used_at.slice(0, 10)) : "Never"}</td>
        <td class="right"><form method="POST" action="/tokens/revoke" style="margin:0"><input type="hidden" name="tokenId" value="${esc(t.id)}"><button class="btn btn-danger btn-sm" type="submit" data-confirm="Revoke token '${esc(t.label)}'? Any agent using it will stop working immediately.">Revoke</button></form></td>
      </tr>`,
    )
    .join("");

  const revealBanner = opts.revealItem
    ? `<div class="notice notice-warn stack-3" style="margin-top:20px;margin-bottom:0">
        <div><strong>${esc(opts.revealItem.label)}</strong> <span class="t-meta">(shown once, will not appear again on refresh)</span></div>
        <div class="copy-row">
          <input id="revealVal" type="text" readonly value="${esc(opts.revealItem.value)}">
          <button class="btn btn-primary btn-sm" type="button" data-copy-target="revealVal">Copy</button>
        </div>
        ${
          opts.revealItem.kind === "token"
            ? `<div class="copy-row">
                <input id="revealEnvLine" type="text" readonly value="${esc("ZENITH_MCP_TOKEN=" + opts.revealItem.value)}">
                <button class="btn btn-secondary btn-sm" type="button" data-copy-target="revealEnvLine">Copy env var</button>
              </div>`
            : ""
        }
      </div>`
    : "";

  const adminNavTabs =
    opts.user.role === "admin"
      ? `<nav class="tabs" aria-label="Vault scope">
          <a class="tab" href="/connections?scope=personal" ${opts.activeTab === "personal" ? 'aria-current="page"' : ""}>My connections</a>
          <a class="tab" href="/connections?scope=workspace" ${opts.activeTab === "workspace" ? 'aria-current="page"' : ""}>Shared workspace (admin)</a>
          <a class="tab" href="/connections?scope=team" ${opts.activeTab === "team" ? 'aria-current="page"' : ""}>Team (${opts.teamUsers?.length ?? 0})</a>
        </nav>`
      : "";

  const workspaceBanner =
    opts.activeTab === "workspace"
      ? `<div class="notice notice-warn" style="margin-top:20px;margin-bottom:0"><strong>Shared company vault:</strong> credentials saved here power background sync and shared reads for every teammate on ${esc(opts.brand)}.</div>`
      : "";

  const teamSection =
    opts.activeTab === "team" && opts.user.role === "admin" && opts.teamUsers
      ? `<section class="section">
          <div class="grid-12" style="margin-bottom:28px">
            <div class="col-5 stack-2">
              <h2 class="t-h2">Invite a teammate</h2>
              <p class="t-body">Generate a verified 7-day single-use invite link for an <span class="mono">@amaregroup.ph</span> email and send it to them on Pumble.</p>
            </div>
            <div class="col-7">
              <form method="POST" action="/admin/users/invite-link" class="surface-tight row">
                <input type="email" name="email" placeholder="teammate@amaregroup.ph" required style="flex:1;min-width:200px">
                <select name="role" style="width:auto">
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
                <button class="btn btn-primary btn-sm" type="submit">Generate invite link</button>
              </form>
            </div>
          </div>

          <div class="stack-2" style="margin-bottom:16px">
            <h2 class="t-h2">Team members</h2>
            <p class="t-body">Disabling a teammate immediately revokes their browser session, personal API tokens, and OAuth grants.</p>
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
                                <form method="POST" action="/admin/users/reset-link" style="margin:0">
                                  <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                  <button class="btn btn-secondary btn-sm" type="submit">Reset link</button>
                                </form>
                                <form method="POST" action="/admin/users/update" style="margin:0">
                                  <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                  <input type="hidden" name="role" value="${u.role === "admin" ? "member" : "admin"}">
                                  <button class="btn btn-secondary btn-sm" type="submit">${u.role === "admin" ? "Demote" : "Make admin"}</button>
                                </form>
                                <form method="POST" action="/admin/users/update" style="margin:0">
                                  <input type="hidden" name="targetUserId" value="${esc(u.id)}">
                                  <input type="hidden" name="status" value="${u.status === "active" ? "disabled" : "active"}">
                                  <button class="btn ${u.status === "active" ? "btn-danger" : "btn-secondary"} btn-sm" type="submit" data-confirm="${u.status === "active" ? `Disable ${esc(u.email)} and revoke all their tokens and sessions?` : `Re-enable ${esc(u.email)}?`}">${u.status === "active" ? "Disable" : "Re-enable"}</button>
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

  const tokensSection =
    opts.activeTab === "personal"
      ? `<section class="section">
          <div class="grid-12">
            <div class="col-5 stack-2">
              <h2 class="t-h2">Coding-agent API tokens</h2>
              <p class="t-body">Only needed for Codex, Claude Code, Cursor, Devin, OpenCode, or T3 Code. ChatGPT web and Claude web sign in automatically via OAuth.</p>
            </div>
            <div class="col-7 stack-4">
              <form method="POST" action="/tokens/create" class="row">
                <input name="label" type="text" placeholder="Device label (e.g. macbook-codex)" style="max-width:300px" required>
                <button class="btn btn-secondary" type="submit">Create token</button>
              </form>
              ${
                activeTokens.length > 0
                  ? `<div class="table-wrap"><table><thead><tr><th>Label</th><th>Prefix</th><th>Created</th><th>Last used</th><th class="right">Action</th></tr></thead><tbody>${tokenRows}</tbody></table></div>`
                  : '<p class="t-meta">No personal tokens minted yet.</p>'
              }
            </div>
          </div>
        </section>`
      : "";

  const servicesBody =
    opts.activeTab === "team"
      ? teamSection
      : `
        ${
          needsSetup.length > 0
            ? `<section class="section" style="padding-bottom:20px">
                <div class="stack-2" style="margin-bottom:12px">
                  <h2 class="t-h2">Available to connect (${needsSetup.length})</h2>
                  <p class="t-body">Optional personal connections for private DMs, inbox, or making edits under your own name.</p>
                </div>
                ${needsSetup.map((c) => c.html).join("")}
              </section>`
            : ""
        }
        ${
          alreadyConnected.length > 0
            ? `<section class="section" style="padding-bottom:20px">
                <div class="stack-2" style="margin-bottom:12px">
                  <h2 class="t-h2">Connected (${alreadyConnected.length})</h2>
                  <p class="t-body">Click Test live anytime to verify a session, or expand Manage to update or disconnect it.</p>
                </div>
                ${alreadyConnected.map((c) => c.html).join("")}
              </section>`
            : ""
        }
        ${tokensSection}`;

  return pageShell(
    `Connections | ${opts.brand} Cloud MCP`,
    `${masthead(opts.brand, "connections", opts.user)}
    <main id="main">
      <section class="section" style="padding-bottom:24px">
        <div class="between">
          <div class="stack-2">
            <h1 class="t-title">Connections</h1>
            <p class="t-body">${
              opts.activeTab === "workspace"
                ? "Manage the shared company credentials that power background sync for the whole team."
                : opts.activeTab === "team"
                  ? "Invite teammates, issue 1-time reset links, and manage access."
                  : `${alreadyConnected.length} connected, ${needsSetup.length} available to connect. Every credential is encrypted with AES-256-GCM.`
            }</p>
          </div>
          <div class="copy-row" style="max-width:380px;width:100%">
            <input id="connMcpUrl" type="text" readonly value="${esc(opts.mcpUrl)}" aria-label="MCP Endpoint URL">
            <button class="btn btn-secondary btn-sm" type="button" data-copy-target="connMcpUrl">Copy MCP URL</button>
          </div>
        </div>
        ${adminNavTabs}
        ${workspaceBanner}
        ${opts.flash ? `<div class="notice notice-ok" style="margin-top:20px;margin-bottom:0">${esc(opts.flash)}</div>` : ""}
        ${opts.error ? `<div class="notice notice-err" style="margin-top:20px;margin-bottom:0">${esc(opts.error)}</div>` : ""}
        ${revealBanner}
      </section>

      ${servicesBody}

      <footer class="footer">
        <span>${esc(opts.brand)} Cloud MCP</span>
        <span>All timestamps shown in Philippine time (Asia/Manila, GMT+8)</span>
      </footer>
    </main>`,
  );
}

