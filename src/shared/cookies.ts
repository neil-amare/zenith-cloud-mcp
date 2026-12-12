export function mergeSetCookies(existingHeader: string, setCookies: readonly string[]): { header: string; changed: boolean } {
  const map = new Map<string, string>();
  for (const part of existingHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
  }
  let changed = false;
  for (const sc of setCookies) {
    const segments = sc.split(";").map((s) => s.trim());
    const pair = segments[0] || "";
    const idx = pair.indexOf("=");
    if (idx > 0) {
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      const attrs = segments.slice(1).map((a) => a.toLowerCase());
      const expiredMaxAge = attrs.some((a) => {
        if (!a.startsWith("max-age=")) return false;
        const n = Number(a.slice(8));
        return Number.isFinite(n) && n <= 0;
      });
      const expiredDate = attrs.some((a) => {
        if (!a.startsWith("expires=")) return false;
        const ms = Date.parse(a.slice(8));
        return Number.isFinite(ms) && ms <= Date.now();
      });
      const cleared = !v || expiredMaxAge || expiredDate;
      if (cleared) {
        if (map.has(k)) {
          map.delete(k);
          changed = true;
        }
      } else if (map.get(k) !== v) {
        map.set(k, v);
        changed = true;
      }
    }
  }
  const header = [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  return { header, changed };
}

export function extractSetCookies(headers: Headers): string[] {
  const fn = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  return typeof fn === "function" ? fn.call(headers) : [];
}

