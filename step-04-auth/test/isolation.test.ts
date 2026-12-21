import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { listMemberships } from "../src/auth/companies";
import { notesFor } from "../src/notes/store";
import { callTool, readMessage, rpc } from "./mcp-client";
import { type Person, tokenFor, userIdOf } from "./sign-in-flow";

// Asha is the admin of her company. Carol is a member of the SAME company. Bilal is in another one.
const people = {
  asha: { id: "google-asha", name: "Asha", email: "asha@example.com" },
  carol: { id: "google-carol", name: "Carol", email: "carol@example.com" },
  bilal: { id: "google-bilal", name: "Bilal", email: "bilal@example.com" },
} satisfies Record<string, Person>;

const tokens = {} as Record<keyof typeof people, string>;
let ashaId: string;
let ashaOrg: string;
let noteId: string;

/** Call a tool as one person and return its result. */
async function as(who: keyof typeof people, tool: string, args: Record<string, unknown> = {}): Promise<any> { // any: raw tool result, checked by each assert
  return (await readMessage(await callTool(tool, args, tokens[who]))).result;
}

beforeAll(async () => {
  tokens.asha = await tokenFor(people.asha);
  tokens.bilal = await tokenFor(people.bilal);
  ashaId = await userIdOf(people.asha);
  ashaOrg = (await listMemberships(env.AUTH_DB, ashaId))[0]!.orgId;

  // Carol signs in once to exist, moves to Asha's company, then connects again.
  await tokenFor(people.carol);
  await env.AUTH_DB.prepare(`UPDATE "member" SET "organizationId" = ?1, "role" = 'member' WHERE "userId" = ?2`)
    .bind(ashaOrg, await userIdOf(people.carol))
    .run();
  tokens.carol = await tokenFor(people.carol);

  noteId = (await as("asha", "create_note", { title: "Asha's secret", body: "Price is 900." })).structuredContent.note.id;
});

describe("one user's notes", () => {
  it("are stored under their company and user", async () => {
    const { keys } = await env.NOTES.list();
    expect(keys.map((key) => key.name)).toEqual([`org:${ashaOrg}:user:${ashaId}:note:${noteId}`]);
  });

  // Carol matters as much as Bilal: the same company is not enough.
  for (const other of ["bilal", "carol"] as const) {
    it(`can't be read, listed or deleted by ${other}, even with the exact id`, async () => {
      const read = await as(other, "get_note", { id: noteId });
      expect(read.isError).toBe(true);
      expect(JSON.stringify(read)).not.toContain("900");
      expect((await as(other, "list_notes")).structuredContent.notes).toEqual([]);
      expect((await as(other, "delete_note", { id: noteId })).isError).toBe(true);

      const uri = `note://${noteId}`;
      const resource = await readMessage(await rpc("resources/read", { uri }, uri, tokens[other]));
      expect(resource.error.code).toBe(-32602);
      const listed = await readMessage(await rpc("resources/list", {}, undefined, tokens[other]));
      expect(listed.result.resources).toEqual([]);

      // Still there for Asha, so the delete above really did nothing.
      expect((await as("asha", "get_note", { id: noteId })).structuredContent.note.body).toBe("Price is 900.");
    });
  }

  it("can't be reached with another user's page cursor", async () => {
    await as("asha", "create_note", { title: "Second", body: "Also private." });
    const { nextCursor } = (await as("asha", "list_notes", { limit: 1 })).structuredContent;
    expect(nextCursor).toBeTypeOf("string");
    expect(JSON.stringify(await as("bilal", "list_notes", { cursor: nextCursor }))).not.toMatch(/secret|Second/);
  });

  it("are separate for the same user in two companies, and for ids that start alike", async () => {
    const mine = notesFor(env.NOTES, { orgId: "o1", userId: "u1" });
    const { id } = await mine.create({ title: "One", body: "x", kind: "general" });
    for (const owner of [{ orgId: "o2", userId: "u1" }, { orgId: "o1", userId: "u12" }, { orgId: "o1", userId: "u" }]) {
      const store = notesFor(env.NOTES, owner);
      expect(await store.get(id)).toBeNull();
      expect((await store.list(50)).notes).toEqual([]);
    }
    expect(() => notesFor(env.NOTES, { orgId: "o1:user:u1", userId: "x" })).toThrow();
  });
});

describe("list_company_members", () => {
  it("gives an admin the people in their own company only", async () => {
    const { members, total } = (await as("asha", "list_company_members")).structuredContent;
    expect(total).toBe(2);
    expect(members.map((m: { email: string; role: string }) => [m.email, m.role]).sort()).toEqual([
      ["asha@example.com", "admin"],
      ["carol@example.com", "member"],
    ]);
  });

  it("gives a member a clear 403 error and no names", async () => {
    const result = await as("carol", "list_company_members");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/^403 Forbidden: only a company admin/);
    expect(JSON.stringify(result)).not.toContain("example.com");
  });

  it("refuses an argument that names another company", async () => {
    expect(JSON.stringify(await as("bilal", "list_company_members", { orgId: ashaOrg }))).not.toContain("asha@");
  });

  it("refuses an admin on the next call after they are made a member", async () => {
    const setRole = (role: string) =>
      env.AUTH_DB.prepare(`UPDATE "member" SET "role" = ?1 WHERE "userId" = ?2`).bind(role, ashaId).run();
    await setRole("member");
    expect((await as("asha", "list_company_members")).content[0].text).toContain("403 Forbidden");
    await setRole("admin");
    expect((await as("asha", "list_company_members")).isError).toBeFalsy();
  });
});
