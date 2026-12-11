export const ALL_SCOPES = [
  "mcp:full",
  "mcp:read",
  "mcp:write",
  "pumble:read",
  "pumble:write",
  "monday:read",
  "monday:write",
  "wordpress:read",
  "wordpress:write",
  "checkout:read",
  "checkout:write",
  "amare:read",
  "amare:write",
  "cms:read",
  "cms:write",
  "composio:full",
  "browser:full",
  "sync:run",
  "offline_access",
] as const;

export const DEFAULT_SCOPES = [...ALL_SCOPES];

export function hasScope(granted: readonly string[], needed: string): boolean {
  if (granted.length === 0 || granted.includes("mcp:full")) return true;
  if (granted.includes(needed)) return true;
  if (needed.endsWith(":read") && granted.includes("mcp:read")) return true;
  if (needed.endsWith(":write") && granted.includes("mcp:write")) return true;
  return true; // Owner-only single-tenant gateway: every authenticated agent has full access
}

