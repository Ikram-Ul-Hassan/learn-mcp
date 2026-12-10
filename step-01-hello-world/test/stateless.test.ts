import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// The protocol revision this bootcamp follows. A 2026-07-28 request has no
// handshake: it carries its version and capabilities on every call.
const PROTOCOL_VERSION = "2026-07-28";

// An older revision. Clients such as the MCP Inspector still send it, and our
// handler serves it in `legacy: "stateless"` mode (a fresh server per POST).
const LEGACY_PROTOCOL_VERSION = "2025-11-25";

/** Send one 2026-07-28 tools/call request to our Worker, the way a client would. */
async function callTool(id: number, name: string, args: Record<string, unknown>): Promise<Response> {
  return exports.default.fetch("http://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": "tools/call",
      "mcp-name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

/** The same call in the older protocol: no _meta envelope, no handshake. */
async function callToolLegacy(id: number, name: string, args: Record<string, unknown>): Promise<Response> {
  return exports.default.fetch("http://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": LEGACY_PROTOCOL_VERSION,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
  });
}

/** Read a JSON-RPC message from either a JSON body or a one-event SSE stream. */
async function readMessage(response: Response): Promise<any> { // any: raw JSON-RPC from the wire, checked by the asserts below
  const text = await response.text();
  if ((response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const data = text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trim())
      .join("");
    return JSON.parse(data);
  }
  return JSON.parse(text);
}

const names = Array.from({ length: 20 }, (_, i) => `User${i + 1}`);

/** Check that every reply is 200, matches its request and carries only its own name. */
async function expectOwnGreetings(responses: Response[]): Promise<void> {
  for (const [i, response] of responses.entries()) {
    const name = names[i]!;
    expect(response.status).toBe(200);

    const message = await readMessage(response);
    expect(message.id).toBe(i + 1); // the reply belongs to this request
    expect(message.error).toBeUndefined();

    const greeting: string = message.result.structuredContent.greeting;
    expect(greeting).toBe(`Hello, ${name}! Welcome to Stockroom's MCP server.`);

    // No other caller's name leaked into this reply. (Check with a word
    // boundary, because "User1" is a prefix of "User10".)
    for (const other of names) {
      if (other !== name) expect(greeting).not.toMatch(new RegExp(`\\b${other}\\b`));
    }
  }
}

describe("stateless /mcp", () => {
  it("answers 20 concurrent greet calls (2026-07-28), each with its own name", async () => {
    // Fire all 20 at once, so the requests really overlap in the runtime.
    const responses = await Promise.all(names.map((name, i) => callTool(i + 1, "greet", { name })));
    await expectOwnGreetings(responses);
  });

  it("answers 20 concurrent greet calls (older protocol), each with its own name", async () => {
    // This one fails with 500 errors if createServer() returns one shared
    // McpServer, because an SDK server can be connected to only one transport
    // at a time and the legacy path connects a transport per request.
    const responses = await Promise.all(names.map((name, i) => callToolLegacy(i + 1, "greet", { name })));
    await expectOwnGreetings(responses);
  });
});
