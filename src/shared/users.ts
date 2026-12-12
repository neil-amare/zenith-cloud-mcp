import { randomToken, sha256Hex, timingSafeEqual, toBase64Url } from "./crypto.js";

export const WORKSPACE_USER_ID = "__workspace__";

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  status: "active" | "disabled";
  sessionVersion: number;
  createdAt: string;
  lastLoginAt: string | null;
}

const textEncoder = new TextEncoder();

export function normalizeEmail(raw: string): string {
  return String(raw || "").trim().toLowerCase();
}

export function isAllowedEmail(email: string, allowedDomainsCsv: string | undefined): boolean {
  const clean = normalizeEmail(email);
  const at = clean.indexOf("@");
  if (at <= 0 || at === clean.length - 1) return false;
  const domains = String(allowedDomainsCsv || "amaregroup.ph")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
  if (domains.length === 0 || domains.includes("*")) return true;
  const domain = clean.slice(at + 1);
  return domains.includes(domain);
}

export async function hashPassword(password: string, existingSalt?: string): Promise<{ hash: string; salt: string }> {
  const salt = existingSalt || randomToken(16);
  const keyMat = await crypto.subtle.importKey("raw", textEncoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: textEncoder.encode(salt), iterations: 100_000, hash: "SHA-256" },
    keyMat,
    256,
  );
  return { hash: toBase64Url(new Uint8Array(bits)), salt };
}

export async function verifyPassword(password: string, salt: string, expectedHash: string): Promise<boolean> {
  const { hash } = await hashPassword(password, salt);
  return timingSafeEqual(hash, expectedHash);
}

export async function getUserByEmail(db: D1Database, email: string): Promise<(UserRecord & { passwordHash: string; passwordSalt: string; totpSecret: string | null }) | null> {
  const row = await db
    .prepare("SELECT id, email, name, role, password_hash, password_salt, totp_secret, status, COALESCE(session_version, 1) as session_version, created_at, last_login_at FROM users WHERE email = ?1")
    .bind(normalizeEmail(email))
    .first<{
      id: string;
      email: string;
      name: string;
      role: string;
      password_hash: string;
      password_salt: string;
      totp_secret: string | null;
      status: string;
      session_version: number;
      created_at: string;
      last_login_at: string | null;
    }>();
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role === "admin" ? "admin" : "member",
    status: row.status === "disabled" ? "disabled" : "active",
    sessionVersion: Number(row.session_version || 1),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
    totpSecret: row.totp_secret,
  };
}

export async function getUserById(db: D1Database, userId: string): Promise<UserRecord | null> {
  const row = await db
    .prepare("SELECT id, email, name, role, status, COALESCE(session_version, 1) as session_version, created_at, last_login_at FROM users WHERE id = ?1")
    .bind(userId)
    .first<{ id: string; email: string; name: string; role: string; status: string; session_version: number; created_at: string; last_login_at: string | null }>();
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role === "admin" ? "admin" : "member",
    status: row.status === "disabled" ? "disabled" : "active",
    sessionVersion: Number(row.session_version || 1),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

export async function createUser(
  db: D1Database,
  args: { email: string; name?: string; password: string; role?: "admin" | "member" },
): Promise<UserRecord> {
  const email = normalizeEmail(args.email);
  const id = `usr_${randomToken(12)}`;
  const now = new Date().toISOString();
  const { hash, salt } = await hashPassword(args.password);
  const role = args.role || "member";
  const name = (args.name || email.split("@")[0]).trim();
  await db
    .prepare(
      `INSERT INTO users (id, email, name, role, password_hash, password_salt, status, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', ?7)`,
    )
    .bind(id, email, name, role, hash, salt, now)
    .run();
  return { id, email, name, role, status: "active", sessionVersion: 1, createdAt: now, lastLoginAt: null };
}

export async function touchUserLogin(db: D1Database, userId: string): Promise<void> {
  await db.prepare("UPDATE users SET last_login_at = ?1 WHERE id = ?2").bind(new Date().toISOString(), userId).run().catch(() => {});
}

export async function listAllUsers(db: D1Database): Promise<UserRecord[]> {
  const rows = await db
    .prepare("SELECT id, email, name, role, status, COALESCE(session_version, 1) as session_version, created_at, last_login_at FROM users ORDER BY created_at ASC LIMIT 200")
    .all<{ id: string; email: string; name: string; role: string; status: string; session_version: number; created_at: string; last_login_at: string | null }>();
  return rows.results.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role === "admin" ? "admin" : "member",
    status: r.status === "disabled" ? "disabled" : "active",
    sessionVersion: Number(r.session_version || 1),
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at,
  }));
}

