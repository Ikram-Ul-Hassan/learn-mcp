import { exports } from "cloudflare:workers";
import { type Person, RESOURCE, tokenFor } from "./sign-in-flow";

// The protocol revision this bootcamp follows. A 2026-07-28 request has no
// handshake: it carries its version and capabilities on every call.
export const PROTOCOL_VERSION = "2026-07-28";

// An older revision. Clients such as the MCP Inspector still send it, and our
// handler serves it in `legacy: "stateless"` mode (a fresh server per POST).
export const LEGACY_PROTOCOL_VERSION = "2025-11-25";

let nextId = 1;

// The person behind every call that doesn't pass its own token. Signed in once per test file.
export const defaultPerson: Person = { id: "google-default", name: "Default", email: "default@example.com" };
let defaultToken: Promise<string> | undefined;
export const getDefaultToken = (): Promise<string> => (defaultToken ??= tokenFor(defaultPerson));

/** Send one 2026-07-28 JSON-RPC request to our Worker, the way a client would. */
export async function rpc(method: string, params: Record<string, unknown> = {}, toolName?: string, token?: string): Promise<Response> {
  const headers: Record<string, string> = {
    host: "localhost:5173",
    authorization: `Bearer ${token ?? (await getDefaultToken())}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": PROTOCOL_VERSION,
    "mcp-method": method,
  };
  if (toolName) headers["mcp-name"] = toolName;
  return exports.default.fetch(RESOURCE, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: nextId++,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

/** Call one tool (2026-07-28). */
export function callTool(name: string, args: Record<string, unknown>, token?: string): Promise<Response> {
  return rpc("tools/call", { name, arguments: args }, name, token);
}

/** The same call in the older protocol: no _meta envelope, no handshake. */
export async function callToolLegacy(name: string, args: Record<string, unknown>): Promise<Response> {
  return exports.default.fetch(RESOURCE, {
    method: "POST",
    headers: {
      host: "localhost:5173",
      authorization: `Bearer ${await getDefaultToken()}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": LEGACY_PROTOCOL_VERSION,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } }),
  });
}

/** Read a JSON-RPC message from either a JSON body or a one-event SSE stream. */
export async function readMessage(response: Response): Promise<any> { // any: raw JSON-RPC from the wire, checked by each test's asserts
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

/** Call a tool and return its result, failing the test on a transport or JSON-RPC error. */
export async function toolResult(name: string, args: Record<string, unknown>): Promise<any> { // any: see readMessage
  const response = await callTool(name, args);
  if (response.status !== 200) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  const message = await readMessage(response);
  if (message.error) throw new Error(`JSON-RPC error: ${JSON.stringify(message.error)}`);
  return message.result;
}
