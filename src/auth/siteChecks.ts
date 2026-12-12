import type { WatchdogRpc } from "../mcp/tools/siteHealth.js";
import type { BrowserReport, CheckoutExpectation, ReviewDecision } from "../watchdog/types.js";
import { checkoutKey, safeCheckout } from "../watchdog/evidence.js";
import { formatPhTime } from "../shared/timePh.js";

const landingOrigins = new Set(["https://promo.tryzenith.ph", "https://lp.tryzenith.ph"]);
const checkoutOrigin = "https://ck.tryzenith.ph";
const checkoutAssetOrigins = new Set([checkoutOrigin, "https://assets.amaregroup.ph"]);

export function inspectOffer(text: string, expected: CheckoutExpectation) {
  const visible = text.replace(/\s+/g, " ").toLowerCase();
  const payable = visible.replace(/(?:original price|save|shipping)\s*:?\s*(?:₱|php)\s*[\d,.]+/gi, "")
    .replace(/(?:₱|php)\s*[\d,.]+\s*(?:off|shipping)\b/gi, "");
  const bundle = visible.match(/\bbuy\s+(\d+)\s+get\s+(\d+)\s+(?:free|\d+%\s+off)\b/i);
  const prices = [...payable.matchAll(/(?:₱|php)\s*([\d,]+(?:\.\d{1,2})?)(?![\d.])/gi)];
  const quantities = [
    ...visible.matchAll(/(?:qty|quantity)\s*[:x]?\s*(\d+)\b|\b(\d+)\s*(?:pcs?|pieces?|bottles?|jars?|packs?|x)\b/gi),
  ];
  return {
    offerVisible: visible.includes(expected.offer.toLowerCase()),
    priceVisible: prices.some((m) => Number(m[1].replaceAll(",", "")) === expected.price),
    quantityVisible: bundle
      ? Number(bundle[1]) + Number(bundle[2]) === expected.quantity
      : quantities.some((m) => Number(m[1] || m[2]) === expected.quantity),
  };
}

async function visit(
  binding: Fetcher,
  source: string,
  destination: string,
  expected: CheckoutExpectation,
  device: BrowserReport["device"],
  progress: { step: string },
) {
  const checkout = safeCheckout(destination);
  const landing = new URL(source);
  if (!checkout || !landingOrigins.has(landing.origin) || landing.username || landing.password)
    throw new Error("Invalid monitored route");
  const { launch } = await import("@cloudflare/playwright");
  const browser = await launch(binding as never);
  try {
    const mobile = device === "mobile";
    progress.step = "preparing a clean test browser";
    const context = await browser.newContext({
      viewport: mobile ? { width: 375, height: 812 } : { width: 1280, height: 800 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: "block",
    });
    const checkoutPaths = new Set([
      "/api/v1/pages" + checkout.pathname.replace(/\/$/, ""),
      "/api/v1/brand/hydrate",
      "/api/locations/provinces",
    ]);
    let trackingRequest = false;
    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (/^(?:[\w-]+\.)*(?:google-analytics\.com|facebook\.com|plausible\.io)$/.test(url.hostname) ||
          (url.origin === checkoutOrigin && url.pathname === "/_t/e")) trackingRequest = true;
      const dataRequest = req.resourceType() === "xhr" || req.resourceType() === "fetch";
      if (dataRequest && url.origin === "https://api.amaregroup.ph" && checkoutPaths.has(url.pathname) &&
          !url.search && !url.username && !url.password && req.method() === "GET" &&
          new URL(req.frame().url()).origin === checkoutOrigin) {
        return route.continue();
      }
      const allowed = url.origin === landing.origin || checkoutAssetOrigins.has(url.origin);
      const passive = ["document", "stylesheet", "image", "font", "script"].includes(req.resourceType());
      if (req.method() !== "GET" || !allowed || !passive) return route.abort();
      if (req.isNavigationRequest() && url.href !== landing.href && url.href !== checkout.href) return route.abort();
      return route.continue();
    });
    const page = await context.newPage();
    const start = Date.now();
    progress.step = "loading the monitored landing page";
    const entry = await page.goto(landing.href, { waitUntil: "domcontentloaded", timeout: 15000 });
    if (!entry?.ok() || page.url() !== landing.href) throw new Error("Landing page unavailable");
    const pageMs = Date.now() - start;
    progress.step = "finding a visible link for the selected offer";
    const present = await page.evaluate((target) => {
      return Array.from(document.querySelectorAll("a[href], [data-checkout-url], [data-url], form[action]")).some(
        (el) => {
          if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden") return false;
          return ["href", "data-checkout-url", "data-url", "action"].some((key) => {
            const raw = el.getAttribute(key);
            if (!raw) return false;
            try {
              const url = new URL(raw, document.baseURI);
              url.hash = "";
              for (const name of ["utm_id", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "gclid"]) {
                url.searchParams.delete(name);
              }
              return url.href === target;
            } catch {
              return false;
            }
          });
        },
      );
    }, checkout.href);
    if (!present) throw new Error("Link missing");
    progress.step = "opening the checkout destination";
    const response = await page.goto(checkout.href, { waitUntil: "domcontentloaded", timeout: 15000 });
    progress.step = "reading the selected offer";
    const phone = page.locator('input#phone:visible, input[type="tel"]:visible, input[autocomplete="tel"]:visible, input[name*="phone" i]:visible');
    const formVisible = await phone.first().waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);
    const visible = await page.evaluate(() => {
      const choices = Array.from(document.querySelectorAll<HTMLElement>('[aria-checked="true"], [aria-selected="true"], .cursor-pointer'));
      const selected = choices.filter(el => el.getClientRects().length && (
        el.matches('[aria-checked="true"], [aria-selected="true"]') || /^selected\b/i.test(el.innerText.trim())
      ) && /₱|PHP/i.test(el.innerText));
      return selected.length === 1 ? selected[0].innerText : "";
    });
    const report: BrowserReport = {
      device,
      expected,
      checkedPh: formatPhTime(Date.now()) || "",
      pageMs,
      checkoutPath: checkout.pathname,
      linkKey: await checkoutKey(checkout.href),
      status: response?.status() ?? null,
      formVisible,
      redirected: page.url() !== checkout.href || Boolean(response?.request().redirectedFrom()),
      trackingRequest,
      ...inspectOffer(visible, expected),
    };
    return report;
  } finally {
    await browser.close().catch(() => {});
  }
}

