export type MonitorRoleView = "all" | "marketing" | "design" | "engineering" | "leadership";
export type MonitorLang = "en" | "tl";

export interface MonitorUserPrefs {
  roleView: MonitorRoleView;
  lang: MonitorLang;
  digestOptIn: boolean;
  digestChannel: "none" | "portal_preview" | "email";
  quietStartPh: string;
  quietEndPh: string;
}

export const DEFAULT_MONITOR_PREFS: MonitorUserPrefs = {
  roleView: "all",
  lang: "en",
  digestOptIn: false,
  digestChannel: "none",
  quietStartPh: "21:00",
  quietEndPh: "08:00",
};

export interface ParsedMonitorQuery {
  raw: string;
  text: string;
  source: string | null;
  owner: string | null;
  status: string | null;
  onlyOverdue: boolean;
  onlyUnassigned: boolean;
  onlyNoDate: boolean;
  tokensApplied: string[];
}

/** Parse plain-language and Taglish filters alongside free text. */
export function parseNaturalMonitorQuery(raw: string): ParsedMonitorQuery {
  const cleaned = String(raw || "").trim();
  if (!cleaned) {
    return {
      raw: "",
      text: "",
      source: null,
      owner: null,
      status: null,
      onlyOverdue: false,
      onlyUnassigned: false,
      onlyNoDate: false,
      tokensApplied: [],
    };
  }
  let rest = cleaned;
  let source: string | null = null;
  let owner: string | null = null;
  let status: string | null = null;
  let onlyOverdue = false;
  let onlyUnassigned = false;
  let onlyNoDate = false;
  const tokensApplied: string[] = [];

  rest = rest.replace(/\bsource:([a-z0-9_-]+)\b/gi, (_, val: string) => {
    source = val.toLowerCase();
    tokensApplied.push(`source:${source}`);
    return " ";
  });
  rest = rest.replace(/(?:^|\s)(?:owner|assignee):("[^"]+"|[^\s]+)(?=\s|$)/gi, (_, val: string) => {
    owner = val.replace(/^"|"$/g, "").trim().toLowerCase();
    tokensApplied.push(`owner:${owner}`);
    return " ";
  });
  rest = rest.replace(/(?:^|\s)status:("[^"]+"|[^\s]+)(?=\s|$)/gi, (_, val: string) => {
    status = val.replace(/^"|"$/g, "").trim().toLowerCase();
    tokensApplied.push(`status:${status}`);
    return " ";
  });
  if (/\b(overdue|past due|late|huli na|lampas na)\b/i.test(rest)) {
    onlyOverdue = true;
    tokensApplied.push("overdue");
    rest = rest.replace(/\b(overdue|past due|late|huli na|lampas na)\b/gi, " ");
  }
  if (/\b(unassigned|no owner|walang owner|walang naka-assign)\b/i.test(rest)) {
    onlyUnassigned = true;
    tokensApplied.push("unassigned");
    rest = rest.replace(/\b(unassigned|no owner|walang owner|walang naka-assign)\b/gi, " ");
  }
  if (/\b(no due date|no date|missing date|walang date|walang deadline)\b/i.test(rest)) {
    onlyNoDate = true;
    tokensApplied.push("no due date");
    rest = rest.replace(/\b(no due date|no date|missing date|walang date|walang deadline)\b/gi, " ");
  }
  const text = rest.replace(/\s+/g, " ").trim().toLowerCase();
  return { raw: cleaned, text, source, owner, status, onlyOverdue, onlyUnassigned, onlyNoDate, tokensApplied };
}

export interface MonitorTopicItem {
  itemKey: string;
  kind: "ask" | "task" | "event" | "campaign";
  source: string;
  title: string;
  owner: string;
  status: string;
  atPh: string;
  atMs?: number;
  link: string | null;
  isPrivate: boolean;
}

export interface MonitorTopicGroup {
  topicId: string;
  title: string;
  entityRef: string;
  sources: string[];
  pendingCount: number;
  latestStatus: string;
  hasConflict: boolean;
  conflictNote: string | null;
  items: MonitorTopicItem[];
}

