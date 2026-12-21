import { describe, expect, it } from "vitest";
import { NOTE_ID_PATTERN } from "../src/notes/schema";
import { newNoteId } from "../src/notes/store";
import { readMessage, rpc, toolResult } from "./mcp-client";

describe("tool listing", () => {
  it("lists exactly the four notes tools and the admin tool", async () => {
    const message = await readMessage(await rpc("tools/list"));
    const names = message.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(["create_note", "delete_note", "get_note", "list_company_members", "list_notes"]);
  });

  it("gives every tool a title, an output schema and the right annotations", async () => {
    const message = await readMessage(await rpc("tools/list"));
    // any: raw tool entries from the wire, checked below
    const byName = Object.fromEntries(message.result.tools.map((t: any) => [t.name, t]));

    // What each tool must tell the host about its side effects.
    const expected: Record<string, { readOnlyHint: boolean; destructiveHint: boolean }> = {
      list_notes: { readOnlyHint: true, destructiveHint: false },
      list_company_members: { readOnlyHint: true, destructiveHint: false },
      get_note: { readOnlyHint: true, destructiveHint: false },
      create_note: { readOnlyHint: false, destructiveHint: false },
      delete_note: { readOnlyHint: false, destructiveHint: true },
    };

    for (const [name, hints] of Object.entries(expected)) {
      const tool = byName[name];
      expect(tool.title, `${name} title`).toBeTypeOf("string");
      expect(tool.outputSchema?.type, `${name} outputSchema`).toBe("object");
      expect(tool.annotations, `${name} annotations`).toMatchObject({ ...hints, openWorldHint: false });
    }
  });
});

describe("results", () => {
  it("every successful call returns a short text summary and structured content", async () => {
    const created = await toolResult("create_note", { title: "Summary check", body: "Text and data." });
    const id = created.structuredContent.note.id;
    const results = [
      created,
      await toolResult("get_note", { id }),
      await toolResult("list_notes", { limit: 5 }),
      await toolResult("delete_note", { id }),
    ];
    for (const result of results) {
      expect(result.isError).toBeFalsy();
      expect(result.content[0].type).toBe("text");
      expect(result.content[0].text.length).toBeGreaterThan(0);
      expect(result.structuredContent).toBeTypeOf("object");
    }
  });
});

describe("note ids", () => {
  it("match the id pattern and sort newest first", () => {
    const older = newNoteId(1_700_000_000_000);
    const newer = newNoteId(1_800_000_000_000);
    expect(older).toMatch(NOTE_ID_PATTERN);
    expect(newer).toMatch(NOTE_ID_PATTERN);
    expect(newer < older).toBe(true); // KV lists keys alphabetically, so newer comes first
  });
});

describe("notes in KV", () => {
  it("create_note then get_note returns the same note from a fresh server", async () => {
    // Each request below gets a brand-new McpServer, so the note can only come back if it was stored in KV.
    const created = await toolResult("create_note", {
      title: "Call with Ali at Karachi Foods",
      body: "Ali wants a price list by Friday.",
      kind: "call",
      account: "Karachi Foods",
    });
    const note = created.structuredContent.note;
    expect(note.id).toMatch(NOTE_ID_PATTERN);
    expect(created.content[0].text).toContain(note.id);

    const fetched = await toolResult("get_note", { id: note.id });
    expect(fetched.isError).toBeFalsy();
    expect(fetched.structuredContent.note).toEqual(note);
  });

  it("uses the defaults: kind general, no account", async () => {
    const created = await toolResult("create_note", { title: "Plain note", body: "Nothing special." });
    expect(created.structuredContent.note.kind).toBe("general");
    expect(created.structuredContent.note.account).toBeNull();
  });

  it("list_notes pages newest first with a cursor", async () => {
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      const created = await toolResult("create_note", { title: `Paging ${n}`, body: `Body ${n}` });
      ids.push(created.structuredContent.note.id);
      await new Promise((resolve) => setTimeout(resolve, 5)); // different milliseconds, so the order is certain
    }

    const first = await toolResult("list_notes", { limit: 2 });
    expect(first.structuredContent.notes.map((n: { id: string }) => n.id)).toEqual([ids[2], ids[1]]);
    expect(first.structuredContent.notes[0].body).toBeUndefined(); // summaries only
    expect(first.structuredContent.nextCursor).toBeTypeOf("string");

    const second = await toolResult("list_notes", { limit: 1, cursor: first.structuredContent.nextCursor });
    expect(second.structuredContent.notes[0].id).toBe(ids[0]);
  });

  it("delete_note removes the note, and get_note then reports it missing", async () => {
    const created = await toolResult("create_note", { title: "To delete", body: "Temporary." });
    const id = created.structuredContent.note.id;

    const deleted = await toolResult("delete_note", { id });
    expect(deleted.isError).toBeFalsy();
    expect(deleted.structuredContent.deletedId).toBe(id);

    const missing = await toolResult("get_note", { id });
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain("list_notes");

    const again = await toolResult("delete_note", { id });
    expect(again.isError).toBe(true);
  });
});

describe("input schemas", () => {
  it("refuses a badly shaped id before touching KV", async () => {
    const message = await readMessage(await rpc("tools/call", { name: "get_note", arguments: { id: "note-1" } }, "get_note"));
    // The SDK reports invalid input either as a JSON-RPC error or as an error result; both are fine here.
    const failed = message.error !== undefined || message.result?.isError === true;
    expect(failed).toBe(true);
  });

  it("refuses an unknown kind and an empty title", async () => {
    for (const args of [
      { title: "x", body: "y", kind: "phone call" },
      { title: "   ", body: "y" },
    ]) {
      const message = await readMessage(await rpc("tools/call", { name: "create_note", arguments: args }, "create_note"));
      const failed = message.error !== undefined || message.result?.isError === true;
      expect(failed).toBe(true);
    }
  });
});
