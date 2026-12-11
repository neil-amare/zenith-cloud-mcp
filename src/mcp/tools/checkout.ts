import { z } from "zod";
import type { CheckoutConnector } from "../../connectors/checkout.js";
import type { ToolRegistrar } from "./registrar.js";

export function registerCheckoutTools(reg: ToolRegistrar, checkout: CheckoutConnector) {
  reg("checkout_status", "checkout", "Check Checkout Admin cloud connection and cached snapshot status. Show times to the user in Philippine time (*PH).", {}, () => checkout.status(), true);
  reg("checkout_overview", "checkout", "Get overview counts of checkout pages, offers, and split tests.", {
    refresh: z.boolean().optional(),
  }, ({ refresh }) => checkout.overview(Boolean(refresh)), true);
  reg("checkout_list_pages", "checkout", "List Amare Checkout pages (cache or live Browser Run scrape).", {
    refresh: z.boolean().optional(),
    search: z.string().optional(),
  }, ({ refresh, search }) => checkout.listPages(Boolean(refresh), search), true);
  reg("checkout_list_templates", "checkout", "List available Amare Checkout page templates.", {}, () =>
    checkout.runInBrowser(async (page, base, brand) => {
      await page.goto(`${base}/admin/brand/${brand}/pages/list`, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await page.waitForTimeout(1500);
      await page.locator("button:has-text('New checkout page'), a:has-text('New checkout page')").first().click({ timeout: 15_000 });
      await page.waitForTimeout(2000);
      const modal = page.locator(".fi-modal-content, [role='dialog']").first();
      const templates = await modal.evaluate((el) => {
        const sel = el.querySelector("select");
        if (sel) {
          return Array.from(sel.options)
            .map((o) => (o.textContent || "").replace(/\s+/g, " ").trim())
            .filter((t) => t && !/^select an option$/i.test(t));
        }
        return [];
      });
      let list = templates;
      if (list.length === 0) {
        const trigger = modal.locator(".fi-select-input, [x-ref='button'], button:has-text('Select an option')").first();
        if ((await trigger.count()) > 0) {
          await trigger.click();
          await page.waitForTimeout(1000);
          list = (await page.locator("[role='option']").allTextContents()).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
        }
      }
      await page.keyboard.press("Escape").catch(() => {});
      return { templates: [...new Set(list)] };
    }), true);
  reg("checkout_list_offers", "checkout", "List Amare Checkout offers.", {
    refresh: z.boolean().optional(),
    search: z.string().optional(),
  }, ({ refresh, search }) => checkout.listOffers(Boolean(refresh), search), true);
  reg("checkout_list_split_tests", "checkout", "List Amare Checkout split tests.", {
    refresh: z.boolean().optional(),
  }, ({ refresh }) => checkout.listSplitTests(Boolean(refresh)), true);
  reg("checkout_page_detail", "checkout", "Open a specific checkout page workspace and read live buttons, offers, and fields.", {
    path: z.string(),
  }, ({ path }) => checkout.pageDetail(path), true);
  reg("checkout_offer_detail", "checkout", "Open a specific checkout offer workspace and read title, price, compare-at, image, and copy.", {
    offer: z.string(),
  }, async ({ offer }) => {
    const offers = await checkout.listOffers(false, offer);
    const hit = offers.rows.find((r) => JSON.stringify(r).toLowerCase().includes(offer.toLowerCase()));
    if (!hit?._href) return { found: false, offer };
    return checkout.browserAction({
      steps: [
        { action: "goto", value: hit._href },
        { action: "wait", ms: 1200 },
        { action: "text" },
      ],
    });
  }, true);
  reg("checkout_toggle_page_status", "checkout", "Switch a checkout page Go Live or Switch Off on Cloudflare Browser Run.", {
    path: z.string(),
    action: z.enum(["go_live", "switch_off"]),
  }, async ({ path, action }) => {
    const detail = await checkout.pageDetail(path);
    if (!detail.found || !detail.row?._href) return { ok: false, error: `Checkout page not found: ${path}` };
    const btnSel = action === "go_live"
      ? 'button:has-text("Go Live"), button:has-text("Publish")'
      : 'button:has-text("Switch Off"), button:has-text("Unpublish"), button:has-text("Draft")';
    return checkout.browserAction({
      steps: [
        { action: "goto", value: detail.row._href },
        { action: "wait", ms: 1000 },
        { action: "click", selector: btnSel },
        { action: "wait", ms: 1200 },
        { action: "text" },
      ],
    });
  });
  reg("checkout_browser_action", "checkout", "Drive any authenticated human-like UI action in Amare Checkout Admin on Cloudflare Browser Run (create/copy/edit pages, offers, images, split tests, anything in the admin UI).", {
    urlPath: z.string().optional(),
    steps: z.array(z.object({
      action: z.enum(["goto", "click", "fill", "select", "wait", "press", "text", "eval"]),
      selector: z.string().optional(),
      value: z.string().optional(),
      ms: z.number().int().optional(),
      script: z.string().optional(),
    })),
  }, (a) => checkout.browserAction(a));
}

