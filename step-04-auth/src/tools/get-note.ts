import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { noteIdSchema, noteSchema } from "../notes/schema";
import type { NoteStore } from "../notes/store";
import { storageError, toolError } from "./errors";

const inputSchema = z.object({ id: noteIdSchema });
const outputSchema = z.object({ note: noteSchema });

export function registerGetNote(server: McpServer, notes: NoteStore): void {
  server.registerTool(
    "get_note",
    {
      title: "Read one account note",
      description:
        "Read the full text of one of the signed-in user's own account notes by its id. " +
        "Use this when the user wants the details of a specific note. " +
        "If you don't have the id, call list_notes first to find it.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      let note;
      try {
        note = await notes.get(id);
      } catch (error) {
        return storageError("get_note", error, "Try again in a moment. If it keeps failing, tell the user the notes service is unavailable.");
      }
      if (!note) {
        return toolError(`No note has the id ${id}. It may have been deleted. Call list_notes to find the right id.`);
      }
      return {
        content: [
          {
            type: "text",
            text: `Note ${note.id} (${note.kind}, ${note.account ?? "no account"}, ${note.createdAt}): ${note.title}\n\n${note.body}`,
          },
        ],
        structuredContent: { note },
      };
    },
  );
}
