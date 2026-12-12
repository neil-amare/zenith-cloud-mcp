export type ProbeVerdict = "pass" | "warn" | "fail" | "blocked" | "unknown";
export type IncidentSeverity = "critical" | "warning";
export type IncidentStatus = "open" | "acknowledged" | "resolved";
export type MigrationStage = "cms_only" | "discovered" | "mapped" | "parity_failed" | "ready" | "cut_over" | "verified";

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
  stage: MigrationStage;
  trackingParity: boolean;
  checkoutParity: boolean;
  notes: string;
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
    openIncidents: number;
    criticalIncidents: number;
  };
  performance: {
    cmsMedianTtfbMs: number | null;
    wpMedianTtfbMs: number | null;
    cacheHitRatePct: number | null;
    cacheStaleCount: number;
    redirectedCount: number;
  };
  incidents: WatchdogIncidentView[];
  targets: WatchdogTargetHealthView[];
  migrations: {
    totalPairs: number;
    pairedCount: number;
    cmsOnlyCount: number;
    readyOrVerified: number;
    cutOver: number;
    pairs: MigrationPairView[];
  };
}