export async function updateUserAccess(
  db: D1Database,
  targetUserId: string,
  patch: { role?: "admin" | "member"; status?: "active" | "disabled" },
): Promise<void> {
  if (patch.role) {
    await db
      .prepare("UPDATE users SET role = ?1, session_version = COALESCE(session_version, 1) + 1 WHERE id = ?2")
      .bind(patch.role, targetUserId)
      .run();
  }
  if (patch.status) {
    if (patch.status === "disabled") {
      await db.prepare("UPDATE users SET status = 'disabled', session_version = COALESCE(session_version, 1) + 1 WHERE id = ?1").bind(targetUserId).run();
      await db.prepare("UPDATE user_api_tokens SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL").bind(new Date().toISOString(), targetUserId).run();
    } else {
      await db.prepare("UPDATE users SET status = 'active' WHERE id = ?1").bind(targetUserId).run();
    }
  }
}

export async function mintUserApiToken(
  db: D1Database,
  userId: string,
  label = "agent-cli",
): Promise<{ id: string; token: string; prefix: string; label: string; createdAt: string }> {
  const rawToken = `zmcp_${randomToken(30)}`;
  const tokenHash = await sha256Hex(rawToken);
  const prefix = rawToken.slice(0, 12);
  const id = `tok_${randomToken(10)}`;
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO user_api_tokens (id, user_id, label, token_hash, token_prefix, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
    .bind(id, userId, label.slice(0, 60), tokenHash, prefix, now)
    .run();
  return { id, token: rawToken, prefix, label, createdAt: now };
}

export async function listUserApiTokens(db: D1Database, userId: string) {
  const rows = await db
    .prepare(
      "SELECT id, label, token_prefix, created_at, last_used_at, revoked_at FROM user_api_tokens WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 30",
    )
    .bind(userId)
    .all<{ id: string; label: string; token_prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null }>();
  return rows.results;
}

export async function revokeUserApiToken(db: D1Database, userId: string, tokenId: string): Promise<boolean> {
  const res = await db
    .prepare("UPDATE user_api_tokens SET revoked_at = ?1 WHERE id = ?2 AND user_id = ?3 AND revoked_at IS NULL")
    .bind(new Date().toISOString(), tokenId, userId)
    .run();
  return Number(res.meta?.changes || 0) > 0;
}

export async function resolveUserByApiToken(db: D1Database, rawToken: string): Promise<UserRecord | null> {
  if (!rawToken || !rawToken.startsWith("zmcp_")) return null;
  const tokenHash = await sha256Hex(rawToken);
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.status, COALESCE(u.session_version, 1) as session_version, u.created_at, u.last_login_at, t.id as token_id
       FROM user_api_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?1 AND t.revoked_at IS NULL AND u.status = 'active'`,
    )
    .bind(tokenHash)
    .first<{
      id: string;
      email: string;
      name: string;
      role: string;
      status: string;
      session_version: number;
      created_at: string;
      last_login_at: string | null;
      token_id: string;
    }>();
  if (!row) return null;
  await db.prepare("UPDATE user_api_tokens SET last_used_at = ?1 WHERE id = ?2").bind(new Date().toISOString(), row.token_id).run().catch(() => {});
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role === "admin" ? "admin" : "member",
    status: "active",
    sessionVersion: Number(row.session_version || 1),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}
export async function updateUserPassword(db: D1Database, userId: string, newPassword: string): Promise<void> {
  const { hash, salt } = await hashPassword(newPassword);
  await db
    .prepare("UPDATE users SET password_hash = ?1, password_salt = ?2, session_version = COALESCE(session_version, 1) + 1 WHERE id = ?3")
    .bind(hash, salt, userId)
    .run();
  // Revoke existing personal API tokens on password reset so compromised tokens cannot survive
  await db
    .prepare("UPDATE user_api_tokens SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL")
    .bind(new Date().toISOString(), userId)
    .run()
    .catch(() => {});
}

export async function listActiveUsersWithService(
  db: D1Database,
  services: readonly string[],
): Promise<Array<{ id: string; email: string }>> {
  if (services.length === 0) return [];
  const placeholders = services.map((_, idx) => `?${idx + 1}`).join(", ");
  const rows = await db
    .prepare(
      `SELECT DISTINCT u.id, u.email
       FROM users u
       JOIN user_credentials c ON c.user_id = u.id
       WHERE u.status = 'active' AND c.service IN (${placeholders})
       ORDER BY u.id ASC
       LIMIT 200`,
    )
    .bind(...services)
    .all<{ id: string; email: string }>();
  return rows.results;
}
