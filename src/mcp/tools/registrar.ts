import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import { attachPhTimestamps } from "../../shared/timePh.js";
import { logAudit } from "../../shared/vault.js";

function summarizeWriteArgs(args: unknown): Record<string, unknown> {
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

export function createRegistrar(
  server: McpServer,
  db: D1Database,
  actor: string,
  waitUntil?: (p: Promise<unknown>) => void,
): ToolRegistrar {
  return (name, service, description, inputSchema, handler, readOnly = false) => {
    server.registerTool(
      name,
      {
        description,
        inputSchema,
        annotations: { readOnlyHint: readOnly, openWorldHint: true },
      },
      (async (args: unknown) => {
        const started = Date.now();
        try {
          const out = await handler(args as never);
          const detail = readOnly ? {} : { args: summarizeWriteArgs(args) };
          const audit = logAudit(db, actor, service, name, true, Date.now() - started, detail);
          if (waitUntil) waitUntil(audit); else await audit;
          const enriched = attachPhTimestamps(out);
          return { content: [{ type: "text" as const, text: JSON.stringify(enriched) }] };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const audit = logAudit(db, actor, service, name, false, Date.now() - started, { error: msg.slice(0, 240) });
          if (waitUntil) waitUntil(audit); else await audit;
          return { content: [{ type: "text" as const, text: `Error (${name}): ${msg}` }], isError: true };
        }
      }) as never,
    );
  };
}

