import { formatPhDateStamp, formatPhTime, manilaDayStartIso } from "../shared/timePh.js";
import type {
  BrowserReport,
  MigrationPairView,
  PageEvidence,
  ReviewDecision,
  ReviewRecord,
  SpeedSample,
  WatchdogIncidentView,
} from "./types.js";

interface ProbeSample {
  checked_ms: number;
  ttfb_ms: number;
  cache_status: string;
  verdict: string;
  final_url: string;
}

export function groupSamples(samples: ProbeSample[], url: string) {
  const groups = new Map<string, number[]>();
  let excluded = 0;
  for (const row of samples) {
    const cache = row.cache_status.toUpperCase();
    if (
      row.verdict !== "pass" ||
      row.ttfb_ms <= 0 ||
      !cache ||
      row.final_url.replace(/\/+$/, "") !== url.replace(/\/+$/, "")
    ) {
      excluded++;
      continue;
    }
    const key = formatPhDateStamp(row.checked_ms) + "|" + cache;
    const times = groups.get(key) ?? [];
    times.push(row.ttfb_ms);
    groups.set(key, times);
  }
  const days: SpeedSample[] = [];
  for (const [key, times] of groups) {
    times.sort((a, b) => a - b);
    const mid = Math.floor(times.length / 2);
    const medianMs = times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
    const [dayPh, cache] = key.split("|");
    days.push({ dayPh, cache, count: times.length, medianMs });
  }
  return { days, samples: samples.length, excluded };
}

export function safeCheckout(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.origin !== "https://ck.tryzenith.ph" || url.username || url.password || !/^\/[\w-]+\/?$/.test(url.pathname))
      return null;
    return url;
  } catch {
    return null;
  }
}

