import type { McpServer } from "@modelcontextprotocol/server";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { notesFor } from "../src/notes/store";
import { registerCreateNote } from "../src/tools/create-note";
import { registerDeleteNote } from "../src/tools/delete-note";
import { getDefaultToken, PROTOCOL_VERSION, readMessage, rpc, toolResult } from "./mcp-client";
import { RESOURCE } from "./sign-in-flow";

/** Read a note through resources/read and return the raw JSON-RPC message. */
async function readResource(uri: string): Promise<any> { // any: raw JSON-RPC from the wire
  // A 2026-07-28 client repeats the uri in the Mcp-Name header; the server checks they match.
  return readMessage(await rpc("resources/read", { uri }, uri));
}

/** The URIs that resources/list returns right now. */
async function listedUris(): Promise<string[]> {
  const message = await readMessage(await rpc("resources/list"));
  return message.result.resources.map((r: { uri: string }) => r.uri);
}

describe("note resources", () => {
  it("advertises the note://{id} template", async () => {
    const message = await readMessage(await rpc("resources/templates/list"));
    const templates = message.result.resourceTemplates;
    expect(templates).toHaveLength(1);
    expect(templates[0]).toMatchObject({ uriTemplate: "note://{id}", name: "note", mimeType: "text/markdown" });
  });

  it("lists a new note, newest first, with its title as the name", async () => {
    const { note } = (await toolResult("create_note", { title: "Resource list check", body: "Listed?", kind: "call" })).structuredContent;
    const message = await readMessage(await rpc("resources/list"));
    const first = message.result.resources[0];
    expect(first).toMatchObject({ uri: `note://${note.id}`, name: "Resource list check", title: "Resource list check", mimeType: "text/markdown" });
    expect(first.description).toContain("call note");
  });

  it("reads a note as Markdown with its header and full text", async () => {
    const { note } = (
      await toolResult("create_note", { title: "Call with Ali", body: "Ali wants a price list by Friday.", kind: "call", account: "Karachi Foods" })
    ).structuredContent;
    const message = await readResource(`note://${note.id}`);
    expect(message.error).toBeUndefined();
    const [content] = message.result.contents;
    expect(content).toMatchObject({ uri: `note://${note.id}`, mimeType: "text/markdown" });
    expect(content.text).toContain("# Call with Ali");
    expect(content.text).toContain("- Account: Karachi Foods");
    expect(content.text).toContain("Ali wants a price list by Friday.");
  });

  it("answers an unknown note with -32602 and the uri, never empty contents", async () => {
    const message = await readResource("note://n_zzzzzzzzzzzzz");
    expect(message.result).toBeUndefined();
    expect(message.error.code).toBe(-32602);
    expect(message.error.data).toEqual({ uri: "note://n_zzzzzzzzzzzzz" });
  });

  it("refuses a badly shaped id before touching KV", async () => {
    for (const uri of ["note://..%2Fsecret", "note://NOT_AN_ID", "note://n_short"]) {
      const message = await readResource(uri);
      expect(message.error?.code, uri).toBe(-32602);
      expect(message.error.message, uri).toMatch(/not a note address|not found|No note/i);
    }
  });

  it("drops a deleted note from the list, and reading it then fails", async () => {
    const { note } = (await toolResult("create_note", { title: "Delete me", body: "Soon gone." })).structuredContent;
    expect(await listedUris()).toContain(`note://${note.id}`);
    await toolResult("delete_note", { id: note.id });
    expect(await listedUris()).not.toContain(`note://${note.id}`);
    expect((await readResource(`note://${note.id}`)).error.code).toBe(-32602);
  });
});

describe("list-changed notification", () => {
  /** Open a subscriptions/listen stream, the way a client would, asking for resource list changes. */
  async function openListenStream(): Promise<ReadableStreamDefaultReader<Uint8Array>> {
    const response = await exports.default.fetch(RESOURCE, {
      method: "POST",
      headers: {
        host: "localhost:5173",
        authorization: `Bearer ${await getDefaultToken()}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL_VERSION,
        "mcp-method": "subscriptions/listen",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "listen-1",
        method: "subscriptions/listen",
        params: {
          notifications: { resourcesListChanged: true },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    return response.body!.getReader();
  }

  /** Read the stream until `text` appears, or give up after `ms`. */
  async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, text: string, ms = 3000): Promise<string> {
    const decoder = new TextDecoder();
    let seen = "";
    const deadline = Date.now() + ms;
    while (!seen.includes(text) && Date.now() < deadline) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), deadline - Date.now())),
      ]);
      if (chunk.done) break;
      seen += decoder.decode(chunk.value, { stream: true });
    }
    return seen;
  }

  it("opens a subscriptions/listen stream and confirms the subscription", async () => {
    const reader = await openListenStream();
    try {
      expect(await readUntil(reader, "notifications/subscriptions/acknowledged")).toContain('"resourcesListChanged":true');
    } finally {
      await reader.cancel();
    }
  });

  // Delivery to the stream is checked by hand with two curl commands against
  // npm run dev: one holds the listen stream open, one creates a note. Here
  // the notifier would write into a stream
  // opened by another request, which the Vitest runner forbids
  // ("Cannot perform I/O on behalf of a different request"). So these tests
  // check the part we own: the tools call the hook only when a note really
  // was created or deleted.
  const notes = notesFor(env.NOTES, { orgId: "o1", userId: "u1" });
  type ToolHandler = (input: Record<string, unknown>) => Promise<{ isError?: boolean }>;

  /** Register one tool on a stand-in server and hand back its handler. */
  function captureHandler(register: (server: McpServer) => void): ToolHandler {
    let handler: ToolHandler | undefined;
    const fakeServer = {
      registerTool: (_name: string, _config: unknown, callback: ToolHandler) => {
        handler = callback;
      },
    } as unknown as McpServer; // only registerTool is used by the register functions
    register(fakeServer);
    if (!handler) throw new Error("the tool did not register a handler");
    return handler;
  }

  it("is triggered once by a successful create and once by a successful delete", async () => {
    const onChanged = vi.fn();
    const create = captureHandler((server) => registerCreateNote(server, notes, onChanged));
    const remove = captureHandler((server) => registerDeleteNote(server, notes, onChanged));

    const created = (await create({ title: "Hook check", body: "Did it fire?", kind: "general" })) as { structuredContent: { note: { id: string } } };
    expect(onChanged).toHaveBeenCalledTimes(1);

    await remove({ id: created.structuredContent.note.id });
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("is not triggered when a delete finds no note", async () => {
    const onChanged = vi.fn();
    const remove = captureHandler((server) => registerDeleteNote(server, notes, onChanged));
    const result = await remove({ id: "n_zzzzzzzzzzzzz" });
    expect(result.isError).toBe(true);
    expect(onChanged).not.toHaveBeenCalled();
  });
});
