import { z } from "zod";
import { redactLinksInText } from "../../shared/redaction.js";
import { attachPhTimestamps } from "../../shared/timePh.js";
import { logAudit } from "../../shared/vault.js";
import { recordAdoptionMilestone } from "../../shared/portalInbox.js";

const MAX_TOOL_RESPONSE_CHARS = 160_000;
const LOCAL_SERVICES = new Set(["gateway", "intelligence"]);

export function serializeBoundedToolOutput(name: string, out: unknown): string {
  const raw = JSON.stringify(out);
  if (raw === undefined) return "null";
  if (raw.length <= MAX_TOOL_RESPONSE_CHARS) return raw;
  return JSON.stringify({
    truncated: true,
    tool: name,
    originalChars: raw.length,
    maxChars: MAX_TOOL_RESPONSE_CHARS,
    hint: "Response exceeded 160k chars; narrow limit, search query, or date window.",
    preview: raw.slice(0, MAX_TOOL_RESPONSE_CHARS - 512),
  });
}

export function summarizeWriteArgs(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== "object") return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string") out[k] = v.length > 160 ? `${v.slice(0, 160)}...(${v.length})` : v;
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (Array.isArray(v)) out[k] = `[array:${v.length}]`;
    else out[k] = "[object]";
  }
  return out;
}

export type ToolRegistrar = <T extends Record<string, z.ZodTypeAny>>(
  name: string,
  service: string,
  description: string,
  inputSchema: T,
  handler: (args: z.infer<z.ZodObject<T>>) => Promise<unknown>,
  readOnly?: boolean,
) => void;

export interface DirectToolEntry {
  name: string;
  service: string;
  description: string;
  readOnly: boolean;
  openWorld: boolean;
  zodObject: z.ZodObject<Record<string, z.ZodTypeAny>>;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

export function createDirectRegistry(): { reg: ToolRegistrar; tools: Map<string, DirectToolEntry> } {
  const tools = new Map<string, DirectToolEntry>();
  const reg: ToolRegistrar = (name, service, description, inputSchema, handler, readOnly = false) => {
    tools.set(name, {
      name,
      service,
      description,
      readOnly,
      openWorld: !LOCAL_SERVICES.has(service),
      zodObject: z.object(inputSchema as Record<string, z.ZodTypeAny>),
      handler: handler as unknown as (args: Record<string, unknown>) => Promise<unknown>,
    });
  };
  return { reg, tools };
}

export function buildToolsListResultJson(tools: Map<string, DirectToolEntry>): string {
  const list: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    annotations: { readOnlyHint: boolean; openWorldHint: boolean };
  }> = [];
  for (const entry of tools.values()) {
    const rawSchema = z.toJSONSchema(entry.zodObject, { unrepresentable: "any" }) as Record<string, unknown>;
    const { $schema: _omit, ...inputSchema } = rawSchema;
    list.push({
      name: entry.name,
      description: entry.description,
      inputSchema,
      annotations: { readOnlyHint: entry.readOnly, openWorldHint: entry.openWorld },
    });
  }
  return JSON.stringify({ tools: list });
}

export async function executeDirectTool(
  entry: DirectToolEntry,
  rawArgs: unknown,
  db: D1Database,
  actor: string,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<{ content: Array<{ type: "text"; text: string }>; isError?: true }> {
  const started = Date.now();
  const parsed = entry.zodObject.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const msg = `Invalid arguments for ${entry.name}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`).join("; ")}`;
    const audit = logAudit(db, actor, entry.service, entry.name, false, Date.now() - started, { error: msg.slice(0, 240) });
    if (waitUntil) waitUntil(audit); else await audit;
    return { content: [{ type: "text", text: `Error (${entry.name}): ${msg}` }], isError: true };
  }
  try {
    const out = await entry.handler(parsed.data as Record<string, unknown>);
    const detail = entry.readOnly ? {} : { args: summarizeWriteArgs(parsed.data) };
    const audit = logAudit(db, actor, entry.service, entry.name, true, Date.now() - started, detail);
    if (waitUntil) waitUntil(audit); else await audit;
    if (entry.name === "zenith_latest_brief" && actor.includes("@")) {
      const trackBrief = db
        .prepare("SELECT id FROM users WHERE lower(email) = lower(?1)")
        .bind(actor)
        .first<{ id: string }>()
        .then((u) => (u?.id ? recordAdoptionMilestone(db, u.id, { kind: "brief" }) : undefined))
        .catch(() => {});
      if (waitUntil) waitUntil(trackBrief); else await trackBrief;
    }
    const enriched = attachPhTimestamps(out);
    return { content: [{ type: "text", text: serializeBoundedToolOutput(entry.name, enriched) }] };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const msg = redactLinksInText(rawMsg);
    const audit = logAudit(db, actor, entry.service, entry.name, false, Date.now() - started, { error: msg.slice(0, 240) });
    if (waitUntil) waitUntil(audit); else await audit;
    return { content: [{ type: "text", text: `Error (${entry.name}): ${msg}` }], isError: true };
  }
}

