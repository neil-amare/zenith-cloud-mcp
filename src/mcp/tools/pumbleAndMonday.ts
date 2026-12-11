import { z } from "zod";
import type { MondayConnector } from "../../connectors/monday.js";
import type { PumbleConnector } from "../../connectors/pumble.js";
import type { ToolRegistrar } from "./registrar.js";

export function registerPumbleTools(reg: ToolRegistrar, pumble: PumbleConnector, defaultWorkspaceId = "") {
  reg("pumble_status", "pumble", "Check Pumble cloud store counts, last sync, and credential state. Show times to the user in Philippine time (*PH).", {}, () => pumble.status(), true);
  reg("pumble_sync", "pumble", "Trigger live Pumble cloud API sync into D1 (use zenith_sync_run with sources:['pumble'] to also update change_feed and open_asks).", {
    channels: z.array(z.string()).optional(),
    maxMessagesPerChannel: z.number().int().optional(),
  }, (a) => pumble.syncLive(a));
  reg("pumble_list_channels", "pumble", "List Pumble channels from the cloud store.", {}, () => pumble.listChannels(), true);
  reg("pumble_list_people", "pumble", "List Pumble workspace users from the cloud store.", {}, () => pumble.listPeople(), true);
  reg("pumble_channel_info", "pumble", "Get channel metadata, members, and pins.", { channel: z.string() }, ({ channel }) => pumble.channelInfo(channel), true);
  reg("pumble_read_channel", "pumble", "Read messages from a Pumble channel.", {
    channel: z.string(),
    since: z.number().optional(),
    limit: z.number().int().optional(),
  }, (a) => pumble.readChannel(a), true);
  reg("pumble_read_thread", "pumble", "Read a Pumble message thread.", { messageId: z.string() }, (a) => pumble.readThread(a), true);
  reg("pumble_search", "pumble", "Search Pumble messages by text or author.", {
    query: z.string(),
    channel: z.string().optional(),
    limit: z.number().int().optional(),
  }, (a) => pumble.search(a), true);
  reg("pumble_links", "pumble", "List deduplicated links extracted from Pumble messages.", {
    query: z.string().optional(),
    limit: z.number().int().min(1).max(150).optional(),
  }, ({ query, limit }) => pumble.links(query, limit), true);
  reg("pumble_whats_new", "pumble", "Get Pumble messages newer than the cloud watermark. Defaults to peek:true so plain reads do not consume the cursor.", { peek: z.boolean().optional() }, ({ peek }) => pumble.whatsNew(peek !== false));
  reg("pumble_digest", "pumble", "Get Pumble summary digest and recent messages.", {}, () => pumble.digest(), true);
  reg("pumble_send_message", "pumble", "Send a Pumble message or thread reply as the signed-in user.", {
    channelId: z.string(),
    text: z.string(),
    threadRootId: z.string().optional(),
  }, (a) => pumble.sendMessage(a));
  reg("pumble_edit_message", "pumble", "Edit an existing Pumble message.", {
    channelId: z.string(),
    messageId: z.string(),
    text: z.string(),
  }, (a) => pumble.editMessage(a));
  reg("pumble_delete_message", "pumble", "Delete a Pumble message.", {
    channelId: z.string(),
    messageId: z.string(),
  }, (a) => pumble.deleteMessage(a));
  reg("pumble_react", "pumble", "Add or remove an emoji reaction on a Pumble message.", {
    action: z.enum(["add", "remove"]),
    channelId: z.string(),
    messageId: z.string(),
    code: z.string(),
  }, ({ action, channelId, messageId, code }) =>
    action === "add" ? pumble.addReaction({ channelId, messageId, code }) : pumble.removeReaction({ channelId, messageId, code }));
  reg("pumble_pin_message", "pumble", "Pin or unpin a message in a Pumble channel.", {
    action: z.enum(["pin", "unpin"]),
    workspaceId: z.string().optional(),
    channelId: z.string(),
    messageId: z.string(),
  }, ({ action, channelId, messageId }) => pumble.pinMessage({ action, channelId, messageId }));
  reg("pumble_create_channel", "pumble", "Create a public or private Pumble channel.", {
    workspaceId: z.string().optional(),
    name: z.string(),
    description: z.string().optional(),
    isPrivate: z.boolean().optional(),
  }, async ({ workspaceId, name, description, isPrivate }) => {
    const ws = workspaceId || defaultWorkspaceId;
    if (!ws) throw new Error("Pass workspaceId or configure PUMBLE_WORKSPACE_ID on the Worker.");
    return pumble.apiRequest(`/workspaces/${ws}/channels`, {
      method: "POST",
      body: { name, description: description || "", channelType: isPrivate ? "PRIVATE" : "PUBLIC" },
    });
  });
  reg("pumble_api_request", "pumble", "Full-access Pumble API request (GET, POST, PUT, PATCH, DELETE) on api-ga.pumble.com.", {
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
    path: z.string(),
    body: z.unknown().optional(),
  }, ({ method, path, body }) => pumble.apiRequest(path, { method, body }));
}

