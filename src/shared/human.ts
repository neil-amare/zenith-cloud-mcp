export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function humanPause(minMs = 180, maxMs = 520): Promise<void> {
  const span = Math.max(0, maxMs - minMs);
  const delay = minMs + Math.floor(Math.random() * (span + 1));
  await sleep(delay);
}

export const HUMAN_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export function humanHeaders(origin: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    "User-Agent": HUMAN_UA,
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    Origin: origin,
    Referer: origin.endsWith("/") ? origin : origin + "/",
    ...extra,
  };
}

