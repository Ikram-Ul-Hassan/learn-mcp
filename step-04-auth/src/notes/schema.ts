import { z } from "zod";

/**
 * The shapes of a note, written once with Zod. Each schema gives us the
 * TypeScript type, the runtime check and the JSON Schema the model reads, so
 * the three can never disagree.
 */

// A note ID looks like "n_" + 13 lowercase letters or digits, for example
// "n_0a1b2c3d4e5f6". A strict format means a typo or an invented ID fails at
// the schema, with a clear message, before any KV read happens.
export const NOTE_ID_PATTERN = /^n_[0-9a-z]{13}$/;

export const noteIdSchema = z
  .string({ error: "id is required: pass the note's id, which you can get from list_notes." })
  .trim()
  .regex(NOTE_ID_PATTERN, 'id must look like "n_0a1b2c3d4e5f6". Use list_notes to find a note\'s id.')
  .describe('The note\'s id, for example "n_0a1b2c3d4e5f6". Get it from list_notes or create_note.');

// What kind of note this is. An enum, not free text: the model can see the
// allowed values, and "Call", "phone call" or "called" can't slip in.
export const NOTE_KINDS = ["call", "meeting", "email", "follow_up", "general"] as const;
export const noteKindSchema = z
  .enum(NOTE_KINDS)
  .describe(
    "The kind of note: call (a phone call), meeting, email, follow_up (something to do later) or general.",
  );

export const TITLE_MAX = 120;
export const BODY_MAX = 4000;
export const ACCOUNT_MAX = 100;

/** A full note, as stored in KV and returned by get_note and create_note. */
export const noteSchema = z.object({
  id: z.string().describe("The note's id."),
  title: z.string().describe("A short title for the note."),
  body: z.string().describe("The full text of the note."),
  kind: noteKindSchema,
  account: z.string().nullable().describe("The customer account the note is about, or null."),
  createdAt: z.string().describe("When the note was created, ISO 8601 in UTC."),
});
export type Note = z.infer<typeof noteSchema>;

/** A short summary of a note, kept as KV metadata so list_notes needs no extra reads. */
export const noteSummarySchema = noteSchema.omit({ body: true });
export type NoteSummary = z.infer<typeof noteSummarySchema>;
