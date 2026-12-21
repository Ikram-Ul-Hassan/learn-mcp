import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ACCOUNT_MAX, BODY_MAX, TITLE_MAX, noteKindSchema, noteSchema } from "../notes/schema";
import type { NoteStore } from "../notes/store";
import { storageError } from "./errors";

const inputSchema = z.object({
  title: z
    .string({ error: "title is required: a short title for the note, as text." })
    .trim()
    .min(1, "title must not be empty")
    .max(TITLE_MAX, `title must be ${TITLE_MAX} characters or fewer`)
    .describe('A short title, for example "Call with Ali at Karachi Foods".'),
  body: z
    .string({ error: "body is required: the text of the note." })
    .trim()
    .min(1, "body must not be empty")
    .max(BODY_MAX, `body must be ${BODY_MAX} characters or fewer`)
    .describe('The note itself, for example "Ali wants a price list by Friday."'),
  kind: noteKindSchema.default("general"),
  account: z
    .string()
    .trim()
    .min(1)
    .max(ACCOUNT_MAX)
    .optional()
    .describe('The customer account the note is about, for example "Karachi Foods". Leave it out if there is none.'),
});

const outputSchema = z.object({ note: noteSchema });

/** onCreated runs after the note is saved, to tell listening clients the resource list changed. */
export function registerCreateNote(server: McpServer, notes: NoteStore, onCreated: () => void): void {
  server.registerTool(
    "create_note",
    {
      title: "Save a new account note",
      description:
        "Save a new account note for the signed-in user, such as a call, meeting, email or follow-up with a customer. " +
        "Use this when the user asks to write down, save, record or remember something. " +
        "Only this user can read it, not their colleagues. " +
        "Returns the new note with its id. It never changes an existing note.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false, // it only adds; it never overwrites or removes
        idempotentHint: false, // calling it twice saves two notes
        openWorldHint: false,
      },
    },
    async (input) => {
      let note;
      try {
        note = await notes.create(input);
      } catch (error) {
        // Creating is NOT idempotent: a blind retry could save the note twice.
        return storageError(
          "create_note",
          error,
          "The note may or may not have been saved. Call list_notes to check before trying again, so it isn't saved twice.",
        );
      }
      onCreated(); // only after a successful save, never on an error
      return {
        content: [{ type: "text", text: `Saved note ${note.id}: ${note.title}` }],
        structuredContent: { note },
      };
    },
  );
}
