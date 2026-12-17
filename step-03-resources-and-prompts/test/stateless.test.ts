import { describe, expect, it } from "vitest";
import { callTool, callToolLegacy, readMessage } from "./mcp-client";

// 20 different titles. User1 is a prefix of User10, so checks use word boundaries.
const titles = Array.from({ length: 20 }, (_, i) => `User${i + 1}`);

/** Check that every reply is 200 and carries only its own note, not another caller's. */
async function expectOwnNotes(responses: Response[]): Promise<void> {
  for (const [i, response] of responses.entries()) {
    const title = titles[i]!;
    expect(response.status).toBe(200);

    const message = await readMessage(response);
    expect(message.error).toBeUndefined();

    const note = message.result.structuredContent.note;
    expect(note.title).toBe(title);
    expect(note.body).toBe(`Body for ${title}`);
    for (const other of titles) {
      if (other !== title) expect(JSON.stringify(note)).not.toMatch(new RegExp(`\\b${other}\\b`));
    }
  }
}

describe("stateless /mcp", () => {
  it("answers 20 concurrent create_note calls (2026-07-28), each with its own note", async () => {
    // Fire all 20 at once, so the requests really overlap in the runtime.
    const responses = await Promise.all(titles.map((title) => callTool("create_note", { title, body: `Body for ${title}` })));
    await expectOwnNotes(responses);
  });

  it("answers 20 concurrent create_note calls (older protocol), each with its own note", async () => {
    // This fails with 500 errors if createServer() returns one shared
    // McpServer, because an SDK server can be connected to only one transport
    // at a time and the legacy path connects a transport per request.
    const responses = await Promise.all(
      titles.map((title) => callToolLegacy("create_note", { title, body: `Body for ${title}` })),
    );
    await expectOwnNotes(responses);
  });
});
