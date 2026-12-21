import { describe, expect, it } from "vitest";
import { readMessage, rpc, toolResult } from "./mcp-client";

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
