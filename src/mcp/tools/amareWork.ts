import { z } from "zod";
import type { AmareWorkConnector } from "../../connectors/amareWork.js";
import type { ToolRegistrar } from "./registrar.js";

const seg = (v: string) => encodeURIComponent(v);
const reqSeg = (v: string | undefined, label: string) => {
  const clean = String(v || "").trim();
  if (!clean) throw new Error(`${label} is required and must be non-empty`);
  return encodeURIComponent(clean);
};
const parseBool = (v: unknown) => v === true || v === 1 || v === "true";

async function stableDedupeKey(conversationId: string, text: string, threadRootId?: string): Promise<string> {
  // Stable 2-minute bucket so a retry after a 25s timeout reuses the exact same dedupeKey (AW-44)
  const bucket = Math.floor(Date.now() / 120_000);
  const raw = new TextEncoder().encode(`${conversationId}|${threadRootId || ""}|${bucket}|${text}`);
  const digest = await crypto.subtle.digest("SHA-256", raw);
  return Array.from(new Uint8Array(digest).slice(0, 16)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function registerAmareWorkTools(reg: ToolRegistrar, aw: AmareWorkConnector) {
  reg("amare_work_status", "amare_work", "Check Amare Work OAuth and Web API session status. Show times to the user in Philippine time (*PH).", {}, () => aw.status(), true);
  reg("amare_work_renew_oauth", "amare_work", "Renew Amare Work 30-day OAuth connection directly via the live web session.", {}, async () => {
    const diag = await aw.renewOAuthViaWebSessionDetailed();
    return {
      ok: Boolean(diag.creds),
      step: diag.step,
      detail: diag.detail,
      expiresAt: diag.creds ? new Date(diag.creds.expires_at_ms).toISOString() : null,
      connectionExpiresAt: diag.creds?.connection_expires_at ?? null,
    };
  });
  reg("amare_work_me", "amare_work", "Get signed-in Amare Work user profile and permissions.", {}, () => aw.callWebApi("/api/me"), true);
  reg("amare_work_native_list_tools", "amare_work", "List tools from Amare Work native MCP.", {}, () => aw.callNativeMcp("tools/list"), true);
  reg("amare_work_native_call", "amare_work", "Call any tool on Amare Work native MCP.", {
    name: z.string(),
    arguments: z.record(z.string(), z.unknown()).optional(),
  }, ({ name, arguments: toolArgs }) => aw.callNativeMcp("tools/call", { name, arguments: toolArgs || {} }));

  // Messages reads (exact /api/messages/... routes)
  reg("amare_work_list_conversations", "amare_work", "List Amare Work conversations (compact by default; pass full:true for raw metadata).", {
    full: z.boolean().optional(),
  }, async ({ full }) => {
    const raw = (await aw.callWebApi("/api/messages/conversations")) as { conversations?: Array<Record<string, unknown>> };
    if (full) return raw;
    const list = (raw?.conversations || []).map((c) => ({
      id: c.id,
      kind: c.kind,
      name: c.name || c.title,
      unread: Number(c.unread) || 0,
      archived: parseBool(c.archived),
      lastSeq: c.lastSeq,
    }));
    return { count: list.length, conversations: list };
  }, true);
  reg("amare_work_get_conversation", "amare_work", "Get one Amare Work conversation's details.", { conversationId: z.string() }, ({ conversationId }) => aw.callWebApi(`/api/messages/conversations/${seg(conversationId)}`), true);
  reg("amare_work_read_conversation", "amare_work", "Read posts/messages in an Amare Work conversation.", {
    conversationId: z.string(),
    beforeSeq: z.number().int().optional(),
  }, ({ conversationId, beforeSeq }) =>
    aw.callWebApi(`/api/messages/conversations/${seg(conversationId)}/posts${beforeSeq !== undefined ? `?before=${seg(String(beforeSeq))}` : ""}`), true);
  reg("amare_work_read_thread", "amare_work", "Read a message and every reply in its thread.", {
    messageId: z.string(),
  }, ({ messageId }) => aw.callWebApi(`/api/messages/posts/${seg(messageId)}/thread`), true);
  reg("amare_work_search_messages", "amare_work", "Search messages across Amare Work conversations (compact by default; pass full:true for raw posts).", {
    query: z.string(),
    limit: z.number().int().min(1).max(100).optional(),
    full: z.boolean().optional(),
  }, async ({ query, limit, full }) => {
    const raw = (await aw.callWebApi(`/api/messages/search?${new URLSearchParams({ q: query })}`)) as { results?: Array<{ post?: Record<string, unknown>; conversation?: Record<string, unknown> }> };
    if (full) return raw;
    const cap = Math.min(Math.max(limit ?? 20, 1), 100);
    const hits = (raw?.results || []).slice(0, cap).map((r) => ({
      id: r.post?.id,
      convId: r.conversation?.id || r.post?.conversationId,
      conv: r.conversation?.name || r.conversation?.title,
      by: (r.post?.author as { name?: string } | undefined)?.name,
      at: r.post?.createdAt,
      body: String(r.post?.body || "").slice(0, 320),
    }));
    return { total: raw?.results?.length ?? hits.length, results: hits };
  }, true);
  reg("amare_work_mentions_and_unreads", "amare_work", "Get recent mentions and unread conversations.", {}, async () => {
    const [mRes, cRes] = await Promise.allSettled([aw.callWebApi("/api/messages/mentions"), aw.callWebApi("/api/messages/conversations")]);
    const list = cRes.status === "fulfilled" ? ((cRes.value as { conversations?: Array<{ unread?: unknown }> })?.conversations || []) : [];
    return {
      mentions: mRes.status === "fulfilled" ? ((mRes.value as { mentions?: unknown })?.mentions ?? mRes.value) : null,
      ...(mRes.status === "rejected" ? { mentionsError: String(mRes.reason) } : {}),
      unread: list.filter((c) => (Number(c.unread) || 0) > 0),
      ...(cRes.status === "rejected" ? { conversationsError: String(cRes.reason) } : {}),
    };
  }, true);
  reg("amare_work_conversation_members", "amare_work", "List members of an Amare Work conversation.", { conversationId: z.string() }, ({ conversationId }) => aw.callWebApi(`/api/messages/conversations/${seg(conversationId)}/members`), true);
  reg("amare_work_conversation_pins", "amare_work", "List pinned messages in a conversation.", { conversationId: z.string() }, ({ conversationId }) => aw.callWebApi(`/api/messages/conversations/${seg(conversationId)}/pins`), true);
  reg("amare_work_conversation_files", "amare_work", "List files shared in a conversation.", { conversationId: z.string() }, ({ conversationId }) => aw.callWebApi(`/api/messages/conversations/${seg(conversationId)}/files`), true);
  reg("amare_work_list_threads", "amare_work", "List followed threads with newest replies first.", {}, () => aw.callWebApi("/api/messages/threads"), true);
  reg("amare_work_list_saved", "amare_work", "List saved messages (open or done).", { tab: z.enum(["open", "done"]).optional() }, ({ tab }) => aw.callWebApi(`/api/messages/saved?tab=${tab === "done" ? "done" : "open"}`), true);
  reg("amare_work_list_drafts", "amare_work", "List unsent message drafts.", {}, () => aw.callWebApi("/api/messages/drafts"), true);
  reg("amare_work_list_sections", "amare_work", "List sidebar sections.", {}, () => aw.callWebApi("/api/messages/sections"), true);
  reg("amare_work_search_people", "amare_work", "Search people in Amare Work by name.", { query: z.string().optional() }, ({ query }) => aw.callWebApi(`/api/messages/people?${new URLSearchParams({ q: query || "" })}`), true);

  // Messages writes (human-style web posts with dedupeKey)
  reg("amare_work_send_message", "amare_work", "Send a message or thread reply in Amare Work (posted via web with human attribution).", {
    conversationId: z.string().min(1),
    text: z.string(),
    threadRootId: z.string().optional(),
    confirmBroadcast: z.boolean().optional(),
    dedupeKey: z.string().optional(),
  }, async ({ conversationId, text, threadRootId, confirmBroadcast, dedupeKey }) => {
    const key = dedupeKey?.trim() || (await stableDedupeKey(conversationId, text, threadRootId));
    return aw.callWebApi(`/api/messages/conversations/${reqSeg(conversationId, "conversationId")}/posts`, {
      method: "POST",
      body: {
        body: text,
        dedupeKey: key,
        ...(threadRootId ? { threadRootId } : {}),
        ...(confirmBroadcast ? { confirmBroadcast: true } : {}),
      },
    });
  });
  reg("amare_work_edit_message", "amare_work", "Edit an Amare Work message.", {
    messageId: z.string(),
    text: z.string(),
  }, ({ messageId, text }) => aw.callWebApi(`/api/messages/posts/${seg(messageId)}`, { method: "PATCH", body: { body: text } }));
  reg("amare_work_delete_message", "amare_work", "Delete an Amare Work message.", {
    messageId: z.string(),
  }, ({ messageId }) => aw.callWebApi(`/api/messages/posts/${seg(messageId)}`, { method: "DELETE" }));
  reg("amare_work_react", "amare_work", "Add or remove an emoji reaction on an Amare Work message.", {
    action: z.enum(["add", "remove"]),
    messageId: z.string().min(1),
    emoji: z.string().min(1),
  }, ({ action, messageId, emoji }) =>
    aw.callWebApi(`/api/messages/posts/${reqSeg(messageId, "messageId")}/reactions/${reqSeg(emoji, "emoji")}`, { method: action === "add" ? "PUT" : "DELETE" }));
  reg("amare_work_pin_message", "amare_work", "Pin or unpin an Amare Work message.", {
    messageId: z.string(),
    pinned: z.boolean(),
  }, ({ messageId, pinned }) => aw.callWebApi(`/api/messages/posts/${seg(messageId)}/pin`, { method: pinned ? "PUT" : "DELETE" }));
  reg("amare_work_follow_thread", "amare_work", "Follow or unfollow an Amare Work thread.", {
    messageId: z.string(),
    following: z.boolean(),
  }, ({ messageId, following }) => aw.callWebApi(`/api/messages/posts/${seg(messageId)}/follow`, { method: "PUT", body: { following } }));
  reg("amare_work_save_message", "amare_work", "Save, update, or remove a saved message.", {
    action: z.enum(["save", "update", "remove"]),
    messageId: z.string(),
    done: z.boolean().optional(),
    remindAt: z.string().optional(),
  }, ({ action, messageId, done, remindAt }) => {
    if (action === "remove") return aw.callWebApi(`/api/messages/saved/${seg(messageId)}`, { method: "DELETE" });
    if (action === "update") return aw.callWebApi(`/api/messages/saved/${seg(messageId)}`, { method: "PATCH", body: { ...(done !== undefined ? { done } : {}), ...(remindAt ? { remindAt } : {}) } });
    return aw.callWebApi(`/api/messages/posts/${seg(messageId)}/save`, { method: "PUT", body: remindAt ? { remindAt } : {} });
  });
  reg("amare_work_draft", "amare_work", "Write or delete a message draft.", {
    action: z.enum(["write", "delete"]),
    conversationId: z.string(),
    threadRootId: z.string().optional(),
    text: z.string().optional(),
  }, ({ action, conversationId, threadRootId, text }) => {
    if (action === "delete") {
      const qs = new URLSearchParams({ conversationId, ...(threadRootId ? { threadRootId } : {}) });
      return aw.callWebApi(`/api/messages/drafts?${qs}`, { method: "DELETE" });
    }
    return aw.callWebApi("/api/messages/drafts", {
      method: "PUT",
      body: { conversationId, threadRootId: threadRootId ?? null, text: text || "", chosen: [], fileIds: [], device: "laptop" },
    });
  });
  reg("amare_work_mark_read", "amare_work", "Mark an Amare Work conversation read.", {
    conversationId: z.string().min(1),
    seq: z.number().int().optional(),
  }, async ({ conversationId, seq }) => {
    const resolvedSeq = seq ?? ((await aw.callWebApi(`/api/messages/conversations/${reqSeg(conversationId, "conversationId")}`)) as { conversation?: { lastSeq?: number } })?.conversation?.lastSeq;
    if (typeof resolvedSeq !== "number" || !Number.isFinite(resolvedSeq)) {
      throw new Error("Could not resolve seq for amare_work_mark_read; pass seq explicitly");
    }
    return aw.callWebApi(`/api/messages/conversations/${reqSeg(conversationId, "conversationId")}/read`, { method: "POST", body: { seq: resolvedSeq } });
  });
  reg("amare_work_open_dm", "amare_work", "Open or reuse a DM or group DM with user ids.", {
    userIds: z.array(z.string()).min(1).max(8),
  }, ({ userIds }) => aw.callWebApi("/api/messages/dms", { method: "POST", body: { userIds } }));
  reg("amare_work_channel_manage", "amare_work", "Create, update, join, leave, or manage members of an Amare Work channel.", {
    action: z.enum(["create", "update", "join", "leave", "add_members", "remove_member"]),
    conversationId: z.string().optional(),
    name: z.string().optional(),
    kind: z.enum(["public", "private"]).optional(),
    topic: z.string().optional(),
    description: z.string().optional(),
    postOnly: z.boolean().optional(),
    archived: z.boolean().optional(),
    userIds: z.array(z.string()).optional(),
    removeUserId: z.string().optional(),
  }, (a) => {
    if (a.action === "create") {
      return aw.callWebApi("/api/messages/channels", {
        method: "POST",
        body: { kind: a.kind || "private", name: a.name || "", topic: a.topic || "", postOnly: Boolean(a.postOnly), memberIds: a.userIds || [] },
      });
    }
    const id = reqSeg(a.conversationId, "conversationId");
    if (a.action === "update") {
      return aw.callWebApi(`/api/messages/conversations/${id}`, {
        method: "PATCH",
        body: {
          ...(a.name !== undefined ? { name: a.name } : {}),
          ...(a.topic !== undefined ? { topic: a.topic } : {}),
          ...(a.description !== undefined ? { description: a.description } : {}),
          ...(a.postOnly !== undefined ? { postOnly: a.postOnly } : {}),
          ...(a.archived !== undefined ? { archived: a.archived } : {}),
        },
      });
    }
    if (a.action === "join" || a.action === "leave") {
      return aw.callWebApi(`/api/messages/conversations/${id}/${a.action}`, { method: "POST", body: {} });
    }
    if (a.action === "add_members") {
      if (!a.userIds || a.userIds.length === 0) throw new Error("userIds must contain at least one user id for add_members");
      return aw.callWebApi(`/api/messages/conversations/${id}/members`, { method: "POST", body: { userIds: a.userIds } });
    }
    return aw.callWebApi(`/api/messages/conversations/${id}/members/${reqSeg(a.removeUserId, "removeUserId")}`, { method: "DELETE" });
  });

  // Drive, Teams, Tech Desk, Status, Help, Notifications, Connections
  reg("amare_work_drive", "amare_work", "List, search, inspect, rename, or delete Amare Work Files/Drive items.", {
    action: z.enum(["list", "search", "get", "rename", "delete"]).optional(),
    query: z.string().optional(),
    itemId: z.string().optional(),
    name: z.string().optional(),
    description: z.string().optional(),
  }, ({ action, query, itemId, name, description }) => {
    const mode = action || (itemId ? "get" : query ? "search" : "list");
    if (mode === "search") return aw.callWebApi(`/api/drive/search?${new URLSearchParams({ q: query || "" })}`);
    if (mode === "get") return aw.callWebApi(`/api/drive/items/${reqSeg(itemId, "itemId")}`);
    if (mode === "rename") return aw.callWebApi(`/api/drive/items/${reqSeg(itemId, "itemId")}`, { method: "PATCH", body: { ...(name ? { name } : {}), ...(description ? { description } : {}) } });
    if (mode === "delete") return aw.callWebApi(`/api/drive/items/${reqSeg(itemId, "itemId")}`, { method: "DELETE" });
    return aw.callWebApi("/api/drive");
  });
  reg("amare_work_teams", "amare_work", "List teams or get one team with its members.", {
    teamId: z.string().optional(),
    archived: z.boolean().optional(),
  }, ({ teamId, archived }) => teamId ? aw.callWebApi(`/api/teams/${seg(teamId)}`) : aw.callWebApi(`/api/teams${archived ? "?archived=1" : ""}`), true);
  reg("amare_work_requests", "amare_work", "List, read, create, or comment on Tech Desk requests.", {
    action: z.enum(["list", "get", "create", "comment"]).optional(),
    requestId: z.string().optional(),
    kind: z.enum(["problem", "idea"]).optional(),
    title: z.string().optional(),
    details: z.string().optional(),
    area: z.string().optional(),
    urgency: z.string().optional(),
    comment: z.string().optional(),
  }, async (a) => {
    const mode = a.action || (a.requestId ? "get" : "list");
    if (mode === "get") return aw.callWebApi(`/api/requests/${seg(a.requestId || "")}`);
    if (mode === "create") return aw.callWebApi("/api/requests", { method: "POST_FORM", body: { kind: a.kind || "problem", title: a.title || "", details: a.details || "", area: a.area || "other", urgency: a.urgency || "later" } });
    if (mode === "comment") return aw.callWebApi(`/api/requests/${seg(a.requestId || "")}/events`, { method: "POST_FORM", body: { body: a.comment || "" } });
    const [mine, needs] = await Promise.all([aw.callWebApi("/api/requests?scope=mine"), aw.callWebApi("/api/requests/needs")]);
    return { mine, needs };
  });
  reg("amare_work_presence", "amare_work", "Get presence status or set yourself away/back.", {
    away: z.boolean().optional(),
    reason: z.string().optional(),
  }, ({ away, reason }) => {
    if (away === undefined) return aw.callWebApi("/api/status");
    return away ? aw.callWebApi("/api/status/away", { method: "POST", body: { reason: reason ?? null } }) : aw.callWebApi("/api/status/back", { method: "POST" });
  });
  reg("amare_work_help", "amare_work", "List, search, or read Amare Work Help pages.", {
    pageId: z.string().optional(),
    query: z.string().optional(),
  }, ({ pageId, query }) => pageId ? aw.callWebApi(`/api/help/${seg(pageId)}`) : query ? aw.callWebApi(`/api/help/search?${new URLSearchParams({ q: query })}`) : aw.callWebApi("/api/help"), true);
  reg("amare_work_notifications_and_connections", "amare_work", "Read notification settings and connected apps.", {}, async () => {
    const [notifications, connections] = await Promise.all([aw.callWebApi("/api/notifications"), aw.callWebApi("/api/connections")]);
    return { notifications, connections };
  }, true);
  reg("amare_work_web_api", "amare_work", "Full-access Amare Work web API request (GET, POST, PUT, PATCH, DELETE, POST_FORM) for any /api/* route.", {
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "POST_FORM"]),
    path: z.string(),
    body: z.unknown().optional(),
  }, ({ method, path, body }) => aw.callWebApi(path, { method, body }));
}

