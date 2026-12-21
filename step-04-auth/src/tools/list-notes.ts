import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { noteSummarySchema } from "../notes/schema";
import type { NoteStore } from "../notes/store";
import { storageError, toolError } from "./errors";

const inputSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe("How many notes to return, from 1 to 50. Defaults to 20."),
  cursor: z
    .string()
    .min(1)
    .max(1024)
    .optional()
    .describe("Leave this out for the first page. To get the next page, pass the nextCursor from the previous result."),
});

const outputSchema = z.object({
  notes: z.array(noteSummarySchema).describe("Note summaries, newest first. The body is left out: use get_note for it."),
  nextCursor: z.string().nullable().describe("Pass this as cursor to get the next page, or null if this is the last page."),
});

export function registerListNotes(server: McpServer, notes: NoteStore): void {
  server.registerTool(
    "list_notes",
    {
      title: "List account notes",
      description:
        "List the signed-in user's own account notes, newest first: id, title, kind, account and date, without the full text. " +
        "Notes written by colleagues are not included. " +
        "Use this to show or browse notes, or to find the id of a note before calling get_note or delete_note. " +
        "Returns up to `limit` notes and a nextCursor for the next page.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ limit, cursor }) => {
      let page;
      try {
        page = await notes.list(limit, cursor);
      } catch (error) {
        // KV rejects a cursor it doesn't recognise (made up, or from an old listing).
        if (cursor) {
          return toolError(
            "That cursor is not valid or has expired. Call list_notes again without a cursor to start from the newest notes.",
          );
        }
        return storageError("list_notes", error, "Try again in a moment. If it keeps failing, tell the user the notes service is unavailable.");
      }
      const lines = page.notes.map(
        (n) => `- ${n.id} | ${n.createdAt.slice(0, 10)} | ${n.kind} | ${n.account ?? "no account"} | ${n.title}`,
      );
      const more = page.nextCursor ? "More notes exist: call list_notes again with the nextCursor." : "This is the last page.";
      // An empty page after a cursor is not the same as an empty notebook: say which it is.
      const empty = cursor
        ? "No more notes after this cursor. Call list_notes without a cursor to start from the newest notes."
        : "There are no notes yet. Use create_note to save one.";
      const text = page.notes.length === 0 ? empty : `${page.notes.length} note(s):\n${lines.join("\n")}\n${more}`;
      return {
        content: [{ type: "text", text }],
        structuredContent: page,
      };
    },
  );
}