const decisions = new Set<ReviewDecision>(["hold", "approved", "switched", "verified"]);

export async function siteCheckRequest(
  request: Request,
  watchdog: WatchdogRpc,
  binding: Fetcher | undefined,
  user: { email: string; role: string },
) {
  const url = new URL(request.url);
  const respond = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
  if (request.method === "GET") {
    if (url.searchParams.has("incidents")) {
      const offset = Number(url.searchParams.get("offset") || 0);
      if (!Number.isSafeInteger(offset) || offset < 0) return respond({ error: "Invalid page" }, 400);
      return respond(await watchdog.listIncidents(url.searchParams.get("incidents") === "resolved", offset));
    }
    const page = await watchdog.pageEvidence(url.searchParams.get("target") || "");
    return page ? respond(page) : respond({ error: "No checks recorded yet" }, 404);
  }
  if (request.method !== "POST" || !request.headers.get("Content-Type")?.includes("application/json"))
    return respond({ error: "Invalid request" }, 400);
  const data = await request.json<Record<string, unknown>>().catch(() => null);
  if (!data || typeof data.id !== "string" || !data.id.trim()) return respond({ error: "Select a record first" }, 400);
  const { id, action } = data;
  if (action === "claim" || action === "escalate") {
    return respond({ error: "Incident status comes from automatic checks." }, 405);
  }
  if (user.role !== "admin") return respond({ error: "Admin access required" }, 403);
  if (decisions.has(action as ReviewDecision)) {
    const evidence = String(data.evidence || "").trim();
    if (evidence.length < 12 || evidence.length > 500 || !Number.isSafeInteger(data.previousId))
      return respond({ error: "Include the review reference and outcome" }, 400);
    const result = await watchdog.migrationReview(
      id,
      action as ReviewDecision,
      evidence,
      user.email,
      Number(data.previousId),
    );
    return result.ok
      ? respond(result)
      : respond({ error: "Review blocked. Refresh and check both devices, page checks and previous decision." }, 409);
  }
  if (action !== "browser") return respond({ error: "Unknown action" }, 400);
  if (!binding) return respond({ error: "Browser checks are unavailable" }, 503);
  const expected: CheckoutExpectation = {
    offer: String(data.offer || "").trim(),
    quantity: Number(data.quantity),
    price: Number(data.price),
    currency: "PHP",
  };
  const device = data.device;
  if (
    (device !== "mobile" && device !== "desktop") ||
    !Number.isInteger(data.index) ||
    expected.offer.length < 2 ||
    expected.offer.length > 100 ||
    !Number.isSafeInteger(expected.quantity) ||
    expected.quantity < 1 ||
    !Number.isFinite(expected.price) ||
    expected.price <= 0
  ) {
    return respond({ error: "Enter the approved offer, quantity and peso price." }, 400);
  }
  const route = await watchdog.checkoutRoute(id, Number(data.index));
  if (!route) return respond({ error: "Recheck this page and its checkout inventory first." }, 409);
  const progress = { step: "starting the test browser" };
  try {
    const report = await visit(binding, route.url, route.checkout, expected, device, progress);
    progress.step = "saving the result";
    await watchdog.saveBrowserCheck(id, report);
    return respond(report);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const reason = message.match(/net::ERR_[A-Z_]+|Timeout|Link missing|Landing page unavailable|Target closed|Invalid monitored route|[A-Za-z_]+ is not defined/)?.[0];
    return respond(
      { error: `Check stopped while ${progress.step}. ${reason || "Try again or inspect the page."}` },
      502,
    );
  }
}