const SLUG_RE = /\b(lp-[a-z0-9-]+|aatbd-lp-[a-z0-9-]+|qz-rslt-[a-z0-9-]+|qr-[a-z0-9-]+|12\.?12|payday|christmas)\b/i;

export function extractReliableTopicKey(text: string, container = "", explicitSlug = ""): { topicId: string; title: string; entityRef: string } | null {
  const cleanExplicit = explicitSlug.trim().toLowerCase();
  if (cleanExplicit) {
    return { topicId: `slug:${cleanExplicit}`, title: cleanExplicit, entityRef: cleanExplicit };
  }
  const m = SLUG_RE.exec(`${container} ${text}`);
  if (m && m[1]) {
    const ref = m[1].toLowerCase().replace(/^1212$/, "12.12");
    return { topicId: `slug:${ref}`, title: ref.toUpperCase().startsWith("LP-") ? ref : `Topic: ${ref}`, entityRef: ref };
  }
  return null;
}

export function buildTopicGroups(
  items: Array<MonitorTopicItem & { container?: string; explicitSlug?: string }>,
  overrides: Map<string, { topicId: string; splitFlag: boolean }> = new Map(),
): MonitorTopicGroup[] {
  const groups = new Map<string, { title: string; entityRef: string; items: MonitorTopicItem[] }>();
  for (const item of items) {
    const ov = overrides.get(item.itemKey);
    if (ov?.splitFlag) continue;
    const detected = ov?.topicId
      ? { topicId: ov.topicId, title: ov.topicId.replace(/^slug:/, ""), entityRef: ov.topicId.replace(/^slug:/, "") }
      : extractReliableTopicKey(item.title, item.container || "", item.explicitSlug || "");
    if (!detected) continue;
    const g = groups.get(detected.topicId) || { title: detected.title, entityRef: detected.entityRef, items: [] };
    g.items.push({
      itemKey: item.itemKey,
      kind: item.kind,
      source: item.source,
      title: item.title,
      owner: item.owner,
      status: item.status,
      atPh: item.atPh,
      atMs: item.atMs ?? Date.parse(item.atPh),
      link: item.link,
      isPrivate: item.isPrivate,
    });
    groups.set(detected.topicId, g);
  }
  const out: MonitorTopicGroup[] = [];
  for (const [topicId, g] of groups.entries()) {
    const sources = [...new Set(g.items.map((i) => i.source))];
    if (g.items.length < 2) continue;
    g.items.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));
    const statuses = g.items.map((i) => i.status.toLowerCase());
    const hasLive = statuses.some((s) => /running|published|live|done/.test(s));
    const hasDraftOrBlocked = statuses.some((s) => /draft|stuck|blocked|open/.test(s));
    const hasConflict = hasLive && hasDraftOrBlocked;
    const pendingCount = g.items.filter((i) => i.kind === "ask" || /open|progress|stuck|draft|waiting|review/i.test(i.status)).length;
    out.push({
      topicId,
      title: g.title,
      entityRef: g.entityRef,
      sources,
      pendingCount,
      latestStatus: g.items[0]?.status || "Active",
      hasConflict,
      conflictNote: hasConflict ? "Live status and open or draft items exist for the same topic. Confirm the latest decision." : null,
      items: g.items.slice(0, 8),
    });
  }
  return out.sort((a, b) => Number(b.hasConflict) - Number(a.hasConflict) || b.items.length - a.items.length).slice(0, 12);
}