export async function checkoutKey(url: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function checkoutSource(db: D1Database, target: string) {
  const row = await db
    .prepare(
      `SELECT t.url, h.checked_ms, h.summary_json
    FROM targets t JOIN target_health h USING(target_id)
    WHERE t.target_id=?1 AND t.enabled=1 AND t.kind='landing_page'`,
    )
    .bind(target)
    .first<{ url: string; checked_ms: number; summary_json: string }>();
  if (!row) return null;
  const { checkoutLinks = [] } = JSON.parse(row.summary_json) as { checkoutLinks?: string[] };
  const links = checkoutLinks.map(safeCheckout).filter((u): u is URL => u !== null);
  return { url: row.url, links, checkedMs: row.checked_ms };
}

interface ReviewRow {
  id: number;
  pair_id: string;
  decision: ReviewDecision;
  reviewer: string;
  reviewed_ms: number;
  approval_current: number;
  valid_until_ms: number;
  evidence: string;
}

export function reviewRecord(row: ReviewRow): ReviewRecord {
  return {
    id: row.id,
    decision: row.decision,
    reviewer: row.reviewer,
    reviewedPh: formatPhTime(row.reviewed_ms) || "",
    evidence: row.evidence,
  };
}

export async function readPageEvidence(db: D1Database, target: string): Promise<PageEvidence | null> {
  const source = await checkoutSource(db, target);
  if (!source) return null;
  const since = Date.parse(manilaDayStartIso(Date.now() - 6 * 86400000));
  const [samples, reports, reviews] = await Promise.all([
    db
      .prepare(
        `SELECT checked_ms, ttfb_ms, cache_status, verdict, final_url FROM probe_results
      WHERE target_id=?1 AND checked_ms>=?2 ORDER BY checked_ms DESC`,
      )
      .bind(target, since)
      .all<ProbeSample>(),
    db
      .prepare("SELECT report_json FROM browser_checks WHERE target_id=?1 ORDER BY checked_ms DESC LIMIT 12")
      .bind(target)
      .all<{ report_json: string }>(),
    db
      .prepare(
        `SELECT r.* FROM migration_reviews r JOIN migration_pairs p ON r.pair_id=p.pair_id
      WHERE p.cms_target_id=?1 OR p.wp_target_id=?1 ORDER BY r.id DESC LIMIT 20`,
      )
      .bind(target)
      .all<ReviewRow>(),
  ]);
  return {
    url: source.url,
    ...groupSamples(samples.results, source.url),
    checkoutPaths: source.links.map((u) => {
      const options = ["offer", "tier", "qty", "quantity", "bundle", "product", "variant"]
        .map((name) => [name, u.searchParams.get(name)])
        .filter(([, value]) => value && /^[a-z0-9_-]{1,40}$/i.test(value))
        .map(([name, value]) => name + " " + value);
      return [u.pathname, ...options].join(" · ");
    }),
    browser: reports.results.map((r) => JSON.parse(r.report_json) as BrowserReport),
    reviews: reviews.results.map(reviewRecord),
  };
}

export async function latestReviews(db: D1Database) {
  const rows = await db
    .prepare(
      `SELECT r.*,
      (r.checked_links=json_extract(h.summary_json,'$.checkoutLinks') AND
       r.browser_id=(SELECT MAX(b.id) FROM browser_checks b WHERE b.target_id=p.cms_target_id)) AS approval_current
    FROM migration_reviews r JOIN migration_pairs p ON p.pair_id=r.pair_id
    LEFT JOIN target_health h ON h.target_id=p.cms_target_id
    WHERE r.id=(SELECT MAX(id) FROM migration_reviews WHERE pair_id=r.pair_id)
      AND p.wp_url=r.wp_url AND p.cms_url=r.cms_url`,
    )
    .all<ReviewRow>();
  return new Map(rows.results.map((r) => [r.pair_id, r]));
}

export function applyReview(pair: MigrationPairView, row: ReviewRow | undefined, now: number): MigrationPairView {
  if (!row || !pair.wpUrl) return pair;
  const result = { ...pair, review: reviewRecord(row) };
  if (row.decision === "switched") result.stage = "cut_over";
  else if (row.decision === "verified") result.stage = "verified";
  else if (
    row.decision === "approved" &&
    pair.stage === "mapped" &&
    pair.reviewEligible &&
    pair.trackingState === "match" &&
    pair.checkoutState === "match" &&
    !pair.cmsRedirected &&
    row.approval_current &&
    row.valid_until_ms > now
  ) {
    result.stage = "ready";
  }
  return result;
}

export async function recordReview(
  db: D1Database,
  pair: MigrationPairView,
  action: ReviewDecision,
  evidence: string,
  actor: string,
  previousId: number,
) {
  if (!pair.wpUrl || !evidence.trim() || evidence.length > 500) return false;
  if ((pair.review?.id ?? 0) !== previousId) return false;
  const prior = pair.review?.decision;
  let checkedLinks: string | null = null;
  let browserId: number | null = null;
  let validUntil = Date.now() + 86400000;
  if (action === "approved") {
    if (
      !pair.reviewEligible ||
      pair.stage !== "mapped" ||
      pair.trackingState !== "match" ||
      pair.checkoutState !== "match" ||
      pair.cmsRedirected
    )
      return false;
    const source = await checkoutSource(db, "cms:" + pair.slug);
    if (!source || !source.links.length || source.links.length !== pair.cmsCheckoutLinks) return false;
    const checks = await db
      .prepare(
        `SELECT id, checked_ms, report_json FROM browser_checks
      WHERE target_id=?1 AND checked_ms>=?2 ORDER BY id DESC`,
      )
      .bind("cms:" + pair.slug, Date.now() - 86400000)
      .all<{ id: number; checked_ms: number; report_json: string }>();
    if (!checks.results.length) return false;
    browserId = checks.results[0].id;
    checkedLinks = JSON.stringify(source.links.map((link) => link.href));
    const reports = checks.results.map((r) => ({
      ...(JSON.parse(r.report_json) as BrowserReport),
      checkedMs: r.checked_ms,
    }));
    for (const url of source.links) {
      const key = await checkoutKey(url.href);
      const byLink = reports.filter((r) => r.linkKey === key);
      const mobile = byLink.find((r) => r.device === "mobile");
      const desktop = byLink.find((r) => r.device === "desktop");
      if (!mobile || !desktop || JSON.stringify(mobile.expected) !== JSON.stringify(desktop.expected)) return false;
      for (const report of [mobile, desktop]) {
        validUntil = Math.min(validUntil, report.checkedMs + 86400000);
        if (
          report.status !== 200 ||
          !report.formVisible ||
          report.redirected ||
          !report.priceVisible ||
          !report.quantityVisible ||
          !report.offerVisible
        )
          return false;
      }
    }
  }
  if (action === "switched" && pair.stage !== "ready") return false;
  if (
    action === "verified" &&
    (!pair.reviewEligible || prior !== "switched" || pair.trackingState !== "match" || pair.checkoutState !== "match")
  )
    return false;
  const result = await db
    .prepare(
      `INSERT INTO migration_reviews(pair_id,wp_url,cms_url,decision,evidence,reviewer,reviewed_ms,checked_links,browser_id,valid_until_ms)
    SELECT pair_id,wp_url,cms_url,?1,?2,?3,?4,?9,?10,?11 FROM migration_pairs
    WHERE pair_id=?5 AND wp_url=?6 AND cms_url=?7
      AND COALESCE((SELECT MAX(id) FROM migration_reviews WHERE pair_id=?5 AND wp_url=?6 AND cms_url=?7),0)=?8
      AND (?1!='approved' OR (?9=(SELECT json_extract(summary_json,'$.checkoutLinks') FROM target_health
             WHERE target_id=migration_pairs.cms_target_id) AND ?11>?4
             AND ?10=(SELECT MAX(id) FROM browser_checks WHERE target_id=migration_pairs.cms_target_id)))
      AND (?1!='switched' OR EXISTS(SELECT 1 FROM migration_reviews r JOIN target_health h
             ON h.target_id=migration_pairs.cms_target_id WHERE r.id=?8 AND r.valid_until_ms>?4
             AND r.checked_links=json_extract(h.summary_json,'$.checkoutLinks')
             AND r.browser_id=(SELECT MAX(id) FROM browser_checks WHERE target_id=migration_pairs.cms_target_id)))
      AND (?1!='verified' OR EXISTS(SELECT 1 FROM target_health h JOIN migration_reviews r ON r.id=?8
        WHERE h.target_id=migration_pairs.cms_target_id AND h.verdict='pass' AND h.checked_ms>r.reviewed_ms))`,
    )
    .bind(
      action,
      evidence.trim(),
      actor,
      Date.now(),
      pair.pairId,
      pair.wpUrl,
      pair.cmsUrl,
      previousId,
      checkedLinks,
      browserId,
      action === "approved" ? validUntil : null,
    )
    .run();
  return result.meta.changes === 1;
}

export async function incidentPage(
  db: D1Database,
  resolved: boolean,
  offset: number,
  severity?: "warning" | "critical",
) {
  const rows = await db
    .prepare(
      `SELECT i.*,
    (SELECT actor FROM incident_events WHERE incident_id=i.incident_id AND action='claim' ORDER BY id DESC LIMIT 1) owner,
    (SELECT MAX(recorded_ms) FROM incident_events WHERE incident_id=i.incident_id AND action='escalate') escalated,
    COUNT(*) OVER() total
    FROM incidents i WHERE brand_id='zenith' AND (resolved_ms IS NOT NULL)=?1 AND (?2 IS NULL OR severity=?2)
    ORDER BY resolved_ms DESC, severity, last_seen_ms DESC, incident_id LIMIT 50 OFFSET ?3`,
    )
    .bind(resolved ? 1 : 0, severity ?? null, offset)
    .all<{
      incident_id: string;
      target_id: string;
      url: string;
      check_code: string;
      severity: "critical" | "warning";
      status: WatchdogIncidentView["status"];
      title: string;
      detail: string;
      opened_ms: number;
      last_seen_ms: number;
      ack_by: string | null;
      owner: string | null;
      escalated: number | null;
      resolved_ms: number | null;
      total: number;
    }>();
  const incidents: WatchdogIncidentView[] = rows.results.map((row) => ({
    incidentId: row.incident_id,
    targetId: row.target_id,
    url: row.url,
    checkCode: row.check_code,
    severity: row.severity,
    status: row.status,
    title: row.title,
    detail: row.detail,
    openedMs: row.opened_ms,
    openedPh: formatPhTime(row.opened_ms) || "",
    lastSeenPh: formatPhTime(row.last_seen_ms) || "",
    ackBy: row.ack_by,
    owner: row.owner,
    escalatedPh: formatPhTime(row.escalated),
    resolvedPh: formatPhTime(row.resolved_ms),
  }));
  return { incidents, total: rows.results[0]?.total ?? 0 };
}
