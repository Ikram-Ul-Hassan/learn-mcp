import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import type { Caller } from "./auth/caller";
import { registerSummarizeNotesPrompt } from "./prompts/summarize-notes";
import { registerNoteResources } from "./resources/notes";
import { notesFor } from "./notes/store";
import { registerCreateNote } from "./tools/create-note";
import { registerDeleteNote } from "./tools/delete-note";
import { registerGetNote } from "./tools/get-note";
import { registerListCompanyMembers } from "./tools/list-company-members";
import { registerListNotes } from "./tools/list-notes";

/** What the server needs from outside itself, for one request. */
export interface ServerContext {
  /** The signed-in user, their company and their current role. Never from tool input. */
  caller: Caller;
  /**
   * Called after a note is created or deleted, so the handler can tell
   * listening clients that the resource list changed. Passed in (not
   * imported) so the tools never depend on the handler in index.ts.
   */
  onNotesChanged: () => void;
}

/**
 * The factory that createMcpHandler calls for EVERY request.
 *
 * It returns a brand-new McpServer each time, so nothing from one request
 * (arguments, results, errors) can leak into another. That is what makes the
 * server stateless: any copy of the Worker can answer any request. The notes
 * themselves live in Workers KV (the NOTES binding), never in a variable here
 * or at module level.
 */
export function createServer(context: ServerContext): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-04",
    version: "0.1.0",
  });

  // `env` from cloudflare:workers holds this Worker's bindings. We read
  // env.NOTES here, per request, and bind it to the caller. Tools and resources
  // only ever get this bound store, never the whole KV namespace.
  const notes = notesFor(env.NOTES, context.caller);

  // Tools: the model decides when to call them.
  registerListNotes(server, notes);
  registerGetNote(server, notes);
  registerCreateNote(server, notes, context.onNotesChanged);
  registerDeleteNote(server, notes, context.onNotesChanged);

  // For company admins. It checks the caller's role itself.
  registerListCompanyMembers(server, env.AUTH_DB, context.caller);

  // Resources: the app or the user decides when to attach them.
  registerNoteResources(server, notes);

  // Prompts: the user decides when to run them, from the app's menu.
  registerSummarizeNotesPrompt(server);

  return server;
}
