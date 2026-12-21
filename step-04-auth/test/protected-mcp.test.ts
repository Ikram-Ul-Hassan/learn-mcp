import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { type Caller, callerFrom, serveProtectedMcp } from "../src/auth/caller";
import { listMemberships } from "../src/auth/companies";
import { authFor } from "../src/auth/routes";
import { callTool, readMessage, rpc } from "./mcp-client";
import { BASE, base64url, claimsOf, type Person, RESOURCE, tokenFor, userIdOf } from "./sign-in-flow";

const asha: Person = { id: "google-asha", name: "Asha", email: "asha@example.com" };
let token: string;
let ashaId: string;
let ashaOrg: string;

beforeAll(async () => {
  token = await tokenFor(asha);
  ashaId = await userIdOf(asha);
  ashaOrg = (await listMemberships(env.AUTH_DB, ashaId))[0]!.orgId;
});

/** Check for a 401 that tells the client where to sign in. */
async function expectSignIn(response: Response): Promise<string> {
  expect(response.status).toBe(401);
  const header = response.headers.get("www-authenticate") ?? "";
  expect(header).toMatch(/^Bearer /);
  expect(header).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`);
  expect(header).toContain('scope="mcp:tools"');
  return header;
}

describe("/mcp without a valid token", () => {
  it("answers 401 and the discovery address, which really works", async () => {
    for (const method of ["POST", "GET", "DELETE"]) {
      const header = await expectSignIn(await exports.default.fetch(RESOURCE, { method }));
      // No token was sent, so there is no error to report (RFC 6750).
      expect(header).not.toContain("error=");
    }
    const discovery = await exports.default.fetch(`${BASE}/.well-known/oauth-protected-resource/mcp`);
    expect(((await discovery.json()) as { resource: string }).resource).toBe(RESOURCE);
  });

  it("answers 404, not a sign-in, for any other path", async () => {
    for (const path of ["/", "/mcp/", "/nope"]) expect((await exports.default.fetch(BASE + path)).status).toBe(404);
  });

  it("refuses a made-up token, a changed one, and one signed with another key", async () => {
    const [head, body, signature] = token.split(".");
    const forgedClaims = base64url(JSON.stringify({ ...claimsOf(token), sub: "someone-else" }));
    const { privateKey } = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
    const otherSignature = await crypto.subtle.sign("Ed25519", privateKey, new TextEncoder().encode(`${head}.${body}`));
    const otherKey = `${head}.${body}.${base64url(new Uint8Array(otherSignature))}`;

    for (const bad of ["nonsense", `${head}.${forgedClaims}.${signature}`, otherKey]) {
      const header = await expectSignIn(await rpc("tools/list", {}, undefined, bad));
      expect(header).toContain('error="invalid_token"');
    }
  });

  it("refuses our own genuine signature when the token is expired, for another server, or lacks the scope", async () => {
    const { signJWT } = authFor(env, createExecutionContext()).api;
    const sign = async (changes: Record<string, unknown>): Promise<string> =>
      (await signJWT({ body: { payload: { ...claimsOf(token), ...changes } } })).token;

    // Proves the helper makes tokens that work, so the refusals below mean something.
    expect((await rpc("tools/list", {}, undefined, await sign({}))).status).toBe(200);

    const past = Math.floor(Date.now() / 1000) - 3600;
    await expectSignIn(await rpc("tools/list", {}, undefined, await sign({ exp: past })));
    await expectSignIn(await rpc("tools/list", {}, undefined, await sign({ aud: "https://other.example/mcp" })));

    const noScope = await rpc("tools/list", {}, undefined, await sign({ scope: "openid" }));
    expect(noScope.status).toBe(403);
    expect(noScope.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
  });
});

describe("the caller inside a tool handler", () => {
  // The same protection as index.ts, around a test-only tool that says who called it.
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "test", version: "0" });
    server.registerTool(
      "who_am_i",
      { description: "Test only", inputSchema: z.object({}).loose() },
      (_args, ctx) => ({ content: [{ type: "text", text: JSON.stringify(callerFrom(ctx.http?.authInfo)) }] }),
    );
    return server;
  });

  async function whoAmI(args: Record<string, unknown> = {}): Promise<Caller> {
    const request = new Request(RESOURCE, {
      method: "POST",
      headers: {
        host: "localhost:5173",
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "who_am_i", arguments: args } }),
    });
    const auth = authFor(env, createExecutionContext());
    const response = await serveProtectedMcp(request, auth, { db: env.AUTH_DB, baseURL: BASE }, handler);
    expect(response.status).toBe(200);
    return JSON.parse((await readMessage(response)).result.content[0].text);
  }

  it("is the user, company and role, and tool arguments can't change it", async () => {
    const expected = { userId: ashaId, orgId: ashaOrg, role: "admin" };
    expect(await whoAmI()).toEqual(expected);
    expect(await whoAmI({ userId: "x", orgId: "y", role: "admin", caller: { orgId: "y" } })).toEqual(expected);
  });

  it("changes role on the very next call, with the same token", async () => {
    const setRole = (role: string) =>
      env.AUTH_DB.prepare(`UPDATE "member" SET "role" = ?1 WHERE "userId" = ?2`).bind(role, ashaId).run();
    await setRole("member");
    expect((await whoAmI()).role).toBe("member");
    await setRole("admin");
    expect((await whoAmI()).role).toBe("admin");
  });

  it("stops without a verified caller", () => {
    expect(() => callerFrom(undefined)).toThrow("No verified caller");
  });
});

it("no answer carries a CORS header that lets another website read it", async () => {
  const answers = [
    await rpc("tools/list", {}, undefined, token),
    await exports.default.fetch(RESOURCE, { method: "OPTIONS", headers: { origin: "https://evil.example" } }),
    await exports.default.fetch(`${BASE}/api/auth/get-session`, { headers: { origin: "https://evil.example" } }),
  ];
  expect(answers[0]!.status).toBe(200);
  for (const answer of answers) expect(answer.headers.get("access-control-allow-origin")).toBeNull();
});

it("promises no list-changed messages, because they would reach every company", async () => {
  const message = await readMessage(await rpc("server/discover", {}, undefined, token));
  expect(message.result.capabilities.resources).toEqual({ listChanged: false });
});

// Last, because it removes Asha.
it("refuses a removed user on the next call, although the token is still genuine", async () => {
  expect((await callTool("list_notes", {}, token)).status).toBe(200);
  await env.AUTH_DB.prepare(`DELETE FROM "member" WHERE "userId" = ?1`).bind(ashaId).run();
  const header = await expectSignIn(await callTool("list_notes", {}, token));
  expect(header).toContain("no longer belong");
});
