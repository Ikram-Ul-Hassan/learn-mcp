import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { registerCreateNote } from "./tools/create-note";
import { registerDeleteNote } from "./tools/delete-note";
import { registerGetNote } from "./tools/get-note";
import { registerListNotes } from "./tools/list-notes";

/**
 * The factory that createMcpHandler calls for EVERY request.
 *
 * It returns a brand-new McpServer each time, so nothing from one request
 * (arguments, results, errors) can leak into another. That is what makes the
 * server stateless: any copy of the Worker can answer any request. The notes
 * themselves live in Workers KV (the NOTES binding), never in a variable here
 * or at module level.
 */
export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "0.1.0",
  });

  // `env` from cloudflare:workers holds this Worker's bindings. We read
  // env.NOTES here, per request, and hand it to each tool.
  const kv = env.NOTES;
  registerListNotes(server, kv);
  registerGetNote(server, kv);
  registerCreateNote(server, kv);
  registerDeleteNote(server, kv);

  return server;
}
