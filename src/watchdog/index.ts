import { WorkerEntrypoint } from "cloudflare:workers";
import { formatPhTime, formatRelativeAge } from "../shared/timePh.js";
import { safeJsonParse, shortStableHash } from "../shared/intelligence.js";
import { runHttpProbe, type LiveProbeOutput } from "./probe.js";
import type {
  MigrationPairView,
  MigrationStage,
  ProbeCheckItem,
  ProbeVerdict,
  SiteHealthSummary,
  WatchdogIncidentView,
  WatchdogQueueMsg,
  WatchdogTargetHealthView,
  WatchdogTargetRow,
} from "./types.js";

export interface WatchdogEnv {
  BRAND_NAME?: string;
  CMS_ORIGIN?: string;
  WP_ORIGIN?: string;
  CHECKOUT_HOSTS?: string;
  HEALTH_DB: D1Database;
  SYNC_DB: D1Database;
  WATCH_HTTP: Queue<WatchdogQueueMsg>;
}

function parseCheckoutHosts(raw: string | undefined): Set<string> {
  const out = new Set<string>(["ck.tryzenith.ph", "app.amaregroup.ph", "checkout.tryzenith.ph"]);
  for (const part of String(raw || "").split(",")) {
    const clean = part.trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function normalizeSlug(raw: string): string {
  return raw.trim().toLowerCase().replace(/^\/+|\/+$/g, "");
}

async function loadKnownCheckoutPaths(syncDb: D1Database): Promise<Set<string>> {
  const out = new Set<string>();
  const snap = await syncDb
    .prepare("SELECT payload_json FROM source_snapshots WHERE kind IN ('checkout_state', 'checkout_overview') ORDER BY updated_at DESC LIMIT 1")
    .first<{ payload_json: string }>()
    .catch(() => null);
  if (!snap?.payload_json) return out;
  const parsed = safeJsonParse<{ pages?: Array<Record<string, string>>; offers?: Array<Record<string, string>> }>(snap.payload_json, {}).value;
  for (const row of [...(parsed.pages || []), ...(parsed.offers || [])]) {
    for (const val of Object.values(row || {})) {
      const s = String(val || "").trim();
      if (!s) continue;
      if (/^https?:\/\//i.test(s)) {
        try {
          const p = new URL(s).pathname.replace(/\/+$/, "").toLowerCase();
          if (p && p !== "/") {
            out.add(p);
            const tail = p.split("/").pop();
            if (tail) out.add(tail);
          }
        } catch {}
      } else {
        // Extract embedded checkout paths like "/checkout-cream1-300off" from table cells
        const pathMatches = s.matchAll(/(?:^|\s|·)(\/[a-z0-9][a-z0-9._-]{2,80})/gi);
        for (const m of pathMatches) {
          const p = m[1].replace(/\/+$/, "").toLowerCase();
          out.add(p);
          out.add(p.slice(1));
        }
        if (/^[a-z0-9][a-z0-9_-]{2,80}$/i.test(s)) {
          out.add(s.toLowerCase());
        }
      }
    }
  }
  return out;
}

async function syncInventoryFromSyncDb(env: WatchdogEnv): Promise<{ targetsUpserted: number; pairsUpserted: number }> {
  const nowMs = Date.now();
  const cmsOrigin = (env.CMS_ORIGIN || "https://promo.tryzenith.ph").replace(/\/+$/, "");
  const wpOrigin = (env.WP_ORIGIN || "https://lp.tryzenith.ph").replace(/\/+$/, "");

  const [cmsSnapRow, wpSnapRow] = await Promise.all([
    env.SYNC_DB.prepare("SELECT payload_json FROM source_snapshots WHERE kind = 'cms_summary'").first<{ payload_json: string }>().catch(() => null),
    env.SYNC_DB.prepare("SELECT payload_json FROM source_snapshots WHERE kind = 'wordpress_pages'").first<{ payload_json: string }>().catch(() => null),
  ]);

  const cmsPayload = safeJsonParse<{
    activeCampaigns?: Array<{ slug?: string; landingPage?: string | null; status?: string; endAt?: string | null }>;
    draftCampaignsInWindow?: Array<{ slug?: string; landingPage?: string | null }>;
    recentPages?: Array<{ id?: string; slug?: string; status?: string }>;
    publishedPagesList?: Array<{ id?: string; slug?: string; title?: string }>;
  }>(cmsSnapRow?.payload_json, {}).value;

  const wpPages = safeJsonParse<Array<{ id?: number; slug?: string; title?: string; status?: string; modified?: string }>>(wpSnapRow?.payload_json, []).value;

  const activeCampaignByLp = new Map<string, string>();
  for (const c of cmsPayload.activeCampaigns || []) {
    const lp = normalizeSlug(String(c.landingPage || ""));
    if (lp && c.slug) activeCampaignByLp.set(lp, String(c.slug));
  }

  const desired: Array<{
    targetId: string;
    source: string;
    sourceRef: string;
    slug: string;
    title: string;
    url: string;
    kind: string;
    priority: number;
    intervalS: number;
    campaignSlug: string | null;
  }> = [];

  // Core platform health endpoints (priority 1, every 5 min)
  desired.push({
    targetId: "cms:health",
    source: "cms",
    sourceRef: "_zs/health",
    slug: "_zs/health",
    title: "Zenith CMS Edge Health",
    url: `${cmsOrigin}/_zs/health`,
    kind: "health_endpoint",
    priority: 1,
    intervalS: 300,
    campaignSlug: null,
  });

  const cmsBySlug = new Map<string, { targetId: string; url: string; title: string }>();
  const seenCmsSlugs = new Set<string>();
  // Include active campaign landing pages first (priority 5, every 5 min)
  for (const [lpSlug, campSlug] of activeCampaignByLp.entries()) {
    if (!lpSlug || seenCmsSlugs.has(lpSlug)) continue;
    seenCmsSlugs.add(lpSlug);
    const url = `${cmsOrigin}/${lpSlug}/`;
    const targetId = `cms:${lpSlug}`;
    cmsBySlug.set(lpSlug, { targetId, url, title: lpSlug });
    desired.push({
      targetId,
      source: "cms",
      sourceRef: lpSlug,
      slug: lpSlug,
      title: `${lpSlug} (Active campaign)`,
      url,
      kind: "landing_page",
      priority: 5,
      intervalS: 300,
      campaignSlug: campSlug,
    });
  }

  const cmsPublished = [
    ...(cmsPayload.publishedPagesList || []),
    ...(cmsPayload.recentPages || []).filter((p) => !p.status || p.status === "published"),
  ];
  for (const p of cmsPublished) {
    const slug = normalizeSlug(String(p.slug || ""));
    if (!slug || seenCmsSlugs.has(slug)) continue;
    seenCmsSlugs.add(slug);
    const url = `${cmsOrigin}/${slug}/`;
    const targetId = `cms:${slug}`;
    const cleanTitle = String((p as { title?: string }).title || slug).replace(/[\u2014\u2013]/g, "-").trim() || slug;
    cmsBySlug.set(slug, { targetId, url, title: cleanTitle });
    desired.push({
      targetId,
      source: "cms",
      sourceRef: String(p.id || slug),
      slug,
      title: cleanTitle,
      url,
      kind: "landing_page",
      priority: 20,
      intervalS: 1800,
      campaignSlug: activeCampaignByLp.get(slug) || null,
    });
  }

  // Ensure flagship published lp-1 is always tracked on CMS
  for (const flagship of ["lp-1", "lp-1-8"]) {
    if (!seenCmsSlugs.has(flagship)) {
      seenCmsSlugs.add(flagship);
      const url = `${cmsOrigin}/${flagship}/`;
      const targetId = `cms:${flagship}`;
      cmsBySlug.set(flagship, { targetId, url, title: flagship });
      desired.push({
        targetId,
        source: "cms",
        sourceRef: flagship,
        slug: flagship,
        title: flagship,
        url,
        kind: "landing_page",
        priority: flagship === "lp-1" ? 5 : 15,
        intervalS: flagship === "lp-1" ? 300 : 1800,
        campaignSlug: activeCampaignByLp.get(flagship) || null,
      });
    }
  }

  // Include published WordPress pages (top priority if paired with CMS or lp-1, others every 2h)
  const wpBySlug = new Map<string, { targetId: string; url: string; title: string }>();
  for (const p of wpPages) {
    if (p.status && p.status !== "publish") continue;
    const slug = normalizeSlug(String(p.slug || ""));
    if (!slug) continue;
    const url = `${wpOrigin}/${slug}/`;
    const targetId = `wp:${slug}`;
    const title =
      String(p.title || slug)
        .replace(/<[^>]+>/g, "")
        .replace(/[\u2014\u2013]/g, "-")
        .replace(/&#8211;|&#8212;|&ndash;|&mdash;/gi, "-")
        .trim() || slug;
    wpBySlug.set(slug, { targetId, url, title });
    const isKey = slug === "lp-1" || cmsBySlug.has(slug) || activeCampaignByLp.has(slug);
    desired.push({
      targetId,
      source: "wordpress",
      sourceRef: String(p.id || slug),
      slug,
      title,
      url,
      kind: "landing_page",
      priority: isKey ? 15 : 50,
      intervalS: isKey ? 1800 : 7200,
      campaignSlug: activeCampaignByLp.get(slug) || null,
    });
  }

  const stmts: D1PreparedStatement[] = [];
  for (const t of desired) {
    stmts.push(
      env.HEALTH_DB
        .prepare(
          `INSERT INTO targets (target_id, brand_id, source, source_ref, slug, title, url, kind, priority, interval_s, next_due_ms, enabled, campaign_slug, expected_json, updated_ms)
           VALUES (?1, 'zenith', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, '{}', ?12)
           ON CONFLICT(target_id) DO UPDATE SET
             title = excluded.title,
             url = excluded.url,
             priority = excluded.priority,
             interval_s = excluded.interval_s,
             campaign_slug = excluded.campaign_slug,
             enabled = 1,
             updated_ms = excluded.updated_ms`,
        )
        .bind(t.targetId, t.source, t.sourceRef, t.slug, t.title.slice(0, 160), t.url, t.kind, t.priority, t.intervalS, nowMs, t.campaignSlug, nowMs),
    );
  }
  for (let i = 0; i < stmts.length; i += 50) {
    await env.HEALTH_DB.batch(stmts.slice(i, i + 50));
  }

  // Upsert WordPress -> CMS migration pairs automatically by matching slug
  const pairStmts: D1PreparedStatement[] = [];
  const pairedSlugs = new Set<string>([...cmsBySlug.keys()]);
  for (const slug of pairedSlugs) {
    const cms = cmsBySlug.get(slug);
    const wp = wpBySlug.get(slug);
    if (!cms) continue;
    const stage: MigrationStage = wp ? "mapped" : "cms_only";
    pairStmts.push(
      env.HEALTH_DB
        .prepare(
          `INSERT INTO migration_pairs (pair_id, brand_id, slug, wp_url, cms_url, wp_target_id, cms_target_id, stage, notes, updated_ms)
           VALUES (?1, 'zenith', ?2, ?3, ?4, ?5, ?6, ?7, '', ?8)
           ON CONFLICT(pair_id) DO UPDATE SET
             wp_url = COALESCE(NULLIF(excluded.wp_url, ''), migration_pairs.wp_url),
             cms_url = excluded.cms_url,
             wp_target_id = COALESCE(excluded.wp_target_id, migration_pairs.wp_target_id),
             cms_target_id = excluded.cms_target_id,
             updated_ms = excluded.updated_ms`,
        )
        .bind(`pair:${slug}`, slug, wp?.url || "", cms.url, wp?.targetId || null, cms.targetId, stage, nowMs),
    );
  }
  for (let i = 0; i < pairStmts.length; i += 50) {
    await env.HEALTH_DB.batch(pairStmts.slice(i, i + 50));
  }

  return { targetsUpserted: desired.length, pairsUpserted: pairStmts.length };
}

async function recordProbeOutcome(
  env: WatchdogEnv,
  target: WatchdogTargetRow,
  out: LiveProbeOutput,
): Promise<void> {
  const nowMs = Date.now();
  const prev = await env.HEALTH_DB
    .prepare("SELECT consecutive_failures, consecutive_passes FROM target_health WHERE target_id = ?1")
    .bind(target.target_id)
    .first<{ consecutive_failures: number; consecutive_passes: number }>()
    .catch(() => null);

  const isFail = out.verdict === "fail";
  const isPass = out.verdict === "pass";
  const consFail = isFail ? (prev?.consecutive_failures || 0) + 1 : 0;
  const consPass = isPass ? (prev?.consecutive_passes || 0) + 1 : 0;
  const brokenCheckoutCount = out.checks.filter((c) => c.code === "checkout_link_mismatch" || c.code === "missing_checkout_cta").length;
  const trackingCheck = out.checks.find((c) => c.code === "tracking_tags");
  const trackingOk = trackingCheck ? trackingCheck.verdict === "pass" : true;
  const nextDueMs = nowMs + target.interval_s * 1000;

  const stmts: D1PreparedStatement[] = [
    env.HEALTH_DB
      .prepare(
        `INSERT INTO probe_results (target_id, checked_ms, verdict, http_status, ttfb_ms, cache_status, final_url, checkout_links_json, tracking_json, checks_json, error_text)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
      )
      .bind(
        target.target_id,
        nowMs,
        out.verdict,
        out.httpStatus,
        out.ttfbMs,
        out.cacheStatus,
        out.finalUrl,
        JSON.stringify(out.checkoutLinks),
        JSON.stringify(out.tracking),
        JSON.stringify(out.checks),
        out.errorText,
      ),
    env.HEALTH_DB
      .prepare(
        `INSERT INTO target_health (target_id, checked_ms, verdict, http_status, ttfb_ms, cache_status, consecutive_failures, consecutive_passes, checkout_links_count, broken_checkout_count, tracking_ok, summary_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT(target_id) DO UPDATE SET
           checked_ms = excluded.checked_ms,
           verdict = excluded.verdict,
           http_status = excluded.http_status,
           ttfb_ms = excluded.ttfb_ms,
           cache_status = excluded.cache_status,
           consecutive_failures = excluded.consecutive_failures,
           consecutive_passes = excluded.consecutive_passes,
           checkout_links_count = excluded.checkout_links_count,
           broken_checkout_count = excluded.broken_checkout_count,
           tracking_ok = excluded.tracking_ok,
           summary_json = excluded.summary_json`,
      )
      .bind(
        target.target_id,
        nowMs,
        out.verdict,
        out.httpStatus,
        out.ttfbMs,
        out.cacheStatus,
        consFail,
        consPass,
        out.checkoutLinks.length,
        brokenCheckoutCount,
        trackingOk ? 1 : 0,
        JSON.stringify({ checks: out.checks, tracking: out.tracking, finalUrl: out.finalUrl }),
      ),
    env.HEALTH_DB
      .prepare("UPDATE targets SET next_due_ms = ?1 WHERE target_id = ?2")
      .bind(nextDueMs, target.target_id),
  ];

  // Incident opening / auto-resolution lifecycle
  const failedChecks = out.checks.filter((c) => c.verdict === "fail" || c.verdict === "warn" || c.verdict === "blocked");
  const activeCodes = new Set(failedChecks.map((c) => c.code));
  for (const fc of failedChecks) {
    // Require 2 consecutive failures for critical HTTP outage unless already failing; open immediately on 2nd failure or soft_404
    if (fc.verdict === "fail" && consFail < 2 && fc.code !== "soft_404" && fc.code !== "health_json") continue;
    const fp = shortStableHash(`zenith|${target.target_id}|${fc.code}`);
    stmts.push(
      env.HEALTH_DB
        .prepare(
          `INSERT INTO incidents (incident_id, brand_id, fingerprint, target_id, url, check_code, severity, status, title, detail, opened_ms, last_seen_ms)
           VALUES (?1, 'zenith', ?2, ?3, ?4, ?5, ?6, 'open', ?7, ?8, ?9, ?9)
           ON CONFLICT(brand_id, fingerprint) WHERE resolved_ms IS NULL DO UPDATE SET
             severity = excluded.severity,
             detail = excluded.detail,
             last_seen_ms = excluded.last_seen_ms`,
        )
        .bind(
          `inc_${fp}_${nowMs}`,
          fp,
          target.target_id,
          target.url,
          fc.code,
          fc.severity,
          `${target.title || target.slug}: ${fc.code.replace(/_/g, " ")}`,
          fc.message,
          nowMs,
        ),
    );
  }

  // Auto-resolve open incidents for this target when passing cleanly (never resolve on blocked)
  if (out.verdict !== "blocked") {
    const openIncs = await env.HEALTH_DB
      .prepare("SELECT incident_id, check_code FROM incidents WHERE target_id = ?1 AND resolved_ms IS NULL")
      .bind(target.target_id)
      .all<{ incident_id: string; check_code: string }>()
      .catch(() => ({ results: [] as Array<{ incident_id: string; check_code: string }> }));
    for (const inc of openIncs.results || []) {
      if (!activeCodes.has(inc.check_code) && (consPass >= 1 || out.verdict === "pass")) {
        stmts.push(
          env.HEALTH_DB
            .prepare("UPDATE incidents SET status = 'resolved', resolved_ms = ?1, last_seen_ms = ?1 WHERE incident_id = ?2")
            .bind(nowMs, inc.incident_id),
        );
      }
    }
  }

  await env.HEALTH_DB.batch(stmts);
}

async function refreshMigrationMetrics(env: WatchdogEnv): Promise<void> {
  const nowMs = Date.now();
  const [pairsRes, healthRes] = await Promise.all([
    env.HEALTH_DB.prepare("SELECT pair_id, wp_target_id, cms_target_id, stage FROM migration_pairs WHERE brand_id = 'zenith'").all<{ pair_id: string; wp_target_id: string | null; cms_target_id: string | null; stage: string }>(),
    env.HEALTH_DB.prepare("SELECT target_id, verdict, ttfb_ms, tracking_ok, broken_checkout_count, checkout_links_count FROM target_health").all<{ target_id: string; verdict: string; ttfb_ms: number; tracking_ok: number; broken_checkout_count: number; checkout_links_count: number }>(),
  ]);
  const byId = new Map((healthRes.results || []).map((h) => [h.target_id, h]));
  const stmts: D1PreparedStatement[] = [];
  for (const p of pairsRes.results || []) {
    const wp = p.wp_target_id ? byId.get(p.wp_target_id) : undefined;
    const cms = p.cms_target_id ? byId.get(p.cms_target_id) : undefined;
    if (!wp && !cms) continue;
    const trackingParity = cms ? cms.tracking_ok === 1 : false;
    const checkoutParity = cms ? cms.broken_checkout_count === 0 : false;
    let stage: MigrationStage = (p.stage as MigrationStage) || "mapped";
    if (cms) {
      if (!wp) {
        stage = cms.verdict === "fail" ? "parity_failed" : "cms_only";
      } else if (stage !== "cut_over" && stage !== "verified") {
        if (cms.verdict === "fail") stage = "parity_failed";
        else if (cms.verdict === "pass" && trackingParity && checkoutParity) stage = "ready";
        else stage = "mapped";
      }
    }
    stmts.push(
      env.HEALTH_DB
        .prepare(
          `UPDATE migration_pairs
           SET wp_ttfb_ms = COALESCE(?1, wp_ttfb_ms),
               cms_ttfb_ms = COALESCE(?2, cms_ttfb_ms),
               tracking_parity = ?3,
               checkout_parity = ?4,
               stage = ?5,
               updated_ms = ?6
           WHERE pair_id = ?7`,
        )
        .bind(wp?.ttfb_ms ?? null, cms?.ttfb_ms ?? null, trackingParity ? 1 : 0, checkoutParity ? 1 : 0, stage, nowMs, p.pair_id),
    );
  }
  for (let i = 0; i < stmts.length; i += 50) {
    await env.HEALTH_DB.batch(stmts.slice(i, i + 50));
  }
}

async function buildSiteHealthSummary(env: WatchdogEnv): Promise<SiteHealthSummary> {
  const nowMs = Date.now();
  const [targetsRes, healthRes, incRes, pairsRes] = await Promise.all([
    env.HEALTH_DB.prepare("SELECT * FROM targets WHERE brand_id = 'zenith' AND enabled = 1 ORDER BY priority ASC, slug ASC LIMIT 250").all<WatchdogTargetRow>(),
    env.HEALTH_DB.prepare("SELECT * FROM target_health").all<{
      target_id: string;
      checked_ms: number;
      verdict: ProbeVerdict;
      http_status: number;
      ttfb_ms: number;
      cache_status: string;
      checkout_links_count: number;
      broken_checkout_count: number;
      tracking_ok: number;
      summary_json: string;
    }>(),
    env.HEALTH_DB.prepare("SELECT * FROM incidents WHERE brand_id = 'zenith' AND resolved_ms IS NULL ORDER BY CASE severity WHEN 'critical' THEN 0 ELSE 1 END, last_seen_ms DESC LIMIT 50").all<{
      incident_id: string;
      target_id: string;
      url: string;
      check_code: string;
      severity: "critical" | "warning";
      status: "open" | "acknowledged" | "resolved";
      title: string;
      detail: string;
      opened_ms: number;
      last_seen_ms: number;
      ack_by: string | null;
    }>(),
    env.HEALTH_DB.prepare("SELECT * FROM migration_pairs WHERE brand_id = 'zenith' ORDER BY CASE stage WHEN 'parity_failed' THEN 0 WHEN 'mapped' THEN 1 WHEN 'ready' THEN 2 ELSE 3 END, slug ASC LIMIT 120").all<{
      pair_id: string;
      slug: string;
      wp_url: string;
      cms_url: string;
      wp_ttfb_ms: number | null;
      cms_ttfb_ms: number | null;
      stage: MigrationStage;
      tracking_parity: number;
      checkout_parity: number;
      notes: string;
    }>(),
  ]);

  const healthById = new Map((healthRes.results || []).map((h) => [h.target_id, h]));
  const targets: WatchdogTargetHealthView[] = [];
  let passing = 0;
  let warning = 0;
  let failing = 0;
  let blocked = 0;
  let unchecked = 0;
  let newestCheckedMs = 0;
  const cmsTtfbs: number[] = [];
  const wpTtfbs: number[] = [];
  let cacheHits = 0;
  let cacheEligible = 0;
  let cacheStaleCount = 0;
  let redirectedCount = 0;

  for (const t of targetsRes.results || []) {
    const h = healthById.get(t.target_id);
    const verdict: ProbeVerdict = h?.verdict || "unknown";
    if (!h) unchecked++;
    else if (verdict === "pass") passing++;
    else if (verdict === "warn") warning++;
    else if (verdict === "fail") failing++;
    else if (verdict === "blocked") blocked++;
    else unchecked++;

    if (h) {
      if (h.checked_ms > newestCheckedMs) newestCheckedMs = h.checked_ms;
      if (h.ttfb_ms > 0) {
        if (t.source === "cms") cmsTtfbs.push(h.ttfb_ms);
        else if (t.source === "wordpress") wpTtfbs.push(h.ttfb_ms);
      }
      if (h.cache_status) {
        cacheEligible++;
        if (h.cache_status === "HIT" || h.cache_status === "REVALIDATED") cacheHits++;
        else if (h.cache_status === "STALE") cacheStaleCount++;
      }
    }
    const sumParsed = safeJsonParse<{ checks?: ProbeCheckItem[]; finalUrl?: string }>(h?.summary_json, {}).value;
    const normUrl = (u: string) => u.replace(/\/+$/, "").toLowerCase();
    const finalUrl = sumParsed.finalUrl || t.url;
    const redirected = Boolean(h && finalUrl && normUrl(finalUrl) !== normUrl(t.url));
    if (redirected) redirectedCount++;
    targets.push({
      targetId: t.target_id,
      source: t.source,
      slug: t.slug,
      title: t.title || t.slug,
      url: t.url,
      kind: t.kind,
      campaignSlug: t.campaign_slug || null,
      verdict,
      httpStatus: h?.http_status ?? 0,
      ttfbMs: h?.ttfb_ms ?? 0,
      cacheStatus: h?.cache_status || "",
      finalUrl,
      redirected,
      checkoutLinksCount: h?.checkout_links_count ?? 0,
      brokenCheckoutCount: h?.broken_checkout_count ?? 0,
      trackingOk: h ? h.tracking_ok === 1 : true,
      trackingEvidence: t.kind !== "landing_page" ? "not_applicable" : h && h.tracking_ok === 1 ? "markup_tags" : "none",
      checkedPh: h ? formatPhTime(h.checked_ms) : null,
      checkedLabel: h ? formatRelativeAge(h.checked_ms, nowMs) : null,
      checks: sumParsed.checks || [],
    });
  }

  const rankVerdict = (v: ProbeVerdict) => (v === "fail" ? 0 : v === "blocked" ? 1 : v === "warn" ? 2 : v === "pass" ? 3 : 4);
  targets.sort((a, b) => rankVerdict(a.verdict) - rankVerdict(b.verdict) || a.slug.localeCompare(b.slug));

  const incidents: WatchdogIncidentView[] = (incRes.results || []).map((inc) => ({
    incidentId: inc.incident_id,
    targetId: inc.target_id,
    url: inc.url,
    checkCode: inc.check_code,
    severity: inc.severity,
    status: inc.status,
    title: inc.title,
    detail: inc.detail,
    openedMs: inc.opened_ms,
    openedPh: formatPhTime(inc.opened_ms) || "",
    lastSeenPh: formatPhTime(inc.last_seen_ms) || "",
    ackBy: inc.ack_by,
  }));

  const pairs: MigrationPairView[] = (pairsRes.results || []).map((p) => {
    const speedupPct =
      p.wp_ttfb_ms && p.cms_ttfb_ms && p.wp_ttfb_ms > 0
        ? Math.round(((p.wp_ttfb_ms - p.cms_ttfb_ms) / p.wp_ttfb_ms) * 100)
        : null;
    return {
      pairId: p.pair_id,
      slug: p.slug,
      wpUrl: p.wp_url,
      cmsUrl: p.cms_url,
      wpTtfbMs: p.wp_ttfb_ms,
      cmsTtfbMs: p.cms_ttfb_ms,
      speedupPct,
      stage: p.stage,
      trackingParity: p.tracking_parity === 1,
      checkoutParity: p.checkout_parity === 1,
      notes: p.notes,
    };
  });

  const summary: SiteHealthSummary = {
    generatedAt: new Date(nowMs).toISOString(),
    generatedAtPh: formatPhTime(nowMs) || "",
    stale: newestCheckedMs === 0 || nowMs - newestCheckedMs > 30 * 60_000,
    counts: {
      totalTargets: targets.length,
      checkedTargets: targets.length - unchecked,
      passing,
      warning,
      failing,
      blocked,
      unchecked,
      openIncidents: incidents.length,
      criticalIncidents: incidents.filter((i) => i.severity === "critical").length,
    },
    performance: {
      cmsMedianTtfbMs: median(cmsTtfbs),
      wpMedianTtfbMs: median(wpTtfbs),
      cacheHitRatePct: cacheEligible > 0 ? Math.round((cacheHits / cacheEligible) * 100) : null,
      cacheStaleCount,
      redirectedCount,
    },
    incidents,
    targets,
    migrations: {
      totalPairs: pairs.length,
      pairedCount: pairs.filter((p) => p.stage !== "cms_only").length,
      cmsOnlyCount: pairs.filter((p) => p.stage === "cms_only").length,
      readyOrVerified: pairs.filter((p) => p.stage === "ready" || p.stage === "verified" || p.stage === "cut_over").length,
      cutOver: pairs.filter((p) => p.stage === "cut_over").length,
      pairs,
    },
  };

  await env.HEALTH_DB
    .prepare(
      `INSERT INTO health_snapshots (brand_id, scope, generated_ms, payload_json) VALUES ('zenith', 'summary', ?1, ?2)
       ON CONFLICT(brand_id, scope) DO UPDATE SET generated_ms = excluded.generated_ms, payload_json = excluded.payload_json`,
    )
    .bind(nowMs, JSON.stringify(summary))
    .run()
    .catch(() => {});

  return summary;
}

export default class WatchdogWorker extends WorkerEntrypoint<WatchdogEnv> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "zenith-watchdog" });
    }
    return new Response("Not found", { status: 404 });
  }

  // Scheduled every 2 minutes: sync inventory from SYNC_DB, enqueue due targets, and prune old results
  async scheduled(controller: ScheduledController): Promise<void> {
    const nowMs = controller.scheduledTime || Date.now();
    const minute = new Date(nowMs).getUTCMinutes();
    if (minute % 10 === 0) {
      await syncInventoryFromSyncDb(this.env).catch(() => {});
    } else {
      const c = await this.env.HEALTH_DB.prepare("SELECT COUNT(*) as c FROM targets").first<{ c: number }>().catch(() => ({ c: 0 }));
      if (!c || c.c === 0) await syncInventoryFromSyncDb(this.env).catch(() => {});
    }

    const due = await this.env.HEALTH_DB
      .prepare("SELECT target_id FROM targets WHERE enabled = 1 AND next_due_ms <= ?1 ORDER BY priority ASC, next_due_ms ASC LIMIT 24")
      .bind(nowMs)
      .all<{ target_id: string }>();
    const rows = due.results || [];
    if (rows.length > 0) {
      const msgs = rows.map((r) => ({ body: { targetId: r.target_id, reason: "scheduled" as const, queuedMs: nowMs } }));
      await this.env.WATCH_HTTP.sendBatch(msgs);
      // Bump next_due_ms slightly (5 min lease) so overlapping ticks never double-queue
      const leaseStmts = rows.map((r) =>
        this.env.HEALTH_DB.prepare("UPDATE targets SET next_due_ms = ?1 WHERE target_id = ?2").bind(nowMs + 300_000, r.target_id),
      );
      await this.env.HEALTH_DB.batch(leaseStmts).catch(() => {});
    }

    // Prune detailed probe results older than 30 days once per hour
    if (minute === 0) {
      const cutoff = nowMs - 30 * 86400_000;
      await this.env.HEALTH_DB.prepare("DELETE FROM probe_results WHERE checked_ms < ?1").bind(cutoff).run().catch(() => {});
    }
  }

  // Queue consumer: probes up to 5 targets per batch cleanly inside subrequest limits
  async queue(batch: MessageBatch<WatchdogQueueMsg>): Promise<void> {
    const checkoutHosts = parseCheckoutHosts(this.env.CHECKOUT_HOSTS);
    const knownCheckoutPaths = await loadKnownCheckoutPaths(this.env.SYNC_DB);
    for (const msg of batch.messages) {
      try {
        const target = await this.env.HEALTH_DB
          .prepare("SELECT * FROM targets WHERE target_id = ?1")
          .bind(msg.body.targetId)
          .first<WatchdogTargetRow>();
        if (!target) {
          msg.ack();
          continue;
        }
        const out = await runHttpProbe({
          url: target.url,
          source: target.source,
          kind: target.kind,
          campaignSlug: target.campaign_slug,
          checkoutHosts,
          knownCheckoutPaths,
        });
        await recordProbeOutcome(this.env, target, out);
        msg.ack();
      } catch {
        msg.retry();
      }
    }
    await refreshMigrationMetrics(this.env).catch(() => {});
    await buildSiteHealthSummary(this.env).catch(() => {});
  }

  // RPC called by zenith-mcp and zenith-auth over private Service Binding
  async getSiteHealth(opts: { forceRebuild?: boolean } = {}): Promise<SiteHealthSummary> {
    if (!opts.forceRebuild) {
      const cached = await this.env.HEALTH_DB
        .prepare("SELECT generated_ms, payload_json FROM health_snapshots WHERE brand_id = 'zenith' AND scope = 'summary'")
        .first<{ generated_ms: number; payload_json: string }>()
        .catch(() => null);
      if (cached && Date.now() - cached.generated_ms < 60_000) {
        const parsed = safeJsonParse<SiteHealthSummary | null>(cached.payload_json, null).value;
        if (parsed) return parsed;
      }
    }
    return buildSiteHealthSummary(this.env);
  }

  // On-demand immediate live probe of a single target or URL (called by Verify Now button or MCP tool)
  async checkTargetNow(targetIdOrUrl: string): Promise<{ ok: boolean; target?: WatchdogTargetRow; result?: LiveProbeOutput; error?: string }> {
    let target = await this.env.HEALTH_DB
      .prepare("SELECT * FROM targets WHERE target_id = ?1 OR url = ?1 OR slug = ?1 LIMIT 1")
      .bind(targetIdOrUrl.trim())
      .first<WatchdogTargetRow>();
    if (!target) {
      await syncInventoryFromSyncDb(this.env).catch(() => {});
      target = await this.env.HEALTH_DB
        .prepare("SELECT * FROM targets WHERE target_id = ?1 OR url = ?1 OR slug = ?1 LIMIT 1")
        .bind(targetIdOrUrl.trim())
        .first<WatchdogTargetRow>();
    }
    if (!target) return { ok: false, error: `Target not found: ${targetIdOrUrl}` };
    const checkoutHosts = parseCheckoutHosts(this.env.CHECKOUT_HOSTS);
    const knownCheckoutPaths = await loadKnownCheckoutPaths(this.env.SYNC_DB);
    const out = await runHttpProbe({
      url: target.url,
      source: target.source,
      kind: target.kind,
      campaignSlug: target.campaign_slug,
      checkoutHosts,
      knownCheckoutPaths,
    });
    await recordProbeOutcome(this.env, target, out);
    await refreshMigrationMetrics(this.env).catch(() => {});
    await buildSiteHealthSummary(this.env).catch(() => {});
    return { ok: true, target, result: out };
  }

  // Run a bounded immediate sweep of top priority targets (used to warm initial inventory & on-demand verify)
  async runPrioritySweep(limit = 16): Promise<{ inventory: { targetsUpserted: number; pairsUpserted: number }; checked: number; summary: SiteHealthSummary }> {
    const inventory = await syncInventoryFromSyncDb(this.env);
    const cap = Math.min(Math.max(limit, 1), 24);
    const targets = await this.env.HEALTH_DB
      .prepare("SELECT * FROM targets WHERE enabled = 1 ORDER BY priority ASC, next_due_ms ASC LIMIT ?1")
      .bind(cap)
      .all<WatchdogTargetRow>();
    const checkoutHosts = parseCheckoutHosts(this.env.CHECKOUT_HOSTS);
    const knownCheckoutPaths = await loadKnownCheckoutPaths(this.env.SYNC_DB);
    const list = targets.results || [];
    // Probe in small batches of 4 to respect Cloudflare simultaneous connection cap
    for (let i = 0; i < list.length; i += 4) {
      const chunk = list.slice(i, i + 4);
      const outs = await Promise.all(
        chunk.map((t) =>
          runHttpProbe({
            url: t.url,
            source: t.source,
            kind: t.kind,
            campaignSlug: t.campaign_slug,
            checkoutHosts,
            knownCheckoutPaths,
          }),
        ),
      );
      for (let j = 0; j < chunk.length; j++) {
        await recordProbeOutcome(this.env, chunk[j], outs[j]);
      }
    }
    await refreshMigrationMetrics(this.env).catch(() => {});
    const summary = await buildSiteHealthSummary(this.env);
    return { inventory, checked: list.length, summary };
  }

  async acknowledgeIncident(incidentId: string, actorEmail: string): Promise<{ ok: boolean }> {
    const nowMs = Date.now();
    const res = await this.env.HEALTH_DB
      .prepare("UPDATE incidents SET status = 'acknowledged', ack_by = ?1, ack_ms = ?2 WHERE incident_id = ?3 AND resolved_ms IS NULL")
      .bind(actorEmail, nowMs, incidentId)
      .run();
    await buildSiteHealthSummary(this.env).catch(() => {});
    return { ok: Number(res.meta?.changes || 0) > 0 };
  }
}
