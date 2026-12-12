import { z } from "zod";
import type { WordPressConnector } from "../../connectors/wordpress.js";
import type { ZenithCmsConnector } from "../../connectors/zenithCms.js";
import { HUMAN_UA, humanPause } from "../../shared/human.js";
import type { ToolRegistrar } from "./registrar.js";

export function registerWordPressAndCmsTools(
  reg: ToolRegistrar,
  wp: WordPressConnector,
  cms: ZenithCmsConnector,
  browserBinding?: Fetcher,
) {
  // ===== WORDPRESS FULL CRUD =====
  reg("wordpress_status", "wordpress", "Check WordPress site status, REST namespaces, and auth verification. Show times to the user in Philippine time (*PH).", {}, () => wp.status(), true);
  reg("wordpress_list_types", "wordpress", "List WordPress content types.", {}, () => wp.listTypes(), true);
  reg("wordpress_list_taxonomies", "wordpress", "List WordPress taxonomies.", {}, () => wp.listTaxonomies(), true);
  reg("wordpress_list_terms", "wordpress", "List terms in a WordPress taxonomy.", {
    taxonomy: z.string(),
    search: z.string().optional(),
    slug: z.string().optional(),
    page: z.number().int().optional(),
    perPage: z.number().int().optional(),
  }, (a) => wp.listTerms(a), true);
  reg("wordpress_list_content", "wordpress", "List WordPress posts, pages, or custom post types.", {
    type: z.string().optional(),
    search: z.string().optional(),
    slug: z.string().optional(),
    status: z.string().optional(),
    page: z.number().int().optional(),
    perPage: z.number().int().optional(),
  }, (a) => wp.listContent(a), true);
  reg("wordpress_list_all_pages", "wordpress", "Paginate through ALL WordPress pages (walks every page until complete).", {
    type: z.string().optional(),
    status: z.string().optional(),
  }, async ({ type, status }) => {
    const first = await wp.listContent({ type: type || "pages", status, page: 1, perPage: 100 });
    const all = [...first.items];
    for (let p = 2; p <= Math.min(first.totalPages, 20); p++) {
      const next = await wp.listContent({ type: type || "pages", status, page: p, perPage: 100 });
      all.push(...next.items);
    }
    return { total: first.total, totalPages: first.totalPages, fetched: all.length, complete: all.length >= first.total, items: all };
  }, true);
  reg("wordpress_get_content", "wordpress", "Get a WordPress page/post by id or slug.", {
    type: z.string().optional(),
    id: z.number().int().optional(),
    slug: z.string().optional(),
    context: z.enum(["view", "edit"]).optional(),
    maxContentChars: z.number().int().optional(),
  }, (a) => wp.getContent(a), true);
  reg("wordpress_create_content", "wordpress", "Create any WordPress page, post, or custom type item.", {
    type: z.string().optional(),
    payload: z.record(z.string(), z.unknown()),
  }, (a) => wp.createContent(a));
  reg("wordpress_update_content", "wordpress", "Update any WordPress page, post, or custom type item by id.", {
    type: z.string().optional(),
    id: z.number().int(),
    payload: z.record(z.string(), z.unknown()),
  }, (a) => wp.updateContent(a));
  reg("wordpress_delete_content", "wordpress", "Trash or permanently delete a WordPress page, post, or item.", {
    type: z.string().optional(),
    id: z.number().int(),
    force: z.boolean().optional(),
  }, (a) => wp.deleteContent(a));
  reg("wordpress_list_media", "wordpress", "List WordPress media items.", {
    search: z.string().optional(),
    mediaType: z.string().optional(),
    page: z.number().int().optional(),
    perPage: z.number().int().optional(),
  }, (a) => wp.listMedia(a), true);
  reg("wordpress_get_media", "wordpress", "Get one WordPress media item by id.", { id: z.number().int() }, ({ id }) => wp.restRequest({ method: "GET", path: `/wp/v2/media/${id}` }), true);
  reg("wordpress_delete_media", "wordpress", "Delete a WordPress media item by id.", { id: z.number().int(), force: z.boolean().optional() }, ({ id, force }) => wp.restRequest({ method: "DELETE", path: `/wp/v2/media/${id}`, params: force !== false ? { force: true } : undefined }));
  reg("wordpress_upload_media", "wordpress", "Upload an image/file from URL into the WordPress media library.", {
    imageUrl: z.string().url(),
    filename: z.string(),
    altText: z.string().optional(),
    title: z.string().optional(),
  }, (a) => wp.uploadMediaFromUrl(a));
  reg("wordpress_search", "wordpress", "Search WordPress content.", {
    query: z.string(),
    subtype: z.string().optional(),
    page: z.number().int().optional(),
    perPage: z.number().int().optional(),
  }, (a) => wp.search(a), true);
  reg("wordpress_rest_routes", "wordpress", "List WordPress REST routes (optionally filtered by namespace).", {
    namespace: z.string().optional(),
  }, ({ namespace }) => wp.restRoutes(namespace), true);
  reg("wordpress_rest_request", "wordpress", "Full-access WordPress REST request (GET, POST, PUT, PATCH, DELETE) to any /wp-json route.", {
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
    path: z.string(),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    body: z.unknown().optional(),
  }, (a) => wp.restRequest(a));

  // ===== ZENITH CMS (EMDASH FULL PROXY) =====
  reg("cms_status", "zenith_cms", "Check Zenith CMS remote MCP connection and tool counts. Show times to the user in Philippine time (*PH).", {}, () => cms.status(), true);
  reg("cms_list_tools", "zenith_cms", "List tools advertised by Zenith CMS (compact names+descriptions by default; pass search or includeSchema:true for full schemas).", {
    search: z.string().optional(),
    includeSchema: z.boolean().optional(),
  }, async ({ search, includeSchema }) => {
    const raw = (await cms.rpc("tools/list")) as { result?: { tools?: Array<{ name: string; description?: string; inputSchema?: unknown }> } };
    let list = raw.result?.tools || [];
    if (search) {
      const q = search.toLowerCase();
      list = list.filter((t) => t.name.toLowerCase().includes(q) || (t.description || "").toLowerCase().includes(q));
    }
    if (includeSchema) return { count: list.length, tools: list };
    return {
      count: list.length,
      tools: list.map((t) => ({ name: t.name, desc: (t.description || "").slice(0, 120) })),
    };
  }, true);
  reg("cms_call_tool", "zenith_cms", "Call any tool on the Zenith CMS EmDash MCP server (all 183 tools, full CRUD).", {
    name: z.string(),
    arguments: z.record(z.string(), z.unknown()).optional(),
  }, ({ name, arguments: toolArgs }) => cms.rpc("tools/call", { name, arguments: toolArgs || {} }));

  // ===== UNIVERSAL CLOUD BROWSER RUNNER (ANY SITE, HUMAN-LIKE) =====
  reg("cloud_browser_run", "browser", "Open any URL in Cloudflare Browser Run with human-like pacing, click/fill/extract/eval, and return page text, links, and metadata.", {
    url: z.string().url(),
    steps: z.array(z.object({
      action: z.enum(["goto", "click", "fill", "select", "wait", "press", "text", "eval"]),
      selector: z.string().optional(),
      value: z.string().optional(),
      ms: z.number().int().optional(),
      script: z.string().optional(),
    })).optional(),
  }, async ({ url, steps }) => {
    if (!browserBinding) throw new Error("Browser Run binding unavailable");
    const { launch } = await import("@cloudflare/playwright");
    const browser = await launch(browserBinding as never);
    try {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, userAgent: HUMAN_UA, locale: "en-US" });
      const page = await ctx.newPage();
      const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await humanPause(700, 1200);
      const stepResults: unknown[] = [];
      for (const s of steps || []) {
        if (s.action === "goto" && s.value) { await page.goto(s.value, { waitUntil: "domcontentloaded", timeout: 25_000 }); stepResults.push({ action: "goto", url: page.url() }); }
        else if (s.action === "click" && s.selector) { await humanPause(150, 400); await page.locator(s.selector).first().click({ timeout: 15_000 }); await humanPause(500, 900); stepResults.push({ action: "click", url: page.url() }); }
        else if (s.action === "fill" && s.selector) { await humanPause(150, 350); await page.locator(s.selector).first().fill(s.value ?? "", { timeout: 15_000 }); stepResults.push({ action: "fill" }); }
        else if (s.action === "select" && s.selector && s.value !== undefined) { await page.locator(s.selector).first().selectOption(s.value, { timeout: 15_000 }); stepResults.push({ action: "select" }); }
        else if (s.action === "press" && s.selector && s.value) { await page.locator(s.selector).first().press(s.value, { timeout: 15_000 }); stepResults.push({ action: "press" }); }
        else if (s.action === "wait") { await humanPause(s.ms ?? 1000, (s.ms ?? 1000) + 300); stepResults.push({ action: "wait" }); }
        else if (s.action === "text") { const t = s.selector ? await page.locator(s.selector).first().innerText({ timeout: 10_000 }) : await page.evaluate(() => (document.body?.innerText || "").slice(0, 8000)); stepResults.push({ action: "text", text: t }); }
        else if (s.action === "eval" && s.script) { const v = await page.evaluate((code) => new Function(code)(), s.script); stepResults.push({ action: "eval", result: v }); }
      }
      const snapshot = await page.evaluate(() => ({
        url: location.href,
        title: document.title,
        text: (document.body?.innerText || "").slice(0, 6000),
      }));
      return { status: resp?.status() ?? null, ...snapshot, stepResults };
    } finally {
      await browser.close().catch(() => {});
    }
  });
}

