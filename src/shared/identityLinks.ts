import { WORKSPACE_USER_ID } from "./users.js";

export async function upsertVerifiedIdentityLink(
  db: D1Database,
  args: {
    userId: string;
    service: string;
    workspaceRef?: string;
    externalId: string;
    externalEmail?: string;
    displayName?: string;
    verifiedBy?: "provider_api" | "admin_confirmed" | "user_confirmed";
  },
): Promise<void> {
  if (!args.userId || args.userId === WORKSPACE_USER_ID || !args.externalId) return;
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO user_identity_links (user_id, service, workspace_ref, external_id, external_email, display_name, verified_by, status, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'confirmed', ?8)
       ON CONFLICT(user_id, service, workspace_ref) DO UPDATE SET
         external_id = excluded.external_id,
         external_email = COALESCE(NULLIF(excluded.external_email, ''), user_identity_links.external_email),
         display_name = COALESCE(NULLIF(excluded.display_name, ''), user_identity_links.display_name),
         verified_by = excluded.verified_by,
         status = 'confirmed',
         updated_at = excluded.updated_at`,
    )
    .bind(
      args.userId,
      args.service,
      args.workspaceRef || "",
      String(args.externalId).trim(),
      String(args.externalEmail || "").trim().toLowerCase(),
      String(args.displayName || "").trim(),
      args.verifiedBy || "provider_api",
      now,
    )
    .run()
    .catch(() => {});
}

export async function revokeIdentityLink(db: D1Database, userId: string, service: string): Promise<void> {
  if (!userId || userId === WORKSPACE_USER_ID) return;
  await db
    .prepare("DELETE FROM user_identity_links WHERE user_id = ?1 AND service = ?2")
    .bind(userId, service)
    .run()
    .catch(() => {});
}
