import type { ProbeCheckItem, ProbeTelemetry, ProbeVerdict } from "./types.js";

export interface LiveProbeOutput {
  verdict: ProbeVerdict;
  httpStatus: number;
  ttfbMs: number;
  cacheStatus: string;
  finalUrl: string;
  checkoutLinks: string[];
  tracking: {
    gtm: boolean;
    metaPixel: boolean;
    plausible: boolean;
    zenithTrack: boolean;
    campaignState: string | null;
  };
  telemetry: ProbeTelemetry;
  checks: ProbeCheckItem[];
  errorText: string | null;
}

const PROBE_UA = "ZenithWatchdog/1.0 (+https://zenith-auth.zeian.cc)";
const CHECKOUT_API_ORIGIN = "https://api.amaregroup.ph";
const MAX_REDIRECT_HOPS = 5;

export function parseProbeTelemetry(headers: Headers, redirectHops: number): ProbeTelemetry {
  const placement = headers.get("cf-placement")?.trim() || null;
  const ray = headers.get("cf-ray")?.trim() || "";
  const rayColo = ray.includes("-") ? ray.split("-").pop() || null : null;
  const apoVia = headers.get("cf-apo-via")?.trim() || null;
  const zsCache = headers.get("x-zs-cache")?.trim() || null;
  const rawAge = headers.get("age");
  const parsedAge = rawAge != null && rawAge.trim() !== "" ? Number(rawAge) : NaN;
  const cacheAgeSec = Number.isFinite(parsedAge) && parsedAge >= 0 ? Math.round(parsedAge) : null;
  const cc = headers.get("cache-control") || "";
  const maxAgeMatch = cc.match(/\b(?:s-maxage|max-age)=(\d+)\b/i);
  const cacheMaxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : null;
  const st = headers.get("server-timing") || "";
  const edgeMatch = st.match(/\bcfEdge;dur=([\d.]+)/i);
  const originMatch = st.match(/\bcfOrigin;dur=([\d.]+)/i);
  const cfEdgeMs = edgeMatch && Number.isFinite(Number(edgeMatch[1])) ? Math.round(Number(edgeMatch[1])) : null;
  const cfOriginMs = originMatch && Number.isFinite(Number(originMatch[1])) ? Math.round(Number(originMatch[1])) : null;
  return {
    cfPlacement: placement,
    cfRayColo: rayColo,
    cfApoVia: apoVia,
    zsCache,
    cacheAgeSec,
    cacheMaxAgeSec,
    cfEdgeMs,
    cfOriginMs,
    redirectHops,
  };
}

async function fetchFollowingRedirects(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<{ res: Response; finalUrl: string; firstHopTtfbMs: number; finalHopTtfbMs: number; redirectHops: number }> {
  let currentUrl = url;
  let redirectHops = 0;
  let firstHopTtfbMs = 0;
  let finalHopTtfbMs = 0;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const hopStarted = Date.now();
    const res = await fetch(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const hopMs = Math.max(1, Date.now() - hopStarted);
    if (hop === 0) firstHopTtfbMs = hopMs;
    finalHopTtfbMs = hopMs;
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location && hop < MAX_REDIRECT_HOPS) {
      redirectHops++;
      await res.body?.cancel().catch(() => {});
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return { res, finalUrl: res.url || currentUrl, firstHopTtfbMs, finalHopTtfbMs, redirectHops };
  }
  throw new Error("Too many redirects");
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&#0*38;/g, "&")
    .replace(/&#x0*26;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'");
}

export function extractCheckoutLinks(html: string, baseUrl: string, checkoutHosts: Set<string>): string[] {
  const found = new Set<string>();
  const attrRe = /(?:href|data-checkout-url|data-url|action)=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(html)) !== null) {
    const raw = decodeHtmlEntities(m[1].trim());
    if (!raw || raw.startsWith("#") || raw.startsWith("javascript:") || raw.startsWith("mailto:")) continue;
    try {
      const parsed = new URL(raw, baseUrl);
      const host = parsed.hostname.toLowerCase();
      if (checkoutHosts.has(host) || host.endsWith(".amaregroup.ph") || /^ck\./i.test(host)) {
        parsed.hash = "";
        for (const p of ["utm_id", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "gclid"]) {
          parsed.searchParams.delete(p);
        }
        found.add(parsed.toString());
      }
    } catch {}
    if (found.size >= 40) break;
  }
  return [...found];
}

