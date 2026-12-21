import { McpServer, ProtocolError, ProtocolErrorCode, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import type { Note } from "../notes/schema";
import { noteIdSchema } from "../notes/schema";
import type { NoteStore } from "../notes/store";

/**
 * Every note is also a RESOURCE at note://{id}.
 *
 * A tool is picked by the model. A resource is picked by the app or the user:
 * a rep opens the connector's attach menu, chooses "Call with Ali", and the
 * note's text is added to the chat on purpose. Same data as get_note, but
 * the person decides when it enters the conversation.
 *
 * The resource reads through the same store as the tools, so there is one
 * source of truth and one place that builds KV keys. The store it is given
 * belongs to the caller, so a note:// address from someone else finds nothing.
 */

// resources/list shows only the newest notes. The SDK's list callback takes
// no cursor, so it cannot page; list_notes (a tool) pages through the rest.
export const RESOURCE_LIST_LIMIT = 50;

const MIME_TYPE = "text/markdown";

export const noteUri = (id: string): string => `note://${id}`;

/** The note as a small Markdown page, so an attached note makes sense on its own. */
export function noteAsMarkdown(note: Note): string {
  return [
    `# ${note.title}`,
    "",
    `- Kind: ${note.kind}`,
    `- Account: ${note.account ?? "none"}`,
    `- Created: ${note.createdAt}`,
    `- Id: ${note.id}`,
    "",
    note.body,
  ].join("\n");
}

/** Log the details for us (never the note's text), and give the client a clear protocol error. */
function storageFailure(action: string, error: unknown): ProtocolError {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "notes_storage_error", resource: "note", action, reason }));
  return new ProtocolError(ProtocolErrorCode.InternalError, `The notes storage could not be reached, so the note could not be ${action}. Try again in a moment.`);
}

export function registerNoteResources(server: McpServer, notes: NoteStore): void {
  server.registerResource(
    "note",
    new ResourceTemplate("note://{id}", {
      // resources/list: one entry per note, newest first.
      list: async () => {
        let page;
        try {
          page = await notes.list(RESOURCE_LIST_LIMIT);
        } catch (error) {
          throw storageFailure("listed", error);
        }
        return {
          resources: page.notes.map((note) => ({
            uri: noteUri(note.id),
            name: note.title,
            // Set the title too: otherwise every entry inherits the template's
            // title ("Account note"), and clients that show titles list ten
            // notes that all look the same.
            title: note.title,
            description: `${note.kind} note${note.account ? ` about ${note.account}` : ""}, created ${note.createdAt}.`,
            mimeType: MIME_TYPE,
          })),
        };
      },
    }),
    {
      title: "Account note",
      description:
        `One sales account note as Markdown: title, kind, account, date and full text. ` +
        `Only the ${RESOURCE_LIST_LIMIT} newest notes are listed here; use the list_notes tool to find older ones.`,
      mimeType: MIME_TYPE,
      // Each user gets a different answer, so no shared cache may keep it.
      cacheHint: { cacheScope: "private" },
    },
    // resources/read
    async (uri, variables) => {
      // The spec says servers MUST validate every resource URI. The id is
      // checked with the same schema as the tools, so "note://../anything"
      // never becomes a KV key.
      const parsed = noteIdSchema.safeParse(variables.id);
      if (!parsed.success) {
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          `${uri.href} is not a note address. A note URI looks like note://n_0a1b2c3d4e5f6; list resources or call list_notes to find one.`,
          { uri: uri.href },
        );
      }

      let note;
      try {
        note = await notes.get(parsed.data);
      } catch (error) {
        throw storageFailure("read", error);
      }
      // A missing note is an error (-32602 on the wire), never empty contents.
      if (!note) {
        throw new ResourceNotFoundError(uri.href, `No note at ${uri.href}. It may have been deleted.`);
      }

      return {
        contents: [{ uri: noteUri(note.id), mimeType: MIME_TYPE, text: noteAsMarkdown(note) }],
      };
    },
  );
}
