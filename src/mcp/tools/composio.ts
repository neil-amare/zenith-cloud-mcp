import { z } from "zod";
import type { ComposioConnector } from "../../connectors/composio.js";
import type { ToolRegistrar } from "./registrar.js";

export function registerComposioTools(reg: ToolRegistrar, composio: ComposioConnector, defaultUserEmail?: string, isAdmin = false) {
  const resolveUid = (explicit?: string) => {
    const uid = isAdmin ? (explicit || defaultUserEmail) : defaultUserEmail;
    if (!uid) throw new Error("Pass userId or sign in with your @amaregroup.ph account so Gmail/Drive scopes to your mailbox.");
    return uid;
  };
  reg("composio_list_accounts", "composio", "List all connected accounts in Composio (Gmail, Drive, Docs, Sheets, Calendar, Meet, Tasks, GitHub, Cloudflare, etc.).", {
    toolkitSlug: z.string().optional(),
    userId: z.string().optional(),
  }, ({ toolkitSlug, userId }) => composio.listConnectedAccounts(toolkitSlug, resolveUid(userId)), true);

  reg("composio_search_tools", "composio", "Search any tool across Composio's 1,500+ app catalog by toolkit or keyword.", {
    toolkit: z.string().optional(),
    search: z.string().optional(),
    limit: z.number().int().optional(),
  }, (a) => composio.searchTools(a), true);

  reg("composio_execute_tool", "composio", "Execute any Composio tool directly by slug (scoped to your own account unless admin).", {
    toolSlug: z.string(),
    connectedAccountId: z.string().optional(),
    userId: z.string().optional(),
    arguments: z.record(z.string(), z.unknown()).optional(),
  }, (a) => {
    if (!isAdmin) {
      const uid = resolveUid(a.userId);
      return composio.executeTool({ ...a, userId: uid, connectedAccountId: undefined });
    }
    return composio.executeTool(a);
  });

  reg("composio_proxy_execute", "composio", "Send any authenticated HTTP request directly to a Composio-connected app API (admin only).", {
    connectedAccountId: z.string(),
    endpoint: z.string(),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional(),
    body: z.unknown().optional(),
  }, (a) => {
    if (!isAdmin) throw new Error("Admin access required for raw proxy calls");
    return composio.proxyExecute(a);
  });

  // First-class Gmail CRUD helpers (auto-resolves active connected account)
  reg("gmail_search_emails", "gmail", "Search Gmail messages (compact metadata by default; pass includeBody:true for full message text).", {
    query: z.string(),
    maxResults: z.number().int().min(1).max(200).optional(),
    pageToken: z.string().optional(),
    includeBody: z.boolean().optional(),
    userId: z.string().optional(),
    connectedAccountId: z.string().optional(),
  }, async ({ query, maxResults, pageToken, includeBody, userId, connectedAccountId }) => {
    const uid = resolveUid(userId);
    let acctId = connectedAccountId;
    if (!acctId) {
      const accts = await composio.listConnectedAccounts("gmail", uid);
      acctId = accts.accounts[0]?.id as string | undefined;
    }
    const raw = (await composio.executeTool({
      toolSlug: "GMAIL_FETCH_EMAILS",
      connectedAccountId: acctId,
      userId: uid,
      arguments: {
        query,
        max_results: maxResults ?? 20,
        verbose: Boolean(includeBody),
        ...(pageToken ? { page_token: pageToken } : {}),
      },
    })) as { data?: { messages?: Array<Record<string, unknown>>; nextPageToken?: string } };
    if (includeBody) return raw;
    const msgs = (raw?.data?.messages || []).map((m) => ({
      id: m.messageId || m.id,
      threadId: m.threadId,
      from: m.sender,
      subject: m.subject,
      ts: m.messageTimestamp,
      labels: m.labelIds,
      snippet: String(m.preview?.toString?.() || m.messageText || "").replace(/\s+/g, " ").slice(0, 180),
    }));
    return { count: msgs.length, nextPageToken: raw?.data?.nextPageToken || null, messages: msgs };
  }, true);

  reg("gmail_get_thread", "gmail", "Fetch a full Gmail thread by threadId.", {
    threadId: z.string(),
    userId: z.string().optional(),
    connectedAccountId: z.string().optional(),
  }, async ({ threadId, userId, connectedAccountId }) => {
    const uid = resolveUid(userId);
    let acctId = connectedAccountId;
    if (!acctId) {
      const accts = await composio.listConnectedAccounts("gmail", uid);
      acctId = accts.accounts[0]?.id as string | undefined;
    }
    return composio.executeTool({
      toolSlug: "GMAIL_FETCH_MESSAGE_BY_THREAD_ID",
      connectedAccountId: acctId,
      userId: uid,
      arguments: { thread_id: threadId },
    });
  }, true);

  reg("gmail_send_or_draft", "gmail", "Send an email or create a Gmail draft.", {
    mode: z.enum(["send", "draft"]),
    to: z.string(),
    subject: z.string(),
    body: z.string(),
    isHtml: z.boolean().optional(),
    cc: z.array(z.string()).optional(),
    threadId: z.string().optional(),
    userId: z.string().optional(),
    connectedAccountId: z.string().optional(),
  }, async ({ mode, to, subject, body, isHtml, cc, threadId, userId, connectedAccountId }) => {
    const uid = resolveUid(userId);
    let acctId = connectedAccountId;
    if (!acctId) {
      const accts = await composio.listConnectedAccounts("gmail", uid);
      acctId = accts.accounts[0]?.id as string | undefined;
    }
    const slug = mode === "send" ? "GMAIL_SEND_EMAIL" : "GMAIL_CREATE_EMAIL_DRAFT";
    return composio.executeTool({
      toolSlug: slug,
      connectedAccountId: acctId,
      userId: uid,
      arguments: {
        recipient_email: to,
        subject,
        body,
        is_html: Boolean(isHtml),
        ...(cc?.length ? { cc } : {}),
        ...(threadId ? { thread_id: threadId } : {}),
      },
    });
  });

  // First-class Drive + Docs + Sheets across ALL active connected accounts
  reg("drive_search_all_accounts", "drive", "Search Google Drive files across ALL connected Composio Drive accounts (finds both work and briefs accounts).", {
    query: z.string(),
    pageSize: z.number().int().min(1).max(100).optional(),
  }, async ({ query, pageSize }) => {
    const accts = await composio.listConnectedAccounts("googledrive");
    const active = accts.accounts.filter((a) => a.status === "ACTIVE" && a.toolkit === "googledrive");
    const safeQ = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const qs = new URLSearchParams({
      q: `(name contains '${safeQ}' or fullText contains '${safeQ}') and trashed = false`,
      pageSize: String(pageSize ?? 25),
      includeItemsFromAllDrives: "true",
      supportsAllDrives: "true",
      corpora: "allDrives",
      fields: "files(id,name,mimeType,modifiedTime,driveId,webViewLink)",
    });
    const results = await Promise.all(
      active.map(async (a) => {
        try {
          const res = await composio.proxyExecute({
            connectedAccountId: String(a.id),
            endpoint: `https://www.googleapis.com/drive/v3/files?${qs.toString()}`,
            method: "GET",
          });
          const rawFiles = ((res as { data?: { files?: Array<Record<string, unknown>> } })?.data?.files) || [];
          const files = rawFiles.map((f) => ({
            id: f.id,
            name: f.name,
            mime: f.mimeType,
            modified: f.modifiedTime,
            driveId: f.driveId || null,
            link: f.webViewLink,
          }));
          return { accountId: a.id, userId: a.userId, count: files.length, files };
        } catch (e) {
          return { accountId: a.id, userId: a.userId, error: String(e), files: [] };
        }
      }),
    );
    return { accountsChecked: active.length, results };
  }, true);

  reg("gdocs_read_or_write", "drive", "Read, create, or update a Google Doc via Composio.", {
    action: z.enum(["get", "create", "append"]),
    documentId: z.string().optional(),
    title: z.string().optional(),
    text: z.string().optional(),
    connectedAccountId: z.string().optional(),
    userId: z.string().optional(),
  }, async ({ action, documentId, title, text, connectedAccountId, userId }) => {
    const uid = resolveUid(userId);
    let acctId = connectedAccountId;
    if (!acctId) {
      const accts = await composio.listConnectedAccounts("googledocs", uid);
      acctId = accts.accounts[0]?.id as string | undefined;
    }
    if (action === "get") {
      return composio.executeTool({ toolSlug: "GOOGLEDOCS_GET_DOCUMENT_BY_ID", connectedAccountId: acctId, userId: uid, arguments: { id: documentId } });
    }
    if (action === "create") {
      return composio.executeTool({ toolSlug: "GOOGLEDOCS_CREATE_DOCUMENT", connectedAccountId: acctId, userId: uid, arguments: { title: title || "Untitled", text: text || "" } });
    }
    return composio.executeTool({ toolSlug: "GOOGLEDOCS_UPDATE_EXISTING_DOCUMENT", connectedAccountId: acctId, userId: uid, arguments: { document_id: documentId, text: text || "" } });
  });

  reg("gsheets_read_or_write", "drive", "Read or write cells in a Google Sheet via Composio.", {
    action: z.enum(["get", "update", "append"]),
    spreadsheetId: z.string(),
    range: z.string(),
    values: z.array(z.array(z.unknown())).optional(),
    connectedAccountId: z.string().optional(),
    userId: z.string().optional(),
  }, async ({ action, spreadsheetId, range, values, connectedAccountId, userId }) => {
    const uid = resolveUid(userId);
    let acctId = connectedAccountId;
    if (!acctId) {
      const accts = await composio.listConnectedAccounts("googlesheets", uid);
      acctId = accts.accounts[0]?.id as string | undefined;
    }
    if (action === "get") {
      return composio.executeTool({ toolSlug: "GOOGLESHEETS_BATCH_GET", connectedAccountId: acctId, userId: uid, arguments: { spreadsheet_id: spreadsheetId, ranges: [range] } });
    }
    return composio.executeTool({
      toolSlug: "GOOGLESHEETS_BATCH_UPDATE",
      connectedAccountId: acctId,
      userId: uid,
      arguments: { spreadsheet_id: spreadsheetId, sheet_name: range, values: values || [] },
    });
  });

  reg("gcalendar_events", "calendar", "List or create Google Calendar events via Composio.", {
    action: z.enum(["list", "create"]),
    timeMin: z.string().optional(),
    timeMax: z.string().optional(),
    summary: z.string().optional(),
    startDatetime: z.string().optional(),
    endDatetime: z.string().optional(),
    description: z.string().optional(),
    userId: z.string().optional(),
  }, async (a) => {
    const uid = resolveUid(a.userId);
    const accts = await composio.listConnectedAccounts("googlecalendar", uid);
    const acctId = accts.accounts[0]?.id as string | undefined;
    if (a.action === "list") {
      return composio.executeTool({
        toolSlug: "GOOGLECALENDAR_EVENTS_LIST",
        connectedAccountId: acctId,
        userId: uid,
        arguments: { calendarId: "primary", ...(a.timeMin ? { timeMin: a.timeMin } : {}), ...(a.timeMax ? { timeMax: a.timeMax } : {}) },
      });
    }
    return composio.executeTool({
      toolSlug: "GOOGLECALENDAR_CREATE_EVENT",
      connectedAccountId: acctId,
      userId: uid,
      arguments: { summary: a.summary || "", start_datetime: a.startDatetime || "", end_datetime: a.endDatetime || "", description: a.description || "" },
    });
  });
}