export function inspectHtmlSignals(html: string, source: string, url: string, checkoutHosts: Set<string>) {
  const checkoutLinks = extractCheckoutLinks(html, url, checkoutHosts);
  const gtm = /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/i.test(html);
  const metaPixel = /connect\.facebook\.net\/.*fbevents\.js|fbq\s*\(/i.test(html);
  const plausible = /plausible\.io\/js\/|data-domain=/i.test(html);
  const zenithTrack = /zenith-track\.js/i.test(html);
  const stateMatch = html.match(/name=["']zs-campaign-state["'][^>]*content=["']([^"']+)["']/i)
    || html.match(/data-zs-campaign=["']([^"']+)["']/i);
  const campaignState = stateMatch ? stateMatch[1].trim() : null;
  const expiredStateMarker = Boolean(campaignState && /\b(expired|ended|inactive|paused|draft)\b/i.test(campaignState));
  const soft404 = /<title>[^<]*(404|not found|page not found)[^<]*<\/title>/i.test(html);
  return {
    checkoutLinks,
    tracking: { gtm, metaPixel, plausible, zenithTrack, campaignState },
    expiredStateMarker,
    soft404,
    isLandingPage: source === "cms" || source === "wordpress",
  };
}

export async function runHttpProbe(args: {
  url: string;
  source: string;
  kind: string;
  campaignSlug?: string | null;
  checkoutHosts: Set<string>;
  knownCheckoutPaths: Set<string>;
}): Promise<LiveProbeOutput> {
  const started = Date.now();
  const checks: ProbeCheckItem[] = [];
  let httpStatus = 0;
  let cacheStatus = "";
  let finalUrl = args.url;
  let telemetry: ProbeTelemetry = { redirectHops: 0 };
  try {
    const fetched = await fetchFollowingRedirects(
      args.url,
      {
        "User-Agent": PROBE_UA,
        Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
      },
      10_000,
    );
    const res = fetched.res;
    const ttfbMs = fetched.redirectHops > 0 ? fetched.finalHopTtfbMs : fetched.firstHopTtfbMs;
    httpStatus = res.status;
    cacheStatus = (res.headers.get("cf-cache-status") || "").toUpperCase();
    finalUrl = fetched.finalUrl || args.url;
    telemetry = parseProbeTelemetry(res.headers, fetched.redirectHops);

    if (httpStatus === 403) {
      checks.push({ code: "probe_blocked", verdict: "blocked", severity: "warning", message: "Edge firewall blocked Watchdog probe (HTTP 403)." });
      return {
        verdict: "blocked",
        httpStatus,
        ttfbMs,
        cacheStatus,
        finalUrl,
        checkoutLinks: [],
        tracking: { gtm: false, metaPixel: false, plausible: false, zenithTrack: false, campaignState: null },
        telemetry,
        checks,
        errorText: "HTTP 403 probe blocked",
      };
    }

    if (httpStatus >= 500 || httpStatus === 404 || httpStatus === 410) {
      checks.push({ code: "http_error", verdict: "fail", severity: "critical", message: `Live page returned HTTP ${httpStatus}.` });
      return {
        verdict: "fail",
        httpStatus,
        ttfbMs,
        cacheStatus,
        finalUrl,
        checkoutLinks: [],
        tracking: { gtm: false, metaPixel: false, plausible: false, zenithTrack: false, campaignState: null },
        telemetry,
        checks,
        errorText: `HTTP ${httpStatus}`,
      };
    }

    if (httpStatus >= 400) {
      checks.push({ code: "http_warn", verdict: "warn", severity: "warning", message: `Unexpected HTTP ${httpStatus} response.` });
    } else {
      checks.push({ code: "http_ok", verdict: "pass", severity: "warning", message: `HTTP ${httpStatus} in ${ttfbMs} ms.` });
    }

    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const rawBody = await res.text();
    const body = rawBody.slice(0, 2_000_000);

    if (cacheStatus === "STALE" || cacheStatus === "UPDATING") {
      checks.push({ code: "stale_cache", verdict: "warn", severity: "warning", message: "The edge served a stale cached response." });
    }
    if (args.kind === "checkout_page") {
      const slugPath = new URL(finalUrl).pathname.replace(/\/+$/, "");
      const apiStarted = Date.now();
      let apiStatus = 0;
      let apiTtfbMs = 0;
      let apiOk = false;
      let apiMessage = "";
      try {
        const checkoutOrigin = new URL(finalUrl).origin;
        const apiRes = await fetch(`${CHECKOUT_API_ORIGIN}/api/v1/pages${slugPath}`, {
          method: "GET",
          headers: {
            "User-Agent": PROBE_UA,
            Accept: "application/json",
            Origin: checkoutOrigin,
            Referer: `${checkoutOrigin}/`,
          },
          signal: AbortSignal.timeout(10_000),
        });
        apiTtfbMs = Math.max(1, Date.now() - apiStarted);
        apiStatus = apiRes.status;
        const apiText = (await apiRes.text()).slice(0, 100_000);
        if (apiStatus === 200) {
          apiOk = true;
          try {
            const parsed = JSON.parse(apiText) as { page?: { status?: string }; offers?: unknown[]; data?: { offers?: unknown[] } };
            const offersCount = Array.isArray(parsed.offers) ? parsed.offers.length : Array.isArray(parsed.data?.offers) ? parsed.data.offers.length : null;
            apiMessage = offersCount != null ? `Checkout API HTTP 200 in ${apiTtfbMs} ms (${offersCount} offers).` : `Checkout API HTTP 200 in ${apiTtfbMs} ms.`;
          } catch {
            apiMessage = `Checkout API HTTP 200 in ${apiTtfbMs} ms.`;
          }
        } else {
          apiMessage = `Checkout API returned HTTP ${apiStatus} (shell returned HTTP ${httpStatus}).`;
        }
      } catch (err) {
        apiTtfbMs = Math.max(1, Date.now() - apiStarted);
        apiMessage = `Checkout API failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 120)}`;
      }
      telemetry.checkoutApiStatus = apiStatus;
      telemetry.checkoutApiTtfbMs = apiTtfbMs;
      checks.push({
        code: "checkout_api",
        verdict: apiOk ? "pass" : "fail",
        severity: "critical",
        message: apiMessage,
      });
      if (apiTtfbMs > 1800) {
        checks.push({ code: "slow_ttfb", verdict: "warn", severity: "warning", message: `Slow checkout API response (${apiTtfbMs} ms).` });
      }
      const hasFail = checks.some((c) => c.verdict === "fail");
      const hasWarn = checks.some((c) => c.verdict === "warn");
      return {
        verdict: hasFail ? "fail" : hasWarn ? "warn" : "pass",
        httpStatus: apiOk ? httpStatus : apiStatus || httpStatus,
        ttfbMs,
        cacheStatus,
        finalUrl,
        checkoutLinks: [],
        tracking: { gtm: false, metaPixel: false, plausible: false, zenithTrack: false, campaignState: null },
        telemetry,
        checks,
        errorText: hasFail ? apiMessage : null,
      };
    }

    if (args.kind === "health_endpoint") {
      let okJson = false;
      try {
        const parsed = JSON.parse(body) as { ok?: boolean; status?: string };
        const healthy = /^(ok|healthy)$/i.test(parsed.status || "");
        okJson = httpStatus === 200 && (parsed.ok === true || (parsed.ok == null && healthy)) &&
          (parsed.status == null || healthy);
      } catch {}
      checks.push({
        code: "health_json",
        verdict: !okJson ? "fail" : checks.some(c => c.verdict === "warn") ? "warn" : "pass",
        severity: "critical",
        message: okJson ? "Site health endpoint reported healthy." : "Site health endpoint reported unhealthy.",
      });
      return {
        verdict: okJson ? "pass" : "fail",
        httpStatus,
        ttfbMs,
        cacheStatus,
        finalUrl,
        checkoutLinks: [],
        tracking: { gtm: false, metaPixel: false, plausible: false, zenithTrack: false, campaignState: null },
        telemetry,
        checks,
        errorText: okJson ? null : "Health endpoint failed",
      };
    }

    const isHtml = ct.includes("text/html") || ct.includes("application/xhtml+xml");
    if (args.kind === "landing_page" && httpStatus < 400 && (!isHtml || !body.trim())) {
      checks.push({ code: "missing_html", verdict: "fail", severity: "critical", message: "Landing page returned no HTML." });
    } else if (isHtml) {
      const signals = inspectHtmlSignals(body, args.source, finalUrl, args.checkoutHosts);
      if (signals.soft404) {
        checks.push({ code: "soft_404", verdict: "fail", severity: "critical", message: "Page returned HTTP 200 but title says 404 Not Found." });
      }
      if (ttfbMs > 1800) {
        checks.push({ code: "slow_ttfb", verdict: "warn", severity: "warning", message: `Slow response time (${ttfbMs} ms).` });
      }
      if (args.kind === "landing_page") {
        const anyTracking = signals.tracking.gtm || signals.tracking.metaPixel || signals.tracking.plausible || signals.tracking.zenithTrack;
        checks.push({
          code: "tracking_tags",
          verdict: anyTracking ? "pass" : "warn",
          severity: "warning",
          message: anyTracking
            ? `Markup tags present (${[signals.tracking.gtm ? "GTM" : "", signals.tracking.metaPixel ? "Meta" : "", signals.tracking.plausible ? "Plausible" : "", signals.tracking.zenithTrack ? "zenith-track.js" : ""].filter(Boolean).join(", ")}). Browser receipt not yet verified.`
            : "No GTM, Meta Pixel, Plausible, or zenith-track.js script detected in page HTML.",
        });
        if (args.campaignSlug && signals.expiredStateMarker) {
          checks.push({
            code: "campaign_state_mismatch",
            verdict: "fail",
            severity: "critical",
            message: `Active campaign page (${args.campaignSlug}) still carries expired or inactive state marker (${signals.tracking.campaignState}).`,
          });
        }
        if (args.campaignSlug && signals.checkoutLinks.length === 0) {
          checks.push({ code: "missing_checkout_cta", verdict: "warn", severity: "warning", message: `Active campaign page (${args.campaignSlug}) had no checkout links in initial HTML.` });
        }
      }
      if (args.knownCheckoutPaths.size > 0 && signals.checkoutLinks.length > 0) {
        const unmatched: string[] = [];
        for (const link of signals.checkoutLinks) {
          try {
            const p = new URL(link).pathname.replace(/\/+$/, "").toLowerCase();
            if (p && p !== "/" && !args.knownCheckoutPaths.has(p)) {
              const slugPart = p.split("/").pop() || "";
              if (slugPart && !args.knownCheckoutPaths.has(slugPart)) unmatched.push(link);
            }
          } catch {}
        }
        const matchedCount = signals.checkoutLinks.length - unmatched.length;
        if (unmatched.length > 0) {
          checks.push({
            code: "checkout_link_mismatch",
            verdict: "warn",
            severity: "warning",
            message: `${matchedCount} of ${signals.checkoutLinks.length} checkout buttons matched synced inventory (${unmatched.length} unmatched: ${unmatched[0].slice(0, 70)}).`,
          });
        } else if (signals.checkoutLinks.length > 0) {
          checks.push({
            code: "checkout_links_ok",
            verdict: "pass",
            severity: "warning",
            message: `All ${signals.checkoutLinks.length} checkout button(s) matched synced inventory.`,
          });
        }
      }
      const hasFail = checks.some((c) => c.verdict === "fail");
      const hasWarn = checks.some((c) => c.verdict === "warn");
      return {
        verdict: hasFail ? "fail" : hasWarn ? "warn" : "pass",
        httpStatus,
        ttfbMs,
        cacheStatus,
        finalUrl,
        checkoutLinks: signals.checkoutLinks,
        tracking: signals.tracking,
        telemetry,
        checks,
        errorText: hasFail ? checks.find((c) => c.verdict === "fail")?.message || "Check failed" : null,
      };
    }

    const failure = checks.find(c => c.verdict === "fail");
    return {
      verdict: failure ? "fail" : checks.some(c => c.verdict === "warn") ? "warn" : "pass",
      httpStatus,
      ttfbMs,
      cacheStatus,
      finalUrl,
      checkoutLinks: [],
      tracking: { gtm: false, metaPixel: false, plausible: false, zenithTrack: false, campaignState: null },
      telemetry,
      checks,
      errorText: failure?.message || null,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    checks.push({ code: "fetch_error", verdict: "fail", severity: "critical", message: `Probe failed: ${msg.slice(0, 180)}` });
    return {
      verdict: "fail",
      httpStatus: 0,
      ttfbMs: Math.max(1, Date.now() - started),
      cacheStatus: "",
      finalUrl,
      checkoutLinks: [],
      tracking: { gtm: false, metaPixel: false, plausible: false, zenithTrack: false, campaignState: null },
      telemetry,
      checks,
      errorText: msg.slice(0, 220),
    };
  }
}