export function registerMondayTools(reg: ToolRegistrar, monday: MondayConnector) {
  reg("monday_status", "monday", "Check Monday cloud store counts, last sync, and credential state. Show times to the user in Philippine time (*PH).", {}, () => monday.status(), true);
  reg("monday_sync", "monday", "Trigger live Monday cloud GraphQL v2 sync into D1.", {
    boards: z.array(z.string()).optional(),
  }, ({ boards }) => monday.syncLive(boards));
  reg("monday_list_boards", "monday", "List Monday boards in the cloud store.", {}, () => monday.listBoards(), true);
  reg("monday_read_board", "monday", "Read items on a Monday board.", {
    board: z.string(),
    limit: z.number().int().optional(),
    compact: z.boolean().optional(),
  }, ({ board, limit, compact }) => monday.readBoard(board, limit, compact ?? true), true);
  reg("monday_read_item", "monday", "Read a single Monday item.", {
    item: z.string(),
    board: z.string().optional(),
  }, ({ item, board }) => monday.readItem(item, board), true);
  reg("monday_search", "monday", "Search Monday items across boards.", {
    query: z.string(),
    board: z.string().optional(),
    limit: z.number().int().optional(),
    compact: z.boolean().optional(),
  }, ({ query, board, limit, compact }) => monday.search(query, board, limit, compact ?? true), true);
  reg("monday_whats_new", "monday", "Get Monday items updated since the cloud cursor.", {
    peek: z.boolean().optional(),
    limit: z.number().int().optional(),
  }, ({ peek, limit }) => monday.whatsNew(peek !== false, limit));
  reg("monday_create_item", "monday", "Create a new item on a Monday board.", {
    boardId: z.string(),
    itemName: z.string(),
    groupId: z.string().optional(),
    columnValues: z.record(z.string(), z.unknown()).optional(),
  }, (a) => monday.createItem(a));
  reg("monday_create_subitem", "monday", "Create a subitem under a parent Monday item.", {
    parentItemId: z.string(),
    itemName: z.string(),
    columnValues: z.record(z.string(), z.unknown()).optional(),
  }, ({ parentItemId, itemName, columnValues }) =>
    monday.graphql(
      `mutation ($parent: ID!, $name: String!, $cv: JSON) { create_subitem(parent_item_id: $parent, item_name: $name, column_values: $cv) { id name board { id } } }`,
      { parent: parentItemId, name: itemName, cv: columnValues ? JSON.stringify(columnValues) : undefined },
    ));
  reg("monday_update_item", "monday", "Update column values on a Monday item.", {
    boardId: z.string(),
    itemId: z.string(),
    columnValues: z.record(z.string(), z.unknown()),
  }, (a) => monday.updateItem(a));
  reg("monday_move_item_to_group", "monday", "Move a Monday item to another group on the same board.", {
    itemId: z.string(),
    groupId: z.string(),
  }, ({ itemId, groupId }) =>
    monday.graphql(`mutation ($id: ID!, $group: String!) { move_item_to_group(item_id: $id, group_id: $group) { id } }`, { id: itemId, group: groupId }));
  reg("monday_archive_item", "monday", "Archive a Monday item.", { itemId: z.string() }, ({ itemId }) =>
    monday.graphql(`mutation ($id: ID!) { archive_item(item_id: $id) { id } }`, { id: itemId }));
  reg("monday_create_update", "monday", "Post a comment/update on a Monday item.", {
    itemId: z.string(),
    body: z.string(),
  }, (a) => monday.createUpdate(a));
  reg("monday_get_item_updates", "monday", "Read comments/updates and replies on a Monday item.", {
    itemId: z.string(),
    limit: z.number().int().optional(),
  }, ({ itemId, limit }) =>
    monday.graphql(
      `query ($ids: [ID!], $limit: Int) { items(ids: $ids) { id name updates(limit: $limit) { id body created_at creator { id name } replies { id body created_at creator { id name } } } } }`,
      { ids: [itemId], limit: limit ?? 25 },
    ), true);
  reg("monday_create_group", "monday", "Create a new group on a Monday board.", {
    boardId: z.string(),
    groupName: z.string(),
  }, ({ boardId, groupName }) =>
    monday.graphql(`mutation ($board: ID!, $name: String!) { create_group(board_id: $board, group_name: $name) { id title } }`, { board: boardId, name: groupName }));
  reg("monday_delete_item", "monday", "Delete a Monday item.", { itemId: z.string() }, (a) => monday.deleteItem(a));
  reg("monday_graphql", "monday", "Execute any Monday GraphQL query or mutation on /v2 using the authenticated session.", {
    query: z.string(),
    variables: z.record(z.string(), z.unknown()).optional(),
    operationName: z.string().optional(),
  }, ({ query, variables, operationName }) => monday.graphql(query, variables, operationName));
  reg("monday_web_request", "monday", "Raw authenticated HTTP request to tryzenith.monday.com (any path).", {
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
    path: z.string(),
    body: z.unknown().optional(),
  }, ({ method, path, body }) => monday.webRequest(path, { method, body }));
}

