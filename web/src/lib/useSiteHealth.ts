import * as React from "react";
import type { SiteHealthSummary } from "../../../src/watchdog/types";

function validUntil(health: SiteHealthSummary | null, now: number) {
  if (!health || !Array.isArray(health.targets) || !health.counts || !health.performance ||
      !Array.isArray(health.migrations?.pairs) || !Array.isArray(health.incidents)) return 0;
  const generated = Date.parse(health.generatedAt);
  if (!Number.isFinite(generated) || generated > now + 60_000) return 0;
  return health.targets.reduce((deadline, target) => {
    if (!target) return 0;
    if (target.stale || target.currentUntilMs === undefined || !target.checkedPh) return deadline;
    if (target.currentUntilMs === null || !Number.isFinite(target.currentUntilMs)) return 0;
    return Math.min(deadline, target.currentUntilMs);
  }, generated + 90_000);
}

export function useSiteHealth(initial: SiteHealthSummary | null) {
  const [health, setHealth] = React.useState(initial);
  const [delayed, setDelayed] = React.useState(() => validUntil(initial, Date.now()) <= Date.now());
  const [refreshing, setRefreshing] = React.useState(false);
  const active = React.useRef<AbortController | null>(null);
  const latest = React.useRef(delayed ? 0 : Date.parse(initial?.generatedAt || ""));

  const reload = React.useCallback(async (force = false) => {
    if (active.current && !force) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setRefreshing(true);
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(`/api/site-health${force ? "?force=1" : ""}`, {
        cache: "no-store", signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body: { siteHealth?: SiteHealthSummary } = await response.json();
      if (active.current !== controller) return;
      const next = body.siteHealth;
      const now = Date.now();
      if (!next || validUntil(next, now) <= now || Date.parse(next.generatedAt) < latest.current ||
          now - Date.parse(next.generatedAt) >= 60_000) {
        throw new Error("Waiting for current website checks");
      }
      latest.current = Date.parse(next.generatedAt);
      setHealth(next);
      setDelayed(false);
    } catch (error) {
      if (active.current === controller) {
        setDelayed(true);
        throw error;
      }
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setRefreshing(false);
      }
    }
  }, []);

  React.useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (validUntil(health, Date.now()) <= Date.now()) setDelayed(true);
      if (navigator.onLine) void reload().catch(() => {});
    };
    const offline = () => setDelayed(true);
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) tick();
    };
    const now = Date.now();
    const expires = validUntil(health, now);
    const next = Math.min(expires, Date.parse(health?.generatedAt || "") + 60_000);
    const timer = refreshing ? undefined : window.setTimeout(tick, delayed ? 10_000 : Math.max(0, next - now));
    const expiry = delayed ? undefined : window.setTimeout(offline, Math.max(0, expires - now));
    window.addEventListener("offline", offline);
    window.addEventListener("online", tick);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(expiry);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", tick);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [health, delayed, refreshing, reload]);

  React.useEffect(() => {
    if (validUntil(initial, Date.now()) <= Date.now()) void reload().catch(() => {});
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [initial, reload]);

  return { health, delayed, refreshing, reload };
}
