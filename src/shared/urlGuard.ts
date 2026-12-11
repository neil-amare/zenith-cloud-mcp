export function assertSameOriginPath(baseUrl: string, rawPath: string, requiredPrefix = "/"): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\\") || trimmed.includes("..") || /^https?:\/\//i.test(trimmed) || trimmed.startsWith("//") || trimmed.startsWith("@")) {
    throw new Error(`Invalid path: ${rawPath.slice(0, 80)}`);
  }
  // Decode percent-encoding until stable so %2e%2e or %5c cannot bypass traversal or prefix checks (AW-25)
  let decoded = trimmed;
  for (let i = 0; i < 4; i++) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      throw new Error(`Malformed percent-encoding in path: ${rawPath.slice(0, 80)}`);
    }
    if (next === decoded) break;
    decoded = next;
  }
  if (decoded.includes("\\") || decoded.includes("..") || decoded.includes("\0")) {
    throw new Error(`Blocked traversal in path: ${rawPath.slice(0, 80)}`);
  }
  const normalized = trimmed.startsWith("/") ? trimmed : "/" + trimmed;
  if (requiredPrefix !== "/" && !normalized.startsWith(requiredPrefix)) {
    throw new Error(`Path must start with ${requiredPrefix}`);
  }
  const base = new URL(baseUrl);
  const resolved = new URL(normalized, base);
  if (resolved.origin !== base.origin) {
    throw new Error(`Blocked cross-origin target: ${resolved.origin}`);
  }
  if (requiredPrefix !== "/" && !resolved.pathname.startsWith(requiredPrefix)) {
    throw new Error(`Resolved path escapes required prefix ${requiredPrefix}: ${resolved.pathname}`);
  }
  return resolved.toString();
}

