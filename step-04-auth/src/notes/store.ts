import { type Note, type NoteSummary, noteSchema, noteSummarySchema } from "./schema";

/**
 * All reads and writes of notes go through this file, so the tools never
 * build KV keys themselves.
 *
 * Why KV and not a variable in memory: Cloudflare runs many copies of this
 * Worker, in many places, and starts or stops them whenever it likes. A note
 * kept in one copy's memory is missing when another copy answers the next
 * call, and gone when that copy stops. KV is shared by every copy.
 *
 * KV is eventually consistent: a new or deleted note can take up to about a
 * minute to show up in other locations. That is fine for notes.
 *
 * This is still the step 03 code: no sign-in yet, so every caller shares one notebook.
 * Sign-in comes later in this step, and then every key names its owner.
 */

// Every note key starts with this prefix, so list_notes can list only notes.
const KEY_PREFIX = "note:";

const keyFor = (id: string): string => `${KEY_PREFIX}${id}`;

// Used to make ids that sort newest first (see newNoteId).
const MAX_TIMESTAMP_MS = 10_000_000_000_000; // the year 2286
const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";

/**
 * Make a new note id: "n_" + 9 characters of reversed time + 4 random ones.
 *
 * KV lists keys in alphabetical order. Counting the time DOWN from a far
 * future date makes newer notes sort first, so list_notes can show the
 * newest notes and page with KV's own cursor, without loading every note.
 * The random part keeps two notes made in the same millisecond apart.
 */
export function newNoteId(now: number = Date.now()): string {
  const reversed = (MAX_TIMESTAMP_MS - now).toString(36).padStart(9, "0");
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  const random = Array.from(bytes, (b) => DIGITS[b % 36]).join("");
  return `n_${reversed}${random}`;
}

export interface NewNote {
  title: string;
  body: string;
  kind: Note["kind"];
  account?: string | undefined;
}

export async function createNote(kv: KVNamespace, input: NewNote): Promise<Note> {
  const note: Note = {
    id: newNoteId(),
    title: input.title,
    body: input.body,
    kind: input.kind,
    account: input.account ?? null,
    createdAt: new Date().toISOString(),
  };
  // The full note is the value. The summary (no body) rides along as KV
  // metadata, which list() returns with each key for free.
  const summary: NoteSummary = noteSummarySchema.parse(note);
  await kv.put(keyFor(note.id), JSON.stringify(note), { metadata: summary });
  return note;
}

/** Return the note, or null if no note has this id. */
export async function getNote(kv: KVNamespace, id: string): Promise<Note | null> {
  const raw = await kv.get(keyFor(id), "json");
  if (raw === null) return null;
  // Check what came out of storage too: never trust data just because we wrote it.
  return noteSchema.parse(raw);
}

/** Delete the note. Returns false if no note had this id. */
export async function deleteNote(kv: KVNamespace, id: string): Promise<boolean> {
  const exists = (await kv.get(keyFor(id))) !== null;
  if (!exists) return false;
  await kv.delete(keyFor(id));
  return true;
}

export interface NotePage {
  notes: NoteSummary[];
  nextCursor: string | null;
}

/** One page of note summaries, newest first. */
export async function listNotes(kv: KVNamespace, limit: number, cursor?: string): Promise<NotePage> {
  const result = await kv.list<NoteSummary>({ prefix: KEY_PREFIX, limit, cursor });
  const notes: NoteSummary[] = [];
  for (const key of result.keys) {
    const parsed = noteSummarySchema.safeParse(key.metadata);
    // Skip a key whose metadata is missing or broken, instead of failing the whole list.
    if (parsed.success) notes.push(parsed.data);
  }
  return { notes, nextCursor: result.list_complete ? null : result.cursor };
}
