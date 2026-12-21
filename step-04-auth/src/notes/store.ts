import type { Caller } from "../auth/caller";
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
 * Every note belongs to one user in one company. notesFor(kv, caller) returns
 * a store that can only reach that person's notes, so a tool has no way to ask
 * for anyone else's: there is no owner argument to get wrong.
 */

/** The notes of one signed-in user, in the company they connected for. */
export interface NoteStore {
  create(input: NewNote): Promise<Note>;
  /** The note, or null if this user has no note with this id. */
  get(id: string): Promise<Note | null>;
  /** Returns false if this user has no note with this id. */
  delete(id: string): Promise<boolean>;
  /** One page of note summaries, newest first. */
  list(limit: number, cursor?: string): Promise<NotePage>;
}

/**
 * org:<orgId>:user:<userId>:note:
 *
 * The ":" at the end matters: without it, the prefix for user "u1" would also
 * match user "u12". For the same reason an id may not contain ":" itself.
 */
function notePrefix({ orgId, userId }: Pick<Caller, "orgId" | "userId">): string {
  for (const id of [orgId, userId]) {
    if (!id || id.includes(":")) throw new Error("A company or user id can't be used in a KV key");
  }
  return `org:${orgId}:user:${userId}:note:`;
}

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

export interface NotePage {
  notes: NoteSummary[];
  nextCursor: string | null;
}

export function notesFor(kv: KVNamespace, caller: Pick<Caller, "orgId" | "userId">): NoteStore {
  const prefix = notePrefix(caller);
  const keyFor = (id: string): string => `${prefix}${id}`;

  return {
    async create(input) {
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
    },

    async get(id) {
      const raw = await kv.get(keyFor(id), "json");
      if (raw === null) return null;
      // Check what came out of storage too: never trust data just because we wrote it.
      return noteSchema.parse(raw);
    },

    async delete(id) {
      const exists = (await kv.get(keyFor(id))) !== null;
      if (!exists) return false;
      await kv.delete(keyFor(id));
      return true;
    },

    async list(limit, cursor) {
      const result = await kv.list<NoteSummary>({ prefix, limit, cursor });
      const notes: NoteSummary[] = [];
      for (const key of result.keys) {
        // The cursor comes from the model, so don't rely on it staying inside
        // our prefix: a key that isn't this user's is never returned.
        if (!key.name.startsWith(prefix)) continue;
        const parsed = noteSummarySchema.safeParse(key.metadata);
        // Skip a key whose metadata is missing or broken, instead of failing the whole list.
        if (parsed.success) notes.push(parsed.data);
      }
      return { notes, nextCursor: result.list_complete ? null : result.cursor };
    },
  };
}
