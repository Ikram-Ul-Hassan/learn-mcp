import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { noteIdSchema } from "../notes/schema";
import type { NoteStore } from "../notes/store";
import { storageError, toolError } from "./errors";

const inputSchema = z.object({ id: noteIdSchema });
const outputSchema = z.object({
  deletedId: z.string().describe("The id of the note that was deleted."),
});

/** onDeleted runs after a note is really deleted, to tell listening clients the resource list changed. */
export function registerDeleteNote(server: McpServer, notes: NoteStore, onDeleted: () => void): void {
  server.registerTool(
    "delete_note",
    {
      title: "Delete an account note",
      description:
        "Permanently delete one of the signed-in user's own account notes by its id. This cannot be undone. " +
        "Use this only when the user asks to delete or remove a specific note. " +
        "If you don't have the id, call list_notes first to find it.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true, // removes data for good, so hosts can ask the user first
        idempotentHint: true, // deleting the same note twice leaves the same result
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      let deleted;
      try {
        deleted = await notes.delete(id);
      } catch (error) {
        // Deleting is idempotent, so a retry is safe.
        return storageError("delete_note", error, "Try again in a moment. If it keeps failing, tell the user the note may not have been deleted.");
      }
      if (!deleted) {
        return toolError(`No note has the id ${id}, so nothing was deleted. Call list_notes to find the right id.`);
      }
      onDeleted(); // only when a note was really removed
      return {
        content: [{ type: "text", text: `Deleted note ${id}.` }],
        structuredContent: { deletedId: id },
      };
    },
  );
}
