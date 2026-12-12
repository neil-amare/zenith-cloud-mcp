import { PORTAL_DATA_ELEMENT_ID, type PortalData } from "../../../src/auth/portalData";

/** Reads the JSON bootstrap the auth Worker embeds in every portal page. */
export function readPortalData(): PortalData | null {
  const el = document.getElementById(PORTAL_DATA_ELEMENT_ID);
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as PortalData;
  } catch {
    return null;
  }
}

/** Drops one-shot query params (flash, error, reveal) so a reload does not replay them. */
export function consumeQueryParams(keys: string[]): void {
  const url = new URL(window.location.href);
  let changed = false;
  for (const k of keys) {
    if (url.searchParams.has(k)) {
      url.searchParams.delete(k);
      changed = true;
    }
  }
  if (changed) window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}
