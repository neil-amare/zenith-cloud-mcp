export type ProbeVerdict = "pass" | "warn" | "fail" | "blocked" | "unknown";
export type IncidentSeverity = "critical" | "warning";
export type IncidentStatus = "open" | "resolved";
export type MigrationStage = "cms_only" | "discovered" | "mapped" | "parity_failed" | "ready" | "cut_over" | "verified";
export type ParityState = "match" | "mismatch" | "not_applicable" | "unverified";

export interface WatchdogQueueMsg {
  targetId: string;
  reason: "scheduled" | "manual" | "campaign_switch";
  queuedMs: number;
}

export interface WatchdogTargetRow {
  target_id: string;
  brand_id: string;
  source: string;
  source_ref: string;
  slug: string;
  title: string;
  url: string;
  kind: string;
  priority: number;
  interval_s: number;
  next_due_ms: number;
  enabled: number;
  campaign_slug: string | null;
  expected_json: string;
  updated_ms: number;
}

export interface ProbeCheckItem {
  code: string;
  verdict: ProbeVerdict;
  severity: IncidentSeverity;
  message: string;
}

export interface WatchdogIncidentView {
  incidentId: string;
  targetId: string;
  url: string;
  checkCode: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  title: string;
  detail: string;
  openedMs: number;
  openedPh: string;
  lastSeenPh: string;
  ackBy: string | null;
  owner?: string | null;
  escalatedPh?: string | null;
  resolvedPh?: string | null;
}

export interface ProbeTelemetry {
  cfPlacement?: string | null;
  cfRayColo?: string | null;
  cfApoVia?: string | null;
  zsCache?: string | null;
  cacheAgeSec?: number | null;
  cacheMaxAgeSec?: number | null;
  cfEdgeMs?: number | null;
  cfOriginMs?: number | null;
  redirectHops?: number;
  checkoutApiStatus?: number | null;
  checkoutApiTtfbMs?: number | null;
}

export interface WatchdogTargetHealthView {
  targetId: string;
  source: string;
  slug: string;
  title: string;
  url: string;
  kind: string;
  campaignSlug: string | null;
  verdict: ProbeVerdict;
  httpStatus: number;
  ttfbMs: number;
  cacheStatus: string;
  finalUrl?: string;
  redirected?: boolean;
  checkoutLinksCount: number;
  brokenCheckoutCount: number;
  trackingOk: boolean;
  trackingEvidence?: "markup_tags" | "none" | "not_applicable";
  checkedPh: string | null;
  checkedLabel: string | null;
  currentUntilMs?: number | null;
  stale?: boolean;
  duePh?: string | null;
  inventoryChecked?: boolean;
  telemetry?: ProbeTelemetry;
  checks: ProbeCheckItem[];
}

export interface MigrationPairView {
  pairId: string;
  slug: string;
  wpUrl: string;
  cmsUrl: string;
  wpTtfbMs: number | null;
  cmsTtfbMs: number | null;
  speedupPct: number | null;
  /** Comparable only when both sides passed without redirecting, share cache class, and were checked within 600s. */
  speedComparable: boolean;
  speedNote: string;
  wpCacheStatus: string;
  cmsCacheStatus: string;
  cmsRedirected: boolean;
  cmsFinalUrl: string | null;
  observationGapSec: number | null;
  wpCheckoutLinks: number | null;
  cmsCheckoutLinks: number | null;
  checkoutState: ParityState;
  trackingState: ParityState;
  stage: MigrationStage;
  trackingParity: boolean;
  checkoutParity: boolean;
  notes: string;
  cmsVerdict?: ProbeVerdict;
  cmsHttpStatus?: number;
  cmsPlacement?: string | null;
  wpApoVia?: string | null;
  review?: ReviewRecord;
  reviewEligible?: boolean;
}

export interface SiteHealthSummary {
  generatedAt: string;
  generatedAtPh: string;
  stale: boolean;
  counts: {
    totalTargets: number;
    checkedTargets: number;
    passing: number;
    warning: number;
    failing: number;
    blocked: number;
    unchecked: number;
    staleTargets: number;
    openIncidents: number;
    criticalIncidents: number;
    incidentsShown: number;
  };
  performance: {
    cmsMedianTtfbMs: number | null;
    wpMedianTtfbMs: number | null;
    checkoutMedianShellTtfbMs?: number | null;
    checkoutMedianApiTtfbMs?: number | null;
    pairedComparableCount: number;
    pairedCmsMeanMs: number | null;
    pairedWpMeanMs: number | null;
    pairedCmsMedianMs?: number | null;
    pairedWpMedianMs?: number | null;
    /** Unrounded ratio delta from exact paired totals: positive = CMS faster, negative = CMS slower (e.g. -306.2%). */
    pairedDeltaPct: number | null;
    /** Median of per-pair deltas ((wp - cms) / wp * 100), resistant to bimodal WordPress edge hits. */
    pairedMedianDeltaPct?: number | null;
    wpFastClusterCount?: number;
    wpSlowClusterCount?: number;
    cacheHitRatePct: number | null;
    cacheStaleCount: number;
    cacheExpiredCount?: number;
    redirectedCount: number;
  };
  incidents: WatchdogIncidentView[];
  targets: WatchdogTargetHealthView[];
  migrations: {
    totalPairs: number;
    pairedCount: number;
    cmsOnlyCount: number;
    readyCount: number;
    readyOrVerified: number;
    cutOver: number;
    pairs: MigrationPairView[];
  };
}

export type ReviewDecision = "hold" | "approved" | "switched" | "verified";
export interface ReviewRecord {
  decision: ReviewDecision;
  reviewer: string;
  evidence: string;
  reviewedPh: string;
  id: number;
}

export interface SpeedSample {
  dayPh: string;
  count: number;
  medianMs: number;
  cache: string;
}

export interface CheckoutExpectation {
  offer: string;
  quantity: number;
  price: number;
  currency: "PHP";
}

export interface BrowserReport {
  checkedPh: string;
  device: "mobile" | "desktop";
  pageMs: number;
  checkoutPath: string;
  linkKey: string;
  status: number | null;
  formVisible: boolean;
  expected: CheckoutExpectation;
  offerVisible: boolean;
  priceVisible: boolean;
  quantityVisible: boolean;
  trackingRequest: boolean;
  redirected: boolean;
}

export interface PageEvidence {
  url: string;
  days: SpeedSample[];
  samples: number;
  excluded: number;
  checkoutPaths: string[];
  browser: BrowserReport[];
  reviews: ReviewRecord[];
}
