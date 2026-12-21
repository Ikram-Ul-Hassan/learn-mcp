import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readMessage, rpc, toolResult } from "./mcp-client";

/** Call a tool and return the raw JSON-RPC message (result or error). */
async function call(name: string, args: Record<string, unknown>): Promise<any> { // any: raw JSON-RPC, checked below
  return readMessage(await rpc("tools/call", { name, arguments: args }, name));
}

/** Expect an error RESULT (not a crash) whose text contains every hint. */
function expectToolError(message: any, ...hints: string[]): void { // any: see call()
  expect(message.error).toBeUndefined(); // not a JSON-RPC failure
  expect(message.result.isError).toBe(true);
  const text: string = message.result.content[0].text;
  for (const hint of hints) expect(text).toContain(hint);
}

describe("invalid input is refused with a message the model can act on", () => {
  it("a badly shaped id says what an id looks like and where to get one", async () => {
    expectToolError(await call("get_note", { id: "note-1" }), "n_0a1b2c3d4e5f6", "list_notes");
  });

  it("a missing id says it is required and where to get it", async () => {
    expectToolError(await call("delete_note", {}), "id is required", "list_notes");
  });

  it("an unknown kind lists the allowed values", async () => {
    expectToolError(await call("create_note", { title: "x", body: "y", kind: "phone call" }), "follow_up");
  });

  it("a missing or too-long title says what is wrong", async () => {
    expectToolError(await call("create_note", { body: "y" }), "title is required");
    expectToolError(await call("create_note", { title: "a".repeat(200), body: "y" }), "120 characters");
  });

  it("a limit out of range gives the range", async () => {
    expectToolError(await call("list_notes", { limit: 500 }), "50");
  });
});

describe("not found", () => {
  it("get_note and delete_note on a well-formed but unknown id point to list_notes", async () => {
    const unknown = "n_zzzzzzzzzzzzz";
    expectToolError(await call("get_note", { id: unknown }), unknown, "list_notes");
    expectToolError(await call("delete_note", { id: unknown }), "nothing was deleted", "list_notes");
  });

  it("an unusable cursor is not mistaken for an empty notebook", async () => {
    const message = await call("list_notes", { cursor: "not-a-real-cursor" });
    // Real KV rejects it (error result); local KV may return an empty page. Either way the text must say to restart.
    const text: string = message.result.content[0].text;
    expect(text).toContain("without a cursor");
    expect(text).not.toContain("There are no notes yet");
  });
});

describe("storage failures become error results, not crashes", () => {
  afterEach(() => vi.restoreAllMocks());

  it("get_note reports the storage problem and a safe next step", async () => {
    vi.spyOn(env.NOTES, "get").mockRejectedValue(new Error("KV unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => {}); // keep the test output clean
    expectToolError(await call("get_note", { id: "n_zzzzzzzzzzzzz" }), "could not be reached", "Try again");
  });

  it("create_note warns not to retry blindly, because a retry could save it twice", async () => {
    vi.spyOn(env.NOTES, "put").mockRejectedValue(new Error("KV unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expectToolError(await call("create_note", { title: "x", body: "y" }), "list_notes to check");
  });

  it("the server works again once storage is back", async () => {
    const created = await toolResult("create_note", { title: "After the outage", body: "Fine again." });
    expect(created.isError).toBeFalsy();
  });
});
