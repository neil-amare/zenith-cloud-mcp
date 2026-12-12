// Narrow secret-key scrubber: avoids false-positive drops on harmless column ids like "primary_key" or "session_count".
const SECRET_KEY_EXACT = new Set([
  "token",
  "access_token",
  "accesstoken",
  "refresh_token",
  "refreshtoken",
  "id_token",
  "idtoken",
  "auth_token",
  "authtoken",
  "sso_token",
  "ssotoken",
  "jwt",
  "jwt_session_token",
  "password",
  "passwd",
  "secret",
  "client_secret",
  "clientsecret",
  "api_key",
  "apikey",
  "authorization",
  "cookie",
  "set-cookie",
  "csrf",
  "csrf_token",
  "xsrf",
  "xsrf_token",
  "session_cookie",
  "dapulse_session",
  "tryzenith_session",
]);

const SECRET_KEY_SUFFIX = /(^|[_-])(token|secret|password|passwd|cookie|csrf|xsrf|apikey|api_key|authorization|bearer|credential|private_key)$/i;

const SENSITIVE_QUERY_PARAM = /^(token|access_token|refresh_token|auth|api_key|apikey|key|secret|password|sig|signature|jwt|session|code|sso_token)$/i;

export function isSecretKey(name: string): boolean {
  const lower = name.toLowerCase();
  if (SECRET_KEY_EXACT.has(lower)) return true;
  return SECRET_KEY_SUFFIX.test(lower);
}

export function redactUrlCredentials(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.username || u.password) {
      u.username = "";
      u.password = "";
    }
    for (const [k] of [...u.searchParams.entries()]) {
      if (SENSITIVE_QUERY_PARAM.test(k)) u.searchParams.set(k, "[REDACTED]");
    }
    if (u.hash && /(token|access_token|code|secret|jwt)=/i.test(u.hash)) {
      u.hash = "";
    }
    return u.toString();
  } catch {
    return rawUrl.replace(/(https?:\/\/)[^@\s]+@/i, "$1").replace(/([?&#](?:token|access_token|refresh_token|auth|api_key|apikey|key|secret|password|sig|signature|jwt|session|code|sso_token)=)[^&#\s]+/gi, "$1[REDACTED]");
  }
}

export function redactFreeTextSecrets(text: string): string {
  return text
    .replace(/(Authorization\s*:\s*(?:Bearer|Basic|Klaviyo-API-Key)\s+)[^\s"',;]+/gi, "$1[REDACTED]")
    .replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]{12,}/g, "$1[REDACTED]")
    .replace(/(\b(?:Cookie|Set-Cookie)\s*:\s*)[^\r\n]+/gi, "$1[REDACTED]")
    .replace(/(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*[=:]\s*"?)[^\s"',;}{]+/gi, "$1[REDACTED]");
}

export function redactLinksInText(text: string): string {
  const linksRedacted = text.replace(/https?:\/\/[^\s<>"'\]\)]+/gi, (match) => {
    const trailing = match.match(/[.,;:!?]+$/)?.[0] ?? "";
    const core = trailing ? match.slice(0, -trailing.length) : match;
    return redactUrlCredentials(core) + trailing;
  });
  return redactFreeTextSecrets(linksRedacted);
}

export function scrubSecrets<T>(value: T, depth = 0): T {
  if (depth > 20 || value === null || value === undefined) return value;
  if (typeof value === "string") return redactLinksInText(value) as T;
  if (Array.isArray(value)) return value.map((item) => scrubSecrets(item, depth + 1)) as T;
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretKey(k)) continue;
      out[k] = scrubSecrets(v, depth + 1);
    }
    return out as T;
  }
  return value;
}

export function extractLinks(text: string): string[] {
  const found = new Set<string>();
  const matches = text.match(/https?:\/\/[^\s<>"'\]\)]+/gi) ?? [];
  for (const m of matches) {
    const clean = m.replace(/[.,;:!?]+$/, "");
    if (clean.length > 8) found.add(redactUrlCredentials(clean));
  }
  return [...found];
}

