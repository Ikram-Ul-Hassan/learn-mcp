import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/**
 * ⚠️ A DELIBERATELY BAD tool, kept only to compare with src/tools/delete-note.ts.
 * It is NOT registered in src/server.ts, so no client ever sees it.
 * See TOOL-DESIGN.md for what is wrong with it and why it matters.
 *
 * Everything below is a mistake on purpose:
 * - a vague name ("remove" what?) that shares no words with how users talk
 * - no title and no description, so the model has to guess when to use it
 * - a loose schema: one free-text "data" field with no format, no limit and
 *   no .describe(), so an id, a title or a sentence all pass
 * - no annotations, so the host can't tell it deletes data for good
 * - it throws on "not found" and answers a success with a bare "ok"
 */
export function registerBadDeleteNote(server: McpServer, kv: KVNamespace): void {
  server.registerTool(
    "remove",
    {
      inputSchema: z.object({ data: z.string() }),
    },
    async ({ data }) => {
      const key = `note:${data}`;
      if ((await kv.get(key)) === null) throw new Error("ERR_404");
      await kv.delete(key);
      return { content: [{ type: "text", text: "ok" }] };
    },
  );
}