export function formatTodaySummary(args: {
  lang: MonitorLang;
  activeCampaigns: number;
  draftInWindowSlugs: string[];
  overdueItems: number;
  openAsks: number;
  incomplete?: boolean;
  cmsCurrent?: boolean;
}): string {
  const parts: string[] = [];
  if (args.incomplete) parts.push(args.lang === "tl" ? "May kulang o lumang data" : "Some sources are delayed or incomplete");
  if (args.lang === "tl") {
    if (args.cmsCurrent !== false && args.activeCampaigns > 0) parts.push(`${args.activeCampaigns} live na campaign ngayon`);
    if (args.cmsCurrent !== false && args.draftInWindowSlugs.length > 0) parts.push(`Draft pa rin sa schedule window ang ${args.draftInWindowSlugs.join(", ")}`);
    if (args.overdueItems > 0) parts.push(`${args.overdueItems} Monday task ang lampas na sa Due Date`);
    if (args.openAsks > 0) parts.push(`${args.openAsks} mahalagang tanong ang naghihintay ng sagot`);
    return parts.length > 0 ? `${parts.join(". ")}.` : "Walang bukas na tanong o overdue na task sa view na ito.";
  }
  if (args.cmsCurrent !== false && args.activeCampaigns > 0) parts.push(`${args.activeCampaigns} campaign${args.activeCampaigns === 1 ? " is" : "s are"} live`);
  if (args.cmsCurrent !== false && args.draftInWindowSlugs.length > 0) parts.push(`${args.draftInWindowSlugs.join(", ")} is still a draft inside its scheduled window`);
  if (args.overdueItems > 0) parts.push(`${args.overdueItems} Monday task${args.overdueItems === 1 ? " is" : "s are"} overdue in this view`);
  if (args.openAsks > 0) parts.push(`${args.openAsks} high-priority ask${args.openAsks === 1 ? " needs" : "s need"} a reply`);
  return parts.length > 0 ? `${parts.join(". ")}.` : "No open asks or overdue tasks in this view.";
}

export function isWithinQuietHoursPh(nowMs: number, quietStartPh: string, quietEndPh: string): boolean {
  const parseHm = (hm: string): number | null => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  };
  const start = parseHm(quietStartPh);
  const end = parseHm(quietEndPh);
  if (start === null || end === null || start === end) return false;
  const phNow = new Date(nowMs + 8 * 3600_000);
  const cur = phNow.getUTCHours() * 60 + phNow.getUTCMinutes();
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

/** Build a strictly shared, meeting-safe shift handoff recap text from shared snapshot records only. */
export function buildSafeSharedRecap(args: {
  generatedAtPh: string;
  todaySummary: string;
  openAsks: Array<{ owner: string; container: string; text: string; isPrivate: boolean; assigneeEmail?: string | null }>;
  overdueTasks: Array<{ name: string; owner: string; dueDate: string | null; boardName: string }>;
  activeCampaigns: Array<{ slug: string; endsAt: string | null; kind: string }>;
}): { audience: string; includedPrivateCount: number; text: string } {
  const safeAsks = args.openAsks.filter((a) => !a.isPrivate);
  const lines: string[] = [
    `Zenith Team Shift Recap (${args.generatedAtPh})`,
    `Audience: Shared team only (0 private messages, 0 personal inbox items)`,
    "",
    args.todaySummary,
  ];
  if (safeAsks.length > 0) {
    lines.push("", "Needs a reply:");
    for (const a of safeAsks.slice(0, 8)) {
      const who = a.assigneeEmail ? `assigned to ${a.assigneeEmail}` : `from ${a.owner}`;
      lines.push(`- [${a.container}] ${a.text.slice(0, 140)} (${who})`);
    }
  }
  if (args.overdueTasks.length > 0) {
    lines.push("", "Past Due Date on Monday:");
    for (const t of args.overdueTasks.slice(0, 8)) {
      lines.push(`- ${t.name} (${t.owner || "Unassigned"}, due ${t.dueDate || "unknown"}, ${t.boardName})`);
    }
  }
  if (args.activeCampaigns.length > 0) {
    lines.push("", "Campaigns:");
    for (const c of args.activeCampaigns.slice(0, 6)) {
      lines.push(`- ${c.slug} (${c.kind === "active" ? "Running" : "Draft in window"}${c.endsAt ? `, ends ${c.endsAt}` : ""})`);
    }
  }
  return {
    audience: "Shared team (meeting-safe)",
    includedPrivateCount: 0,
    text: lines.join("\n"),
  };
}
