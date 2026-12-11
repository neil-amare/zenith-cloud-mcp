const MANILA_TZ = "Asia/Manila";

const PH_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: MANILA_TZ,
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const PH_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: MANILA_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function toDate(raw: string | number | Date | null | undefined): Date | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const ms = raw < 1e11 ? raw * 1000 : raw;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d{10,13}$/.test(s)) {
    const num = Number(s);
    const ms = s.length <= 10 ? num * 1000 : num;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : new Date(ms);
}

/**
 * Format a UTC ISO string, epoch ms, or Date as Philippine Time:
 * e.g. "Dec 12, 2026 3:44 AM PHT (GMT+8)"
 */
export function formatPhTime(raw: string | number | Date | null | undefined): string | null {
  const d = toDate(raw);
  if (!d) return null;
  const parts = PH_FORMATTER.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  return `${get("month")} ${get("day")}, ${get("year")} ${get("hour")}:${get("minute")} ${get("dayPeriod")} PHT (GMT+8)`;
}

/**
 * Format a timestamp as YYYY-MM-DD in Asia/Manila (GMT+8) so dated filenames
 * and Manila day boundaries never split a PH morning across two UTC dates.
 */
export function formatPhDateStamp(raw: string | number | Date = new Date()): string {
  const d = toDate(raw) || new Date();
  return PH_DATE_FORMATTER.format(d);
}

/**
 * Return the UTC ISO start of the current Asia/Manila calendar day (00:00:00 PHT).
 */
export function manilaDayStartIso(nowMs = Date.now()): string {
  const stamp = formatPhDateStamp(nowMs);
  return new Date(`${stamp}T00:00:00+08:00`).toISOString();
}

/**
 * Human-readable relative age like "12 min ago", "2 hr ago", "in 4 days".
 */
export function formatRelativeAge(raw: string | number | Date | null | undefined, nowMs = Date.now()): string | null {
  const d = toDate(raw);
  if (!d) return null;
  const diffMs = nowMs - d.getTime();
  const absMs = Math.abs(diffMs);
  const future = diffMs < 0;
  let label: string;
  if (absMs < 60_000) {
    label = "just now";
    return label;
  } else if (absMs < 3600_000) {
    const m = Math.round(absMs / 60_000);
    label = `${m} min`;
  } else if (absMs < 86400_000) {
    const h = Math.round(absMs / 3600_000);
    label = `${h} hr`;
  } else {
    const days = Math.round(absMs / 86400_000);
    label = days === 1 ? "1 day" : `${days} days`;
  }
  return future ? `in ${label}` : `${label} ago`;
}

const ISO_TIMESTAMP_VALUE_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const EPOCH_TS_KEY_RE = /^(ts|newestTs|last_reply_at|lastReplyAt|expires_at_ms|since|newest|whatsNewCursor)$/i;
const TS_KEY_HINT_RE = /(At|Date|Time|Timestamp|Modified|Updated|Created|Uploaded|Synced|Expires|Since|Newest|ts|at)$/i;
const RELATIVE_AGE_KEYS = new Set([
  "lastSyncAt",
  "last_sync_at",
  "newestAt",
  "expiresAt",
  "oauthExpiresAt",
  "updatedAt",
  "updated_at",
  "checkedAt",
  "generatedAt",
  "syncStateNewestAt",
  "storeNewestAt",
]);

function isTimestampValue(key: string, val: unknown): boolean {
  if (typeof val === "string") {
    if (ISO_TIMESTAMP_VALUE_RE.test(val.trim())) return true;
    if (EPOCH_TS_KEY_RE.test(key) && /^\d{10,13}$/.test(val.trim())) return true;
    return false;
  }
  if (typeof val === "number") {
    // Only format numeric fields whose key explicitly denotes a timestamp and whose value is a realistic epoch (> 2001-09-09)
    return EPOCH_TS_KEY_RE.test(key) && val >= 1_000_000_000_000 && val <= 4_102_444_800_000;
  }
  if (val instanceof Date) return true;
  return false;
}

function phSiblingKey(key: string): string {
  if (key.includes("_")) return `${key}_ph`;
  return `${key}PH`;
}

/**
 * Recursively walks any JSON tool response and adds a Philippine Time sibling
 * (e.g. lastSyncAt -> lastSyncAtPH) next to every timestamp field, plus a relative
 * age label on key freshness/status fields. Original UTC / epoch values stay untouched.
 */
export function attachPhTimestamps<T>(value: T, nowMs = Date.now(), depth = 0): T {
  if (depth > 14 || value === null || value === undefined) return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) {
    return value.map((item) => attachPhTimestamps(item, nowMs, depth + 1)) as T;
  }
  if (typeof value === "object") {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(src)) {
      const processed = attachPhTimestamps(v, nowMs, depth + 1);
      out[k] = processed;
      if (k.endsWith("PH") || k.endsWith("_ph")) continue;
      if ((TS_KEY_HINT_RE.test(k) || EPOCH_TS_KEY_RE.test(k) || (typeof v === "string" && ISO_TIMESTAMP_VALUE_RE.test(v.trim()))) && isTimestampValue(k, v)) {
        const phKey = phSiblingKey(k);
        if (!(phKey in src)) {
          const formatted = formatPhTime(v as string | number | Date);
          if (formatted) out[phKey] = formatted;
        }
        if (RELATIVE_AGE_KEYS.has(k)) {
          const relKey = k.includes("_") ? `${k}_age` : `${k}Age`;
          if (!(relKey in src)) {
            const rel = formatRelativeAge(v as string | number | Date, nowMs);
            if (rel) out[relKey] = rel;
          }
        }
      }
    }
    return out as T;
  }
  return value;
}
