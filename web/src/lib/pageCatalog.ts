import type { MigrationPairView, SiteHealthSummary, WatchdogTargetHealthView } from "../../../src/watchdog/types";

interface ItemBase {
  slug: string;
  search: string;
  campaign: boolean;
  redirect: boolean;
  slowest: number;
}
export type CatalogItem = ItemBase &
  (
    | { kind: "paired" | "cms_only"; pair: MigrationPairView }
    | { kind: "wp_only" | "checkout"; target: WatchdogTargetHealthView }
  );

export function pageCatalog(health: SiteHealthSummary | null): CatalogItem[] {
  const targets = new Map(health?.targets.map((t) => [t.targetId, t]));
  const pairedSlugs = new Set<string>();
  const rows: CatalogItem[] = [];
  for (const pair of health?.migrations.pairs ?? []) {
    const cms = targets.get("cms:" + pair.slug);
    const wp = pair.wpUrl ? targets.get("wp:" + pair.slug) : undefined;
    if (pair.wpUrl) pairedSlugs.add(pair.slug);
    rows.push({
      kind: pair.wpUrl ? "paired" : "cms_only",
      pair,
      slug: pair.slug,
      search: [
        pair.slug,
        cms?.title,
        wp?.title,
        pair.cmsUrl,
        pair.wpUrl,
        pair.stage,
        pair.notes,
        cms?.campaignSlug,
        wp?.campaignSlug,
      ]
        .join(" ")
        .toLowerCase(),
      campaign: Boolean(cms?.campaignSlug || wp?.campaignSlug),
      redirect: Boolean(pair.cmsRedirected || wp?.redirected),
      slowest: Math.max(pair.cmsTtfbMs || 0, pair.wpTtfbMs || 0),
    });
  }
  for (const target of targets.values()) {
    if (target.source === "wordpress" && target.kind === "landing_page" && !pairedSlugs.has(target.slug)) {
      rows.push({
        kind: "wp_only",
        target,
        slug: target.slug,
        search: [target.slug, target.title, target.url, target.campaignSlug].join(" ").toLowerCase(),
        campaign: Boolean(target.campaignSlug),
        redirect: Boolean(target.redirected),
        slowest: target.ttfbMs || 0,
      });
    } else if (target.source === "checkout" && target.kind === "checkout_page") {
      rows.push({
        kind: "checkout",
        target,
        slug: target.slug,
        search: [target.slug, target.title, target.url].join(" ").toLowerCase(),
        campaign: false,
        redirect: Boolean(target.redirected),
        slowest: target.telemetry?.checkoutApiTtfbMs || target.ttfbMs || 0,
      });
    }
  }
  return rows;
}

export function speedGroup(item: CatalogItem) {
  if (item.kind !== "paired") return "single";
  if (!item.pair.speedComparable) return "excluded";
  const delta = (item.pair.cmsTtfbMs ?? 0) - (item.pair.wpTtfbMs ?? 0);
  if (delta === 0) return "equal";
  return delta < 0 ? "cms_faster" : "wp_faster";
}

export function matchesCategory(item: CatalogItem, category: string) {
  switch (category) {
    case "all":
      return true;
    case "campaign":
      return item.campaign;
    case "redirect":
      return item.redirect;
    case "comparable":
      return item.kind === "paired" && item.pair.speedComparable;
    default:
      return (
        item.kind === category ||
        speedGroup(item) === category ||
        ((item.kind === "paired" || item.kind === "cms_only") && item.pair.stage === category)
      );
  }
}

export function orderPages(items: CatalogItem[], sort: string) {
  const gap = (item: CatalogItem) =>
    item.kind === "paired" && item.pair.speedComparable
      ? Math.abs((item.pair.wpTtfbMs ?? 0) - (item.pair.cmsTtfbMs ?? 0))
      : -1;
  const priority = (item: CatalogItem) =>
    item.kind === "paired" && item.pair.speedComparable ? 0 : item.kind === "paired" ? 1 : 2;
  return [...items].sort((a, b) => {
    let delta = 0;
    if (sort === "slowest") delta = b.slowest - a.slowest;
    if (sort === "gap") delta = gap(b) - gap(a);
    if (sort === "comparable") delta = priority(a) - priority(b);
    return delta || a.slug.localeCompare(b.slug, "en", { numeric: true });
  });
}
