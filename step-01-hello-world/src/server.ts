import { McpServer } from "@modelcontextprotocol/server";
import { registerGetTime } from "./tools/get-time";
import { registerGreet } from "./tools/greet";

/**
 * The factory that createMcpHandler calls for EVERY request.
 *
 * It returns a brand-new McpServer each time, so nothing from one request
 * (arguments, results, errors) can leak into another. That is what makes the
 * server stateless: any copy of the Worker can answer any request. Anything
 * that must last between calls belongs in a store (KV, D1, Neon, a Durable
 * Object), never in a variable here or at module level.
 */
export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "0.1.0",
  });

  registerGreet(server);
  registerGetTime(server);

  return server;
}
