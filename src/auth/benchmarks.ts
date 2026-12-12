// Live production measurements from https://zenith-mcp.zeian.cc/mcp, captured Dec 12, 2026 5:18 PM PHT.
// Single source for every benchmark number the portal shows (/setup teaser and /benchmarks).

export const MEASURED_AT_PH = "Dec 12, 2026 5:18 PM PHT";
export const VERIFY_PASSING = { passed: 9, total: 9 } as const;

export interface EndpointLatency {
  name: string;
  note: string;
  p50: number;
  min: number;
  /** First call on a cold isolate. Null when the run did not capture one. */
  cold: number | null;
  bytes?: number;
}

/** 5-run measurements per endpoint, milliseconds. */
export const ENDPOINT_LATENCY: readonly EndpointLatency[] = [
  { name: "zenith_latest_brief", note: "24h brief", p50: 41.2, min: 34.2, cold: 254 },
  { name: "zenith_search_all", note: "9 sources", p50: 40.2, min: 33.7, cold: 409.3 },
  { name: "pumble_search", note: "Chat search", p50: 44.5, min: 35.1, cold: 107.1 },
  { name: "monday_search", note: "Item search", p50: 39.6, min: 35.9, cold: 112.8 },
  { name: "pumble_list_channels", note: "Channel list", p50: 37.4, min: 34.0, cold: 100.3 },
  { name: "monday_list_boards", note: "Board list", p50: 33.3, min: 32.4, cold: 100.5 },
  { name: "gateway_status", note: "Health", p50: 33.2, min: 33.1, cold: null },
  { name: "tools/list", note: "156 tools", p50: 45.4, min: 36.8, cold: 97.7 },
  { name: "initialize", note: "MCP handshake", p50: 38.3, min: 33.9, cold: 247.1 },
  { name: "/api/brief/latest", note: "ETag 304", p50: 34.1, min: 16.9, cold: null, bytes: 0 },
];

export const LEGACY_BRIEF_MS = 90_000;
export const CLOUD_BRIEF_MS = 41.2;
export const BRIEF_SPEEDUP = "2,180x";

export const BURST = {
  agents: 15,
  ok: 15,
  wallMs: 705.3,
  p50Ms: 194.9,
  p95Ms: 704.9,
  legacyRamMbPerLaptop: 600,
} as const;

export interface CoverageRow {
  icon: "checkout" | "zenith_cms" | "klaviyo_amare" | "monday";
  name: string;
  legacy: number;
  cloud: number;
  multiplier: string;
  legacyNote: string;
  cloudNote: string;
}

export const COVERAGE: readonly CoverageRow[] = [
  { icon: "checkout", name: "Checkout pages", legacy: 20, cloud: 282, multiplier: "14.1x", legacyNote: "Page 1 only", cloudNote: "282 / 282 verified" },
  { icon: "checkout", name: "Checkout offers", legacy: 20, cloud: 144, multiplier: "7.2x", legacyNote: "Page 1 only", cloudNote: "144 / 144 verified" },
  { icon: "zenith_cms", name: "CMS landing pages", legacy: 30, cloud: 96, multiplier: "3.2x", legacyNote: "Stale ended Christmas promo marked active", cloudNote: "96 / 96, exactly 4 live" },
  { icon: "klaviyo_amare", name: "Klaviyo campaigns", legacy: 100, cloud: 226, multiplier: "2.3x", legacyNote: "Page 1 only", cloudNote: "226 paginated" },
  { icon: "klaviyo_amare", name: "Klaviyo segments", legacy: 10, cloud: 45, multiplier: "4.5x", legacyNote: "Page 1 only", cloudNote: "45 segments, 13 lists, 20 flows" },
];

export const QUALITY_NOTES: ReadonlyArray<{ icon: "monday" | "wordpress" | "pumble" | "google_workspace"; name: string; legacy: string; cloud: string }> = [
  { icon: "monday", name: "Monday.com items", legacy: "Blank owner and due columns, corrupted comments", cloud: "729 / 729 items, all columns, 0 corrupted updates" },
  { icon: "wordpress", name: "WordPress pages", legacy: "Naive local timestamps, no delete events", cloud: "100 / 100 live pages, UTC normalized, delete detection on" },
  { icon: "pumble", name: "Pumble", legacy: "Manual tab scroll", cloud: "1,280 messages across 14 channels, 22 members, live watermark" },
  { icon: "google_workspace", name: "Gmail and Drive", legacy: "Not available", cloud: "627 messages and 210 files, isolated per teammate" },
];

export const TOKENS = {
  legacyPerCatchUp: 40_000,
  fullBrief: 3_867,
  compactBrief: 2_218,
  backgroundSyncAi: 0,
} as const;

export interface QuotaMeter {
  name: string;
  /** Used against the allowance, e.g. "1.9 / 10 hrs". Null when only the share is known. */
  detail: string | null;
  /** Percent of the Workers Paid allowance, 0..100. */
  pct: number;
  label: string;
}

export const QUOTA: readonly QuotaMeter[] = [
  { name: "Browser Run", detail: "1.9 / 10 hrs", pct: 19, label: "19%" },
  { name: "D1 writes", detail: "5M / 50M rows", pct: 10, label: "10%" },
  { name: "KV operations", detail: "25k / 1M ops", pct: 2.5, label: "2.5%" },
  { name: "Worker requests and CPU", detail: null, pct: 2, label: "<2%" },
  { name: "D1 storage", detail: "10.8 MB / 5 GB", pct: 0.2, label: "<1%" },
];

export const SYNC_CADENCE = "Chat every 5 min, structured sources every 30 min, Checkout every 4 hr, 9 AM to 2 AM PHT";
